import { prisma } from "@ekasaar/database";
import { getStorageProvider } from "@ekasaar/storage";

export interface CleanupReport {
  deletedFilesCount: number;
  expiredJobsCount: number;
  expiredGuestSessionsCount: number;
}

export async function runExpiredResourcesCleanup(): Promise<CleanupReport> {
  const now = new Date();
  const storage = getStorageProvider();

  // 1. Delete expired temporary / guest files from storage and mark deleted in DB
  const expiredFiles = await prisma.file.findMany({
    where: {
      isDeleted: false,
      expiresAt: { lte: now },
    },
    take: 250,
  });

  let deletedFilesCount = 0;
  for (const file of expiredFiles) {
    try {
      await storage.delete(file.storageKey);
    } catch {
      // Ignore missing blob if already deleted
    }
    await prisma.file.update({
      where: { id: file.id },
      data: {
        isDeleted: true,
        deletedAt: now,
      },
    });
    deletedFilesCount++;
  }

  // 2. Mark expired jobs as EXPIRED
  const expiredJobsRes = await prisma.processingJob.updateMany({
    where: {
      expiresAt: { lte: now },
      status: { in: ["PENDING", "QUEUED", "COMPLETED"] },
    },
    data: {
      status: "EXPIRED",
    },
  });

  // 3. Deactivate expired guest sessions
  const expiredGuestRes = await prisma.guestSession.updateMany({
    where: {
      isActive: true,
      expiresAt: { lte: now },
    },
    data: {
      isActive: false,
    },
  });

  return {
    deletedFilesCount,
    expiredJobsCount: expiredJobsRes.count,
    expiredGuestSessionsCount: expiredGuestRes.count,
  };
}
