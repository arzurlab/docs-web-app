import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { apiErrorResponse } from "@/lib/auth/actor";
import { requireAuthenticatedUser } from "@/lib/authorization/rbac";
import { currentUtcDateKey } from "@/lib/guest/session";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const authCtx = await requireAuthenticatedUser(request);
    const uid = authCtx.profile.id;
    const startOfDay = new Date(`${currentUtcDateKey()}T00:00:00.000Z`);

    const [filesCount, storageAgg, totalJobs, completedJobs, todayJobs, foldersCount, favoritesCount] =
      await Promise.all([
        prisma.file.count({ where: { ownerUserId: uid, isDeleted: false } }),
        prisma.file.aggregate({
          where: { ownerUserId: uid, isDeleted: false },
          _sum: { sizeBytes: true },
        }),
        prisma.processingJob.count({ where: { ownerUserId: uid } }),
        prisma.processingJob.count({ where: { ownerUserId: uid, status: "COMPLETED" } }),
        prisma.processingJob.count({ where: { ownerUserId: uid, createdAt: { gte: startOfDay } } }),
        prisma.folder.count({ where: { ownerUserId: uid } }),
        prisma.favorite.count({ where: { userProfileId: uid } }),
      ]);

    const storageUsedBytes = Number(storageAgg._sum.sizeBytes ?? 0n);
    const storageQuotaBytes = Number(authCtx.profile.storageQuotaBytes);

    return NextResponse.json({
      ok: true,
      data: {
        filesCount,
        foldersCount,
        favoritesCount,
        totalJobs,
        completedJobs,
        todayJobs,
        dailyJobQuota: authCtx.profile.dailyJobQuota,
        remainingDailyJobs: Math.max(0, authCtx.profile.dailyJobQuota - todayJobs),
        storageUsedBytes,
        storageQuotaBytes,
        remainingStorageBytes: Math.max(0, storageQuotaBytes - storageUsedBytes),
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
