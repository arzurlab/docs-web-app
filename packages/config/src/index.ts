import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Ensures root `.env` is loaded when running scripts, tests, or worker processes
 * from nested directories in the monorepo.
 */
function ensureEnvLoaded(): void {
  if (process.env.DATABASE_URL || process.env.NEXT_RUNTIME) return;
  try {
    const envPath = path.join(process.cwd(), ".env");
    if (!fs.existsSync(envPath)) return;
    const raw = fs.readFileSync(envPath, "utf-8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // Ignore filesystem errors in restricted runtimes
  }
}

ensureEnvLoaded();

function parseCsvList(raw: string | undefined, fallback: string[]): string[] {
  if (!raw || !raw.trim()) return fallback;
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseIntSafe(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export interface EkasaarAppConfig {
  appUrl: string;
  nodeEnv: string;
  isProduction: boolean;
  database: {
    url: string;
    directUrl: string;
  };
  angkorGate: {
    baseUrl: string;
    publicUrl: string;
    consoleUrl: string;
    issuer: string;
    clientId: string;
    clientSecret?: string;
    workerClientId?: string;
    workerClientSecret?: string;
    superAdminRoles: string[];
    adminRoles: string[];
    adminPermissions: string[];
    callbackPath: string;
    logoutCallbackPath: string;
    scopes: string;
  };
  storage: {
    provider: "local" | "r2" | "s3";
    localDir: string;
    signingSecret: string;
    maxUploadBytes: number;
    r2AccountId?: string;
    r2AccessKeyId?: string;
    r2SecretAccessKey?: string;
    r2BucketName: string;
    r2PublicUrl?: string;
    s3Endpoint?: string;
    s3Region: string;
  };
  queue: {
    redisUrl?: string;
    mode: "auto" | "bullmq" | "local";
    workerConcurrency: number;
    aiWorkerConcurrency: number;
  };
  guest: {
    enabledByDefault: boolean;
    cookieName: string;
    sessionSecret: string;
    sessionTtlSeconds: number;
    fileRetentionSeconds: number;
    maxFileSizeBytes: number;
    maxFilesPerJob: number;
    maxConcurrentJobs: number;
    dailyJobQuota: number;
    maxPdfPages: number;
    maxImageDimension: number;
    maxTempStorageBytes: number;
  };
  ai: {
    provider: "python-rembg" | "http-inference" | "disabled";
    modelName: string;
    inferenceUrl?: string;
    apiKey?: string;
    maxThreads: number;
    workerIdleTimeoutMs: number;
    maxInferenceDimension: number;
  };
  ocr: {
    enabled: boolean;
    languages: string[];
    pythonExecutable: string;
  };
  workerApi: {
    url: string;
    secret: string;
  };
}

const DEV_STORAGE_SIGNING_SECRET =
  "ekasaar-dev-storage-signing-secret-change-in-production-0001";
const DEV_GUEST_SESSION_SECRET =
  "ekasaar-dev-guest-session-secret-change-in-production-0001";
const DEV_WORKER_API_SECRET =
  "ekasaar-dev-worker-api-secret-change-in-production-0001";

export function getAppConfig(): EkasaarAppConfig {
  const nodeEnv = process.env.NODE_ENV ?? "development";
  const isProduction = nodeEnv === "production";
  const isNextBuildPhase = process.env.NEXT_PHASE === "phase-production-build";
  const isVitest = Boolean(process.env.VITEST);

  const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";
  const storageSigningSecret =
    process.env.STORAGE_SIGNING_SECRET?.trim() || DEV_STORAGE_SIGNING_SECRET;
  const guestSessionSecret =
    process.env.GUEST_SESSION_SECRET?.trim() || DEV_GUEST_SESSION_SECRET;
  const workerApiSecret =
    process.env.WORKER_API_SECRET?.trim() || DEV_WORKER_API_SECRET;

  if (isProduction && !isNextBuildPhase && !isVitest) {
    const invalidSecrets: string[] = [];
    if (!databaseUrl) {
      invalidSecrets.push("DATABASE_URL");
    }
    if (
      !process.env.STORAGE_SIGNING_SECRET?.trim() ||
      storageSigningSecret === DEV_STORAGE_SIGNING_SECRET
    ) {
      invalidSecrets.push("STORAGE_SIGNING_SECRET");
    }
    if (
      !process.env.GUEST_SESSION_SECRET?.trim() ||
      guestSessionSecret === DEV_GUEST_SESSION_SECRET
    ) {
      invalidSecrets.push("GUEST_SESSION_SECRET");
    }
    if (
      !process.env.WORKER_API_SECRET?.trim() ||
      workerApiSecret === DEV_WORKER_API_SECRET
    ) {
      invalidSecrets.push("WORKER_API_SECRET");
    }
    if (invalidSecrets.length > 0) {
      throw new Error(
        `Missing or insecure production configuration for: ${invalidSecrets.join(", ")}. Set strong non-default values before running in production.`,
      );
    }
  }

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");

  const publicAgUrl = (
    process.env.NEXT_PUBLIC_ANGKORGATE_URL ??
    process.env.ANGKORGATE_URL ??
    "http://localhost:8080"
  ).replace(/\/+$/, "");
  const agBaseUrl = (process.env.ANGKORGATE_URL ?? publicAgUrl).replace(/\/+$/, "");
  const agIssuer = (process.env.ANGKORGATE_ISSUER ?? `${agBaseUrl}/oidc`).replace(/\/+$/, "");
  const agClientId =
    process.env.ANGKORGATE_CLIENT_ID ??
    process.env.NEXT_PUBLIC_ANGKORGATE_CLIENT_ID ??
    "ekasaar";

  const rawStorageProvider = (process.env.STORAGE_PROVIDER ?? "local").toLowerCase();
  const storageProvider: "local" | "r2" | "s3" =
    rawStorageProvider === "r2" ? "r2" : rawStorageProvider === "s3" ? "s3" : "local";

  const rawQueueMode = (process.env.QUEUE_MODE ?? "auto").toLowerCase();
  const queueMode: "auto" | "bullmq" | "local" =
    rawQueueMode === "bullmq" ? "bullmq" : rawQueueMode === "local" ? "local" : "auto";

  const rawAiProvider = (
    process.env.BACKGROUND_REMOVAL_PROVIDER ??
    process.env.AI_PROVIDER ??
    "python-rembg"
  ).toLowerCase();
  const aiProvider: "python-rembg" | "http-inference" | "disabled" =
    rawAiProvider === "http-inference"
      ? "http-inference"
      : rawAiProvider === "disabled"
        ? "disabled"
        : "python-rembg";

  return {
    appUrl,
    nodeEnv,
    isProduction,
    database: {
      url: databaseUrl,
      directUrl: process.env.DIRECT_URL?.trim() || databaseUrl,
    },
    angkorGate: {
      baseUrl: agBaseUrl,
      publicUrl: publicAgUrl,
      consoleUrl: (
        process.env.NEXT_PUBLIC_ANGKORGATE_CONSOLE_URL ?? "http://localhost:4000"
      ).replace(/\/+$/, ""),
      issuer: agIssuer,
      clientId: agClientId,
      clientSecret: process.env.ANGKORGATE_CLIENT_SECRET || undefined,
      workerClientId: process.env.ANGKORGATE_WORKER_CLIENT_ID || undefined,
      workerClientSecret: process.env.ANGKORGATE_WORKER_CLIENT_SECRET || undefined,
      superAdminRoles: parseCsvList(process.env.ANGKORGATE_SUPER_ADMIN_ROLES, ["SUPER_ADMIN"]),
      adminRoles: parseCsvList(process.env.ANGKORGATE_ADMIN_ROLES, ["ADMIN", "EKASAAR_ADMIN"]),
      adminPermissions: parseCsvList(process.env.ANGKORGATE_ADMIN_PERMISSIONS, ["ekasaar:admin"]),
      callbackPath: "/callback",
      logoutCallbackPath: "/logout/callback",
      scopes: "openid profile email roles permissions offline_access",
    },
    storage: {
      provider: storageProvider,
      localDir: process.env.STORAGE_LOCAL_DIR
        ? path.resolve(process.env.STORAGE_LOCAL_DIR)
        : path.resolve(process.cwd(), ".storage"),
      signingSecret: storageSigningSecret,
      maxUploadBytes: parseIntSafe(process.env.STORAGE_MAX_UPLOAD_BYTES, 100 * 1024 * 1024),
      r2AccountId: process.env.R2_ACCOUNT_ID || undefined,
      r2AccessKeyId: process.env.R2_ACCESS_KEY_ID || undefined,
      r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY || undefined,
      r2BucketName: process.env.R2_BUCKET_NAME || "ekasaar-private",
      r2PublicUrl: process.env.R2_PUBLIC_URL || undefined,
      s3Endpoint: process.env.S3_ENDPOINT || undefined,
      s3Region: process.env.S3_REGION || "auto",
    },
    queue: {
      redisUrl: process.env.REDIS_URL || undefined,
      mode: queueMode,
      workerConcurrency: parseIntSafe(process.env.WORKER_CONCURRENCY, 2),
      aiWorkerConcurrency: parseIntSafe(process.env.AI_WORKER_CONCURRENCY, 1),
    },
    guest: {
      enabledByDefault: true,
      cookieName: "ekasaar_guest_sid",
      sessionSecret: guestSessionSecret,
      sessionTtlSeconds: parseIntSafe(process.env.GUEST_SESSION_TTL, 86400),
      fileRetentionSeconds: parseIntSafe(process.env.GUEST_FILE_RETENTION, 3600),
      maxFileSizeBytes: parseIntSafe(process.env.GUEST_MAX_FILE_SIZE, 25 * 1024 * 1024),
      maxFilesPerJob: parseIntSafe(process.env.GUEST_MAX_FILES_PER_JOB, 10),
      maxConcurrentJobs: parseIntSafe(process.env.GUEST_MAX_CONCURRENT_JOBS, 2),
      dailyJobQuota: parseIntSafe(process.env.GUEST_DAILY_JOB_QUOTA, 25),
      maxPdfPages: parseIntSafe(process.env.GUEST_MAX_PDF_PAGES, 200),
      maxImageDimension: parseIntSafe(process.env.GUEST_MAX_IMAGE_DIMENSION, 8192),
      maxTempStorageBytes: 250 * 1024 * 1024, // 250 MB per guest session
    },
    ai: {
      provider: aiProvider,
      modelName: process.env.AI_MODEL_NAME || "birefnet-general-lite",
      inferenceUrl: process.env.AI_INFERENCE_URL || undefined,
      apiKey: process.env.AI_API_KEY || undefined,
      maxThreads: parseIntSafe(
        process.env.AI_MAX_THREADS,
        Math.max(1, Math.min(4, Math.floor((os.cpus().length || 4) / 2))),
      ),
      workerIdleTimeoutMs: parseIntSafe(process.env.AI_WORKER_IDLE_TIMEOUT_MS, 120_000),
      maxInferenceDimension: parseIntSafe(process.env.AI_MAX_INFERENCE_DIMENSION, 1024),
    },
    ocr: {
      enabled: (process.env.OCR_ENABLED ?? "true").toLowerCase() !== "false",
      languages: parseCsvList(process.env.OCR_LANGUAGES, ["eng"]),
      pythonExecutable: process.env.PYTHON_EXECUTABLE || "python",
    },
    workerApi: {
      url: (process.env.WORKER_API_URL ?? appUrl).replace(/\/+$/, ""),
      secret: workerApiSecret,
    },
  };
}

export const QUEUE_NAMES = {
  DOCUMENT: "document-jobs",
  CONVERSION: "conversion-jobs",
  IMAGE: "image-jobs",
  OCR: "ocr-jobs",
  AI_BG_REMOVAL: "ai-background-removal-jobs",
  CLEANUP: "cleanup-jobs",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];
