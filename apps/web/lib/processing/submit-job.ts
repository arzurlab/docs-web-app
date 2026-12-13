import { getToolBySlug, findConversionPair } from "@ekasaar/shared";
import { type ProcessingJob, prisma } from "@ekasaar/database";
import { enqueueProcessingJob } from "@ekasaar/processing";
import { CreateJobRequestSchema, ValidationError } from "@ekasaar/validation";
import { type RequestActor, assertActorOwnsFile } from "@/lib/auth/actor";
import { AuthorizationError, isAdminRole } from "@/lib/authorization/rbac";
import { currentUtcDateKey, getActiveGuestPolicy, getTodayGuestUsage } from "@/lib/guest/session";
import { recordUserActivity } from "@/lib/security/audit";

export async function createAndEnqueueToolJob(params: {
  actor: RequestActor;
  rawBody: unknown;
  forcedCategory?: "pdf" | "images" | "conversions" | "ai" | "ocr";
  request?: Request;
}): Promise<{
  job: ProcessingJob;
  queueMode: "bullmq" | "local-dispatcher";
}> {
  const parsed = CreateJobRequestSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join("; "),
      "INVALID_JOB_REQUEST",
      400,
    );
  }

  const { toolSlug, inputFileIds, auxiliaryFileIds = [], options } = parsed.data;
  const staticTool = getToolBySlug(toolSlug);
  if (!staticTool) {
    throw new ValidationError(`Tool "${toolSlug}" does not exist.`, "UNKNOWN_TOOL", 404);
  }

  if (params.forcedCategory === "ai" && staticTool.categorySlug !== "ai") {
    throw new ValidationError("Endpoint accepts AI background removal jobs only.", "WRONG_ENDPOINT");
  }
  if (params.forcedCategory === "ocr" && staticTool.categorySlug !== "ocr") {
    throw new ValidationError("Endpoint accepts OCR jobs only.", "WRONG_ENDPOINT");
  }
  if (params.forcedCategory === "images" && staticTool.categorySlug !== "images") {
    throw new ValidationError("Endpoint accepts image toolkit jobs only.", "WRONG_ENDPOINT");
  }
  if (params.forcedCategory === "pdf" && !staticTool.categorySlug.startsWith("pdf-")) {
    throw new ValidationError("Endpoint accepts PDF jobs only.", "WRONG_ENDPOINT");
  }
  if (
    params.forcedCategory === "conversions" &&
    staticTool.categorySlug !== "convert" &&
    staticTool.categorySlug !== "pdf-convert"
  ) {
    throw new ValidationError("Endpoint accepts conversion jobs only.", "WRONG_ENDPOINT");
  }

  // Load live DB Tool record for admin-configured access, enablement, and limits
  const dbTool = await prisma.tool.findUnique({ where: { slug: toolSlug } });
  const isEnabled = dbTool ? dbTool.isEnabled : true;
  if (!isEnabled) {
    throw new ValidationError(
      `Tool "${staticTool.name}" is currently disabled by an administrator.`,
      "TOOL_DISABLED",
      403,
    );
  }

  const accessLevel = dbTool ? dbTool.accessLevel : staticTool.accessLevel;
  const guestEnabled = dbTool ? dbTool.guestEnabled : staticTool.guestEnabled;
  const toolMaxFileSize = dbTool ? Number(dbTool.maxFileSizeBytes) : staticTool.maxFileSizeBytes;
  const toolMaxFilesCount = dbTool ? dbTool.maxFilesCount : staticTool.maxFilesCount;

  // Enforce access control
  if (accessLevel === "ADMIN_ONLY") {
    if (params.actor.type !== "user" || !isAdminRole(params.actor.profile.applicationRole)) {
      throw new AuthorizationError("This tool is restricted to administrators.", 403, "FORBIDDEN");
    }
  } else if (accessLevel === "AUTHENTICATED" || !guestEnabled) {
    if (params.actor.type !== "user") {
      throw new AuthorizationError(
        `"${staticTool.name}" requires signing in with your AngkorGate account.`,
        401,
        "UNAUTHORIZED",
      );
    }
  }

  const guestPolicy = await getActiveGuestPolicy();
  if (params.actor.type === "guest") {
    if (!guestPolicy.enabled) {
      throw new AuthorizationError(
        "Guest processing is currently disabled. Please sign in with AngkorGate.",
        401,
        "UNAUTHORIZED",
      );
    }

    const maxAllowedFiles = Math.min(toolMaxFilesCount, guestPolicy.maxFilesPerJob);
    if (inputFileIds.length > maxAllowedFiles) {
      throw new ValidationError(
        `Guest mode allows up to ${maxAllowedFiles} files per operation.`,
        "GUEST_MAX_FILES_EXCEEDED",
        400,
      );
    }

    // Concurrent guest jobs check
    const activeGuestJobs = await prisma.processingJob.count({
      where: {
        guestSessionId: params.actor.guestSession.id,
        status: { in: ["PENDING", "QUEUED", "PROCESSING"] },
      },
    });
    if (activeGuestJobs >= guestPolicy.maxConcurrentJobs) {
      throw new ValidationError(
        `Maximum concurrent guest jobs (${guestPolicy.maxConcurrentJobs}) reached. Wait for active jobs to complete or sign in.`,
        "GUEST_CONCURRENCY_EXCEEDED",
        429,
      );
    }

    // Daily guest job quota check
    const todayUsage = await getTodayGuestUsage(params.actor.guestSession.id);
    if (todayUsage.jobsCount >= guestPolicy.dailyJobQuota) {
      throw new ValidationError(
        `Daily guest processing quota (${guestPolicy.dailyJobQuota} jobs) reached. Sign in with AngkorGate for higher limits.`,
        "GUEST_DAILY_QUOTA_EXCEEDED",
        429,
      );
    }
  } else {
    if (inputFileIds.length > toolMaxFilesCount) {
      throw new ValidationError(
        `This tool accepts at most ${toolMaxFilesCount} files per job.`,
        "MAX_FILES_EXCEEDED",
        400,
      );
    }
    const startOfDay = new Date(`${currentUtcDateKey()}T00:00:00.000Z`);
    const todayUserJobs = await prisma.processingJob.count({
      where: {
        ownerUserId: params.actor.profile.id,
        createdAt: { gte: startOfDay },
      },
    });
    if (todayUserJobs >= params.actor.profile.dailyJobQuota) {
      throw new ValidationError(
        `Daily processing quota (${params.actor.profile.dailyJobQuota} jobs) reached.`,
        "USER_DAILY_QUOTA_EXCEEDED",
        429,
      );
    }
  }

  // Load and verify ownership + format + size of every input file
  const allIds = [...inputFileIds, ...auxiliaryFileIds];
  const files = await prisma.file.findMany({
    where: { id: { in: allIds }, isDeleted: false },
  });
  const fileMap = new Map(files.map((f) => [f.id, f]));

  const allowedExts = new Set(staticTool.inputFormats.map((f) => f.toLowerCase()));
  const effectiveMaxBytes =
    params.actor.type === "guest"
      ? Math.min(toolMaxFileSize, guestPolicy.maxFileSizeBytes)
      : toolMaxFileSize;

  for (const id of inputFileIds) {
    const f = fileMap.get(id);
    if (!f) {
      throw new ValidationError(`Input file ${id} not found.`, "FILE_NOT_FOUND", 404);
    }
    assertActorOwnsFile(params.actor, f);
    if (!allowedExts.has(f.extension.toLowerCase())) {
      throw new ValidationError(
        `File "${f.originalName}" (.${f.extension}) is not supported by ${staticTool.name}.`,
        "UNSUPPORTED_INPUT_FORMAT",
        415,
      );
    }
    if (Number(f.sizeBytes) > effectiveMaxBytes) {
      throw new ValidationError(
        `File "${f.originalName}" exceeds the ${(effectiveMaxBytes / (1024 * 1024)).toFixed(0)} MB limit.`,
        "FILE_TOO_LARGE",
        413,
      );
    }
    if (
      params.actor.type === "guest" &&
      f.pageCount &&
      f.pageCount > guestPolicy.maxPdfPages
    ) {
      throw new ValidationError(
        `File "${f.originalName}" has ${f.pageCount} pages, exceeding the guest limit of ${guestPolicy.maxPdfPages} pages.`,
        "GUEST_MAX_PAGES_EXCEEDED",
        400,
      );
    }
  }

  for (const auxId of auxiliaryFileIds) {
    const f = fileMap.get(auxId);
    if (!f) {
      throw new ValidationError(`Auxiliary file ${auxId} not found.`, "FILE_NOT_FOUND", 404);
    }
    assertActorOwnsFile(params.actor, f);
  }

  // Validate universal-converter pair upfront for every input file so unsupported format pairs fail fast with 400
  if (toolSlug === "universal-converter") {
    const targetFormat = String(options.targetFormat || options.format || "pdf").toLowerCase();
    const checkedPairKeys = new Set<string>();
    for (const fileId of inputFileIds) {
      const inputFile = fileMap.get(fileId)!;
      const pair = findConversionPair(inputFile.extension, targetFormat);
      if (!pair) {
        throw new ValidationError(
          `Conversion from .${inputFile.extension} to .${targetFormat} is not supported (file "${inputFile.originalName}").`,
          "UNSUPPORTED_CONVERSION_PAIR",
          400,
        );
      }
      if (!checkedPairKeys.has(pair.pairKey)) {
        checkedPairKeys.add(pair.pairKey);
        const dbPair = await prisma.conversion.findUnique({ where: { pairKey: pair.pairKey } });
        if (dbPair && !dbPair.isEnabled) {
          throw new ValidationError(
            `Conversion ${pair.pairKey} is currently disabled by an administrator.`,
            "CONVERSION_DISABLED",
            403,
          );
        }
      }
    }
  }

  const expiresAt =
    params.actor.type === "guest"
      ? new Date(Date.now() + guestPolicy.fileRetentionSeconds * 1000)
      : null;

  const job = await prisma.processingJob.create({
    data: {
      queueName: dbTool?.workerQueue ?? staticTool.workerQueue,
      toolSlug,
      toolId: dbTool?.id ?? null,
      status: "PENDING",
      progress: 0,
      stage: "Created",
      optionsJson: options as object,
      ownerUserId: params.actor.type === "user" ? params.actor.profile.id : null,
      guestSessionId: params.actor.type === "guest" ? params.actor.guestSession.id : null,
      expiresAt,
      files: {
        create: [
          ...inputFileIds.map((fid, idx) => ({
            fileId: fid,
            role: "INPUT" as const,
            orderIndex: idx,
          })),
          ...auxiliaryFileIds.map((fid, idx) => ({
            fileId: fid,
            role: "AUXILIARY" as const,
            orderIndex: idx,
          })),
        ],
      },
    },
  });

  if (params.actor.type === "guest") {
    const dateKey = currentUtcDateKey();
    await prisma.guestUsage.upsert({
      where: {
        guestSessionId_dateKey: {
          guestSessionId: params.actor.guestSession.id,
          dateKey,
        },
      },
      update: { jobsCount: { increment: 1 } },
      create: {
        guestSessionId: params.actor.guestSession.id,
        dateKey,
        jobsCount: 1,
      },
    });
  }

  await recordUserActivity({
    userProfileId: params.actor.type === "user" ? params.actor.profile.id : null,
    guestSessionId: params.actor.type === "guest" ? params.actor.guestSession.id : null,
    action: "job.created",
    resourceType: "ProcessingJob",
    resourceId: job.id,
    metadataJson: { toolSlug, inputCount: inputFileIds.length },
    request: params.request,
  });

  const dispatched = await enqueueProcessingJob({
    jobId: job.id,
    toolSlug,
    queueName: job.queueName,
  });

  const updated = await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } });
  return {
    job: updated,
    queueMode: dispatched.mode,
  };
}
