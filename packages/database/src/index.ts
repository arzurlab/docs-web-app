import "@ekasaar/config";
import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  ekasaarPrisma?: PrismaClient;
};

export const prisma: PrismaClient =
  globalForPrisma.ekasaarPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.ekasaarPrisma = prisma;
}

export * from "@prisma/client";

export interface GuestPolicySettings {
  enabled: boolean;
  maxFileSizeBytes: number;
  maxFilesPerJob: number;
  maxConcurrentJobs: number;
  dailyJobQuota: number;
  sessionTtlSeconds: number;
  fileRetentionSeconds: number;
  maxPdfPages: number;
  maxImageDimension: number;
  maxTempStorageBytes: number;
}

export async function getGuestPolicySettings(
  defaults: GuestPolicySettings,
): Promise<GuestPolicySettings> {
  try {
    const row = await prisma.systemSetting.findUnique({
      where: { key: "guest.policy" },
    });
    if (!row || !row.valueJson || typeof row.valueJson !== "object") {
      return defaults;
    }
    const raw = row.valueJson as Partial<GuestPolicySettings>;
    return {
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : defaults.enabled,
      maxFileSizeBytes:
        typeof raw.maxFileSizeBytes === "number" && raw.maxFileSizeBytes > 0
          ? raw.maxFileSizeBytes
          : defaults.maxFileSizeBytes,
      maxFilesPerJob:
        typeof raw.maxFilesPerJob === "number" && raw.maxFilesPerJob > 0
          ? raw.maxFilesPerJob
          : defaults.maxFilesPerJob,
      maxConcurrentJobs:
        typeof raw.maxConcurrentJobs === "number" && raw.maxConcurrentJobs > 0
          ? raw.maxConcurrentJobs
          : defaults.maxConcurrentJobs,
      dailyJobQuota:
        typeof raw.dailyJobQuota === "number" && raw.dailyJobQuota > 0
          ? raw.dailyJobQuota
          : defaults.dailyJobQuota,
      sessionTtlSeconds:
        typeof raw.sessionTtlSeconds === "number" && raw.sessionTtlSeconds > 0
          ? raw.sessionTtlSeconds
          : defaults.sessionTtlSeconds,
      fileRetentionSeconds:
        typeof raw.fileRetentionSeconds === "number" && raw.fileRetentionSeconds > 0
          ? raw.fileRetentionSeconds
          : defaults.fileRetentionSeconds,
      maxPdfPages:
        typeof raw.maxPdfPages === "number" && raw.maxPdfPages > 0
          ? raw.maxPdfPages
          : defaults.maxPdfPages,
      maxImageDimension:
        typeof raw.maxImageDimension === "number" && raw.maxImageDimension > 0
          ? raw.maxImageDimension
          : defaults.maxImageDimension,
      maxTempStorageBytes:
        typeof raw.maxTempStorageBytes === "number" && raw.maxTempStorageBytes > 0
          ? raw.maxTempStorageBytes
          : defaults.maxTempStorageBytes,
    };
  } catch {
    return defaults;
  }
}
