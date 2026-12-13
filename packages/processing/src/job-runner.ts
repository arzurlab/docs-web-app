import { getAppConfig } from "@ekasaar/config";
import { getToolBySlug } from "@ekasaar/shared";
import { getGuestPolicySettings, prisma } from "@ekasaar/database";
import { buildStorageKey, computeSha256, getStorageProvider } from "@ekasaar/storage";
import { validateUploadedFile } from "@ekasaar/validation";
import { executeAiBackgroundRemovalTool } from "./ai-processor";
import { executeConversionTool } from "./conversion-processor";
import { executeImageTool } from "./image-processor";
import { executeOcrTool } from "./ocr-processor";
import { executePdfTool } from "./pdf-processor";
import { ProcessingEngineError } from "./python-bridge";
import type { ProcessorContext, ProcessorInputFile, ProcessorOutputArtifact } from "./types";

const activeAbortControllers = new Map<string, AbortController>();

function scrubSensitiveErrorText(raw: string): string {
  const withoutStderr = raw
    .replace(/\s*Stderr:[\s\S]*$/i, "")
    .replace(/Traceback \(most recent call last\):[\s\S]*/i, "");
  const withoutPaths = withoutStderr
    .replace(/[A-Za-z]:\\[^\s"'<>|]+/g, "[path]")
    .replace(/(?:\/(?:app|home|root|tmp|var|usr|opt|etc|srv|mnt|Users)\/[^\s"'<>|]+)/g, "[path]");
  return withoutPaths.replace(/\s+/g, " ").trim().slice(0, 300);
}

function sanitizeJobErrorMessage(err: unknown, isCancelled: boolean): string {
  if (isCancelled) {
    return "Job cancelled by user.";
  }
  if (err instanceof ProcessingEngineError) {
    if (err.code === "PYTHON_UNAVAILABLE") {
      return "Processing engine is temporarily unavailable. Please try again later.";
    }
    if (err.code === "ENGINE_CRASHED") {
      return "Processing engine encountered an unexpected error while handling your file.";
    }
    const cleaned = scrubSensitiveErrorText(err.message);
    return cleaned || "Processing failed.";
  }
  return "An unexpected error occurred while processing your file.";
}

export function triggerLocalJobAbort(jobId: string): boolean {
  const ctrl = activeAbortControllers.get(jobId);
  if (ctrl) {
    ctrl.abort();
    activeAbortControllers.delete(jobId);
    return true;
  }
  return false;
}

async function dispatchToToolEngine(ctx: ProcessorContext): Promise<ProcessorOutputArtifact> {
  const tool = getToolBySlug(ctx.toolSlug);
  if (!tool) {
    throw new ProcessingEngineError(`Unknown tool slug: ${ctx.toolSlug}`, "UNKNOWN_TOOL");
  }

  if (ctx.toolSlug === "remove-background") {
    return executeAiBackgroundRemovalTool(ctx);
  }
  if (ctx.toolSlug === "ocr-extract") {
    return executeOcrTool(ctx);
  }
  if (tool.categorySlug === "images") {
    return executeImageTool(ctx);
  }
  if (tool.categorySlug === "pdf-convert" || tool.categorySlug === "convert") {
    return executeConversionTool(ctx);
  }
  return executePdfTool(ctx);
}

export async function runProcessingJobById(
  jobId: string,
  workerId = "local-worker",
): Promise<void> {
  const job = await prisma.processingJob.findUnique({
    where: { id: jobId },
    include: {
      files: {
        include: { file: true },
        orderBy: { orderIndex: "asc" },
      },
    },
  });

  if (!job) return;
  if (job.status === "CANCELLED" || job.status === "EXPIRED" || job.status === "COMPLETED") {
    return;
  }

  const abortController = new AbortController();
  activeAbortControllers.set(jobId, abortController);
  const startedAt = new Date();
  const storage = getStorageProvider();
  const cfg = getAppConfig();
  const toolDef = getToolBySlug(job.toolSlug);

  await prisma.processingJob.update({
    where: { id: jobId },
    data: {
      status: "PROCESSING",
      progress: 5,
      stage: "Loading input files from private storage",
      workerId,
      startedAt,
      attempts: { increment: 1 },
      errorCode: null,
      errorMessage: null,
    },
  });

  const updateProgress = async (progress: number, stage: string): Promise<void> => {
    const latest = await prisma.processingJob.findUnique({
      where: { id: jobId },
      select: { status: true },
    });
    if (!latest || latest.status === "CANCELLED") {
      abortController.abort();
      throw new ProcessingEngineError("Job cancelled by user.", "JOB_CANCELLED");
    }
    await prisma.processingJob.update({
      where: { id: jobId },
      data: {
        progress: Math.max(5, Math.min(99, Math.round(progress))),
        stage,
      },
    });
  };

  try {
    const inputFiles: ProcessorInputFile[] = [];
    const auxiliaryFiles: ProcessorInputFile[] = [];

    for (const jf of job.files) {
      if (jf.role === "OUTPUT") continue;
      const buf = await storage.download(jf.file.storageKey);
      const item: ProcessorInputFile = {
        id: jf.file.id,
        originalName: jf.file.originalName,
        safeName: jf.file.safeName,
        extension: jf.file.extension,
        mimeType: jf.file.mimeType,
        buffer: buf,
      };
      if (jf.role === "AUXILIARY") auxiliaryFiles.push(item);
      else inputFiles.push(item);
    }

    if (inputFiles.length === 0) {
      throw new ProcessingEngineError("Job has no input files attached.", "NO_INPUT_FILES");
    }

    const artifact = await dispatchToToolEngine({
      jobId,
      toolSlug: job.toolSlug,
      inputs: inputFiles,
      auxiliaryInputs: auxiliaryFiles,
      options:
        job.optionsJson && typeof job.optionsJson === "object"
          ? (job.optionsJson as Record<string, unknown>)
          : {},
      signal: abortController.signal,
      onProgress: updateProgress,
    });

    // Avoid failing validation on legitimate empty text outputs (e.g., scanned image-only PDFs)
    let outputBuffer = artifact.buffer;
    if (outputBuffer.byteLength === 0 && artifact.extension.toLowerCase() === "txt") {
      outputBuffer = Buffer.from(
        "[No selectable text was found in this document. If this is a scanned PDF, try the OCR tool.]\n",
        "utf-8",
      );
    }

    // Validate generated output file signature & structure before saving
    const validatedOutput = await validateUploadedFile({
      originalName: artifact.fileName,
      declaredMimeType: artifact.mimeType,
      buffer: outputBuffer,
      maxSizeBytes: 500 * 1024 * 1024,
    });

    await updateProgress(92, "Uploading verified output to private storage");

    const isGuestJob = Boolean(job.guestSessionId && !job.ownerUserId);
    const guestPolicy = await getGuestPolicySettings({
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

    const retentionExpiresAt = isGuestJob
      ? new Date(Date.now() + guestPolicy.fileRetentionSeconds * 1000)
      : null;

    const storageKey = buildStorageKey({
      scope: isGuestJob ? "guest" : "user",
      ownerId: (job.ownerUserId ?? job.guestSessionId ?? "system"),
      fileName: validatedOutput.safeName,
    });

    await storage.upload(
      storageKey,
      validatedOutput.sanitizedBuffer,
      validatedOutput.canonicalMimeType,
    );

    const savedOutputFile = await prisma.file.create({
      data: {
        originalName: validatedOutput.safeName,
        safeName: validatedOutput.safeName,
        storageProvider: storage.providerType,
        storageKey,
        mimeType: validatedOutput.canonicalMimeType,
        extension: validatedOutput.extension,
        sizeBytes: BigInt(validatedOutput.sanitizedBuffer.byteLength),
        checksumSha256: computeSha256(validatedOutput.sanitizedBuffer),
        kind: "OUTPUT",
        pageCount: artifact.pageCount ?? null,
        width: artifact.width ?? null,
        height: artifact.height ?? null,
        metadataJson: (artifact.summary as object) ?? undefined,
        ownerUserId: job.ownerUserId,
        guestSessionId: job.guestSessionId,
        isTemporary: isGuestJob,
        expiresAt: retentionExpiresAt,
      },
    });

    await prisma.processingJobFile.create({
      data: {
        jobId: job.id,
        fileId: savedOutputFile.id,
        role: "OUTPUT",
        orderIndex: 0,
      },
    });

    const completedAt = new Date();
    const durationMs = Math.max(1, completedAt.getTime() - startedAt.getTime());

    await prisma.processingJob.update({
      where: { id: job.id },
      data: {
        status: "COMPLETED",
        progress: 100,
        stage: "Completed",
        completedAt,
        durationMs,
        expiresAt: retentionExpiresAt,
        resultSummaryJson: {
          outputFileId: savedOutputFile.id,
          outputFileName: savedOutputFile.originalName,
          outputSizeBytes: Number(savedOutputFile.sizeBytes),
          outputExtension: savedOutputFile.extension,
          ...(artifact.summary ?? {}),
        } as object,
      },
    });

    const inputSummary = inputFiles.map((f) => f.originalName).join(", ").slice(0, 240);
    await prisma.processingHistory.upsert({
      where: { jobId: job.id },
      update: {
        outputFileId: savedOutputFile.id,
        status: "COMPLETED",
        durationMs,
      },
      create: {
        jobId: job.id,
        toolSlug: job.toolSlug,
        toolName: toolDef?.name ?? job.toolSlug,
        inputSummary,
        outputFileId: savedOutputFile.id,
        status: "COMPLETED",
        durationMs,
        ownerUserId: job.ownerUserId,
        guestSessionId: job.guestSessionId,
        expiresAt: retentionExpiresAt,
      },
    });

    if (isGuestJob && job.guestSessionId) {
      const dateKey = new Date().toISOString().slice(0, 10);
      await prisma.guestUsage.upsert({
        where: {
          guestSessionId_dateKey: {
            guestSessionId: job.guestSessionId,
            dateKey,
          },
        },
        update: {
          bytesStored: { increment: BigInt(validatedOutput.sanitizedBuffer.byteLength) },
        },
        create: {
          guestSessionId: job.guestSessionId,
          dateKey,
          bytesStored: BigInt(validatedOutput.sanitizedBuffer.byteLength),
        },
      });
    }
  } catch (err) {
    const completedAt = new Date();
    const durationMs = Math.max(1, completedAt.getTime() - startedAt.getTime());
    const latest = await prisma.processingJob.findUnique({
      where: { id: jobId },
      select: { status: true },
    });

    const isCancelled =
      latest?.status === "CANCELLED" ||
      (err instanceof ProcessingEngineError && err.code === "JOB_CANCELLED");

    if (!isCancelled) {
      console.error(`[job-runner] Job ${jobId} (${job.toolSlug}) failed:`, err);
    }

    const errorCode =
      err instanceof ProcessingEngineError
        ? err.code
        : isCancelled
          ? "JOB_CANCELLED"
          : "PROCESSING_FAILED";
    const errorMessage = sanitizeJobErrorMessage(err, isCancelled);

    await prisma.processingJob.update({
      where: { id: jobId },
      data: {
        status: isCancelled ? "CANCELLED" : "FAILED",
        stage: isCancelled ? "Cancelled" : "Failed",
        errorCode,
        errorMessage,
        completedAt,
        cancelledAt: isCancelled ? completedAt : undefined,
        durationMs,
      },
    });

    await prisma.processingHistory.upsert({
      where: { jobId },
      update: {
        status: isCancelled ? "CANCELLED" : "FAILED",
        durationMs,
      },
      create: {
        jobId,
        toolSlug: job.toolSlug,
        toolName: toolDef?.name ?? job.toolSlug,
        inputSummary: job.files.map((f) => f.file.originalName).join(", ").slice(0, 240),
        status: isCancelled ? "CANCELLED" : "FAILED",
        durationMs,
        ownerUserId: job.ownerUserId,
        guestSessionId: job.guestSessionId,
      },
    });
  } finally {
    activeAbortControllers.delete(jobId);
  }
}
