import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { AdminUpdateUserSchema, ValidationError } from "@ekasaar/validation";
import { apiErrorResponse } from "@/lib/auth/actor";
import { AuthorizationError, requireAdminUser } from "@/lib/authorization/rbac";
import { recordAuditLog } from "@/lib/security/audit";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    await requireAdminUser(request);
    const search = request.nextUrl.searchParams.get("search")?.trim() ?? "";

    const users = await prisma.userProfile.findMany({
      where: search
        ? {
            OR: [
              { email: { contains: search, mode: "insensitive" } },
              { displayName: { contains: search, mode: "insensitive" } },
              { angkorGateSubject: { contains: search, mode: "insensitive" } },
            ],
          }
        : undefined,
      orderBy: { createdAt: "desc" },
      take: 100,
      include: {
        _count: {
          select: {
            files: { where: { isDeleted: false } },
            jobs: true,
          },
        },
      },
    });

    return NextResponse.json({
      ok: true,
      data: {
        users: users.map((u) => ({
          id: u.id,
          angkorGateSubject: u.angkorGateSubject,
          email: u.email,
          displayName: u.displayName,
          avatarUrl: u.avatarUrl,
          applicationRole: u.applicationRole,
          idpRoles: u.idpRoles,
          isSuspended: u.isSuspended,
          suspendedReason: u.suspendedReason,
          storageQuotaBytes: Number(u.storageQuotaBytes),
          dailyJobQuota: u.dailyJobQuota,
          filesCount: u._count.files,
          jobsCount: u._count.jobs,
          lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
          createdAt: u.createdAt.toISOString(),
        })),
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(request: NextRequest): Promise<Response> {
  try {
    const adminCtx = await requireAdminUser(request);
    const raw = await request.json();
    const parsed = AdminUpdateUserSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError("Invalid user update payload.", "INVALID_PAYLOAD", 400);
    }

    const target = await prisma.userProfile.findUnique({
      where: { id: parsed.data.userId },
    });
    if (!target) {
      throw new ValidationError("User profile not found.", "NOT_FOUND", 404);
    }

    if (
      (parsed.data.applicationRole === "SUPER_ADMIN" || target.applicationRole === "SUPER_ADMIN") &&
      adminCtx.profile.applicationRole !== "SUPER_ADMIN"
    ) {
      throw new AuthorizationError(
        "Only SUPER_ADMIN may promote or modify SUPER_ADMIN application roles.",
        403,
        "FORBIDDEN",
      );
    }

    // Note: Only updates EKASAAR application-specific permissions/quotas/suspension;
    // never silently mutates AngkorGate identity-provider roles.
    const updated = await prisma.userProfile.update({
      where: { id: target.id },
      data: {
        ...(parsed.data.applicationRole ? { applicationRole: parsed.data.applicationRole } : {}),
        ...(parsed.data.isSuspended !== undefined ? { isSuspended: parsed.data.isSuspended } : {}),
        ...(parsed.data.suspendedReason !== undefined
          ? { suspendedReason: parsed.data.suspendedReason }
          : {}),
        ...(parsed.data.storageQuotaBytes
          ? { storageQuotaBytes: BigInt(parsed.data.storageQuotaBytes) }
          : {}),
        ...(parsed.data.dailyJobQuota ? { dailyJobQuota: parsed.data.dailyJobQuota } : {}),
      },
    });

    await recordAuditLog({
      actorUserId: adminCtx.profile.id,
      actorSubject: adminCtx.profile.angkorGateSubject,
      actorRole: adminCtx.profile.applicationRole,
      action: "admin.user.updated",
      targetType: "UserProfile",
      targetId: target.id,
      beforeJson: {
        applicationRole: target.applicationRole,
        isSuspended: target.isSuspended,
        dailyJobQuota: target.dailyJobQuota,
      },
      afterJson: {
        applicationRole: updated.applicationRole,
        isSuspended: updated.isSuspended,
        dailyJobQuota: updated.dailyJobQuota,
      },
      request,
    });

    return NextResponse.json({
      ok: true,
      data: {
        id: updated.id,
        applicationRole: updated.applicationRole,
        isSuspended: updated.isSuspended,
        dailyJobQuota: updated.dailyJobQuota,
        storageQuotaBytes: Number(updated.storageQuotaBytes),
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
