import { NextResponse, type NextRequest } from "next/server";
import { getAppConfig } from "@ekasaar/config";
import { prisma } from "@ekasaar/database";
import {
  checkPythonAiHealth,
  getQueueHealthSnapshot,
  runExpiredResourcesCleanup,
} from "@ekasaar/processing";
import { apiErrorResponse } from "@/lib/auth/actor";
import { requireAdminUser } from "@/lib/authorization/rbac";
import { recordAuditLog } from "@/lib/security/audit";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    await requireAdminUser(request);
    const cfg = getAppConfig();
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400 * 1000);

    const [
      registeredUsers,
      activeUsers,
      activeGuestSessions,
      totalJobs,
      completedJobs,
      failedJobs,
      processingJobs,
      storageAgg,
      workerHeartbeats,
      auditLogs,
      queueHealth,
      aiHealth,
    ] = await Promise.all([
      prisma.userProfile.count(),
      prisma.userProfile.count({ where: { lastLoginAt: { gte: sevenDaysAgo } } }),
      prisma.guestSession.count({ where: { isActive: true, expiresAt: { gt: new Date() } } }),
      prisma.processingJob.count(),
      prisma.processingJob.count({ where: { status: "COMPLETED" } }),
      prisma.processingJob.count({ where: { status: "FAILED" } }),
      prisma.processingJob.count({ where: { status: { in: ["PENDING", "QUEUED", "PROCESSING"] } } }),
      prisma.file.aggregate({ where: { isDeleted: false }, _sum: { sizeBytes: true }, _count: true }),
      prisma.systemSetting.findMany({ where: { category: "worker-health" } }),
      prisma.auditLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 40,
        include: {
          actor: { select: { email: true, displayName: true } },
        },
      }),
      getQueueHealthSnapshot(),
      checkPythonAiHealth(),
    ]);

    return NextResponse.json({
      ok: true,
      data: {
        overview: {
          registeredUsers,
          activeUsers,
          activeGuestSessions,
          totalJobs,
          completedJobs,
          failedJobs,
          processingJobs,
          totalStoredFiles: storageAgg._count,
          totalStorageBytes: Number(storageAgg._sum.sizeBytes ?? 0n),
        },
        system: {
          storageProvider: cfg.storage.provider,
          angkorGateUrl: cfg.angkorGate.baseUrl,
          angkorGateIssuer: cfg.angkorGate.issuer,
          ocrEnabled: cfg.ocr.enabled,
          ocrLanguages: cfg.ocr.languages,
          queueHealth,
          aiHealth,
          workers: workerHeartbeats.map((w) => w.valueJson),
        },
        auditLogs: auditLogs.map((l) => ({
          id: l.id,
          action: l.action,
          targetType: l.targetType,
          targetId: l.targetId,
          actorName: l.actor?.displayName ?? l.actor?.email ?? l.actorSubject ?? "System",
          actorRole: l.actorRole,
          createdAt: l.createdAt.toISOString(),
        })),
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const adminCtx = await requireAdminUser(request);
    const cleanupReport = await runExpiredResourcesCleanup();

    await recordAuditLog({
      actorUserId: adminCtx.profile.id,
      actorSubject: adminCtx.profile.angkorGateSubject,
      actorRole: adminCtx.profile.applicationRole,
      action: "admin.cleanup.triggered",
      targetType: "System",
      afterJson: cleanupReport,
      request,
    });

    return NextResponse.json({ ok: true, data: cleanupReport });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
