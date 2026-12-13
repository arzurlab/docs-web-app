import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getAppConfig } from "@ekasaar/config";
import {
  type GuestPolicySettings,
  type GuestSession,
  type GuestUsage,
  getGuestPolicySettings,
  prisma,
} from "@ekasaar/database";
import { buildStorageKey, getStorageProvider } from "@ekasaar/storage";

export function hashGuestToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function signGuestCookieValue(rawToken: string, secret?: string): string {
  const signingSecret = secret ?? getAppConfig().guest.sessionSecret;
  const mac = crypto.createHmac("sha256", signingSecret).update(rawToken).digest("base64url");
  return `${rawToken}.${mac}`;
}

export function verifyGuestCookieValue(
  signedValue: string | undefined | null,
  secret?: string,
): string | null {
  if (!signedValue) return null;
  const parts = signedValue.split(".");
  if (parts.length !== 2) return null;
  const [rawToken, providedMac] = parts;
  if (!rawToken || !providedMac || rawToken.length < 24) return null;

  const signingSecret = secret ?? getAppConfig().guest.sessionSecret;
  const expectedMac = crypto
    .createHmac("sha256", signingSecret)
    .update(rawToken)
    .digest("base64url");
  const a = Buffer.from(providedMac, "utf-8");
  const b = Buffer.from(expectedMac, "utf-8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  return rawToken;
}

export function hashClientIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  return crypto
    .createHash("sha256")
    .update(`${ip}:${getAppConfig().guest.sessionSecret}`)
    .digest("hex")
    .slice(0, 32);
}

export async function getActiveGuestPolicy(): Promise<GuestPolicySettings> {
  const cfg = getAppConfig();
  return getGuestPolicySettings({
    enabled: cfg.guest.enabledByDefault,
    maxFileSizeBytes: cfg.guest.maxFileSizeBytes,
    maxFilesPerJob: cfg.guest.maxFilesPerJob,
    maxConcurrentJobs: cfg.guest.maxConcurrentJobs,
    dailyJobQuota: cfg.guest.dailyJobQuota,
    sessionTtlSeconds: cfg.guest.sessionTtlSeconds,
    fileRetentionSeconds: cfg.guest.fileRetentionSeconds,
    maxPdfPages: cfg.guest.maxPdfPages,
    maxImageDimension: cfg.guest.maxImageDimension,
    maxTempStorageBytes: cfg.guest.maxTempStorageBytes,
  });
}

export function extractSignedGuestCookieFromRequest(request?: Request): string | null {
  const cookieName = getAppConfig().guest.cookieName;
  if (!request) return null;
  const cookieHeader = request.headers.get("cookie") ?? "";
  const match = cookieHeader
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${cookieName}=`));
  if (!match) return null;
  try {
    return decodeURIComponent(match.slice(cookieName.length + 1));
  } catch {
    return match.slice(cookieName.length + 1);
  }
}

export async function getExistingGuestSession(request?: Request): Promise<GuestSession | null> {
  const cfg = getAppConfig();
  let signedVal: string | null = null;

  if (request) {
    signedVal = extractSignedGuestCookieFromRequest(request);
  } else {
    const cookieStore = await cookies();
    signedVal = cookieStore.get(cfg.guest.cookieName)?.value ?? null;
  }

  const rawToken = verifyGuestCookieValue(signedVal);
  if (!rawToken) return null;

  const tokenHash = hashGuestToken(rawToken);
  const session = await prisma.guestSession.findUnique({
    where: { sessionTokenHash: tokenHash },
  });

  if (!session || !session.isActive || session.expiresAt.getTime() <= Date.now()) {
    return null;
  }

  // Sliding session renewal when more than 10 minutes have elapsed since lastSeenAt
  if (Date.now() - session.lastSeenAt.getTime() > 10 * 60 * 1000) {
    const policy = await getActiveGuestPolicy();
    const renewedExpiry = new Date(Date.now() + policy.sessionTtlSeconds * 1000);
    return prisma.guestSession.update({
      where: { id: session.id },
      data: {
        lastSeenAt: new Date(),
        expiresAt: renewedExpiry,
      },
    });
  }

  return session;
}

export async function getOrCreateGuestSession(request?: Request): Promise<{
  session: GuestSession;
  newCookieValue: string | null;
  maxAgeSeconds: number;
}> {
  const policy = await getActiveGuestPolicy();
  if (!policy.enabled) {
    throw new Error("Guest mode is currently disabled by the administrator.");
  }

  const existing = await getExistingGuestSession(request);
  if (existing) {
    return {
      session: existing,
      newCookieValue: null,
      maxAgeSeconds: policy.sessionTtlSeconds,
    };
  }

  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashGuestToken(rawToken);
  const signedCookie = signGuestCookieValue(rawToken);
  const expiresAt = new Date(Date.now() + policy.sessionTtlSeconds * 1000);

  const ip =
    request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    request?.headers.get("x-real-ip") ??
    null;
  const userAgent = request?.headers.get("user-agent")?.slice(0, 255) ?? null;

  const session = await prisma.guestSession.create({
    data: {
      sessionTokenHash: tokenHash,
      ipHash: hashClientIp(ip),
      userAgent,
      isActive: true,
      expiresAt,
      lastSeenAt: new Date(),
    },
  });

  return {
    session,
    newCookieValue: signedCookie,
    maxAgeSeconds: policy.sessionTtlSeconds,
  };
}

export function currentUtcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function getTodayGuestUsage(guestSessionId: string): Promise<GuestUsage> {
  const dateKey = currentUtcDateKey();
  return prisma.guestUsage.upsert({
    where: {
      guestSessionId_dateKey: {
        guestSessionId,
        dateKey,
      },
    },
    update: {},
    create: {
      guestSessionId,
      dateKey,
    },
  });
}

export async function transferGuestSessionToAccount(params: {
  guestSessionId: string;
  userProfileId: string;
  fileIds?: string[];
  transferAll?: boolean;
}): Promise<{ transferredFilesCount: number; transferredJobsCount: number }> {
  const session = await prisma.guestSession.findUnique({
    where: { id: params.guestSessionId },
  });

  if (!session || !session.isActive) {
    throw new Error("Guest session not found or inactive.");
  }
  if (session.transferredToUserId && session.transferredToUserId !== params.userProfileId) {
    throw new Error("Guest session was already transferred to another account.");
  }

  const whereFiles = {
    guestSessionId: session.id,
    ownerUserId: null,
    isDeleted: false,
    ...(params.transferAll === false && params.fileIds?.length
      ? { id: { in: params.fileIds } }
      : {}),
  };

  const eligibleFiles = await prisma.file.findMany({ where: whereFiles });
  if (eligibleFiles.length === 0) {
    return { transferredFilesCount: 0, transferredJobsCount: 0 };
  }

  const storage = getStorageProvider();
  let transferredFilesCount = 0;

  for (const file of eligibleFiles) {
    const newKey = buildStorageKey({
      scope: "user",
      ownerId: params.userProfileId,
      fileName: file.safeName,
    });

    const existsInStorage = await storage.exists(file.storageKey);
    if (existsInStorage) {
      await storage.move(file.storageKey, newKey);
    }

    await prisma.file.update({
      where: { id: file.id },
      data: {
        storageKey: existsInStorage ? newKey : file.storageKey,
        ownerUserId: params.userProfileId,
        guestSessionId: null,
        isTemporary: false,
        expiresAt: null,
      },
    });
    transferredFilesCount++;
  }

  const transferredFileIds = eligibleFiles.map((f) => f.id);
  const jobLinks = await prisma.processingJobFile.findMany({
    where: { fileId: { in: transferredFileIds } },
    select: { jobId: true },
  });
  const jobIds = Array.from(new Set(jobLinks.map((j) => j.jobId)));

  let transferredJobsCount = 0;
  if (jobIds.length > 0) {
    const updatedJobs = await prisma.processingJob.updateMany({
      where: {
        id: { in: jobIds },
        guestSessionId: session.id,
        ownerUserId: null,
      },
      data: {
        ownerUserId: params.userProfileId,
        guestSessionId: null,
        expiresAt: null,
      },
    });
    transferredJobsCount = updatedJobs.count;

    await prisma.processingHistory.updateMany({
      where: {
        jobId: { in: jobIds },
        guestSessionId: session.id,
        ownerUserId: null,
      },
      data: {
        ownerUserId: params.userProfileId,
        guestSessionId: null,
        expiresAt: null,
      },
    });
  }

  await prisma.guestSession.update({
    where: { id: session.id },
    data: {
      transferredToUserId: params.userProfileId,
      transferredAt: new Date(),
    },
  });

  return {
    transferredFilesCount,
    transferredJobsCount,
  };
}
