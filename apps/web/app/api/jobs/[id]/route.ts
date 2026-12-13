import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import {
  apiErrorResponse,
  assertActorOwnsJob,
  resolveRequestActor,
} from "@/lib/auth/actor";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { id } = await context.params;
    const actor = await resolveRequestActor(request, { createGuestIfNeeded: false });
    const job = await prisma.processingJob.findUnique({
      where: { id },
      include: {
        files: {
          include: { file: true },
          orderBy: { orderIndex: "asc" },
        },
      },
    });

    if (!job) {
      return NextResponse.json(
        { ok: false, error: { code: "NOT_FOUND", message: "Job not found." } },
        { status: 404 },
      );
    }
    assertActorOwnsJob(actor, job);

    const inputs = job.files
      .filter((f) => f.role === "INPUT")
      .map((f) => ({
        id: f.file.id,
        name: f.file.originalName,
        extension: f.file.extension,
        sizeBytes: Number(f.file.sizeBytes),
      }));

    const outRecord = job.files.find((f) => f.role === "OUTPUT")?.file;

    return NextResponse.json({
      ok: true,
      data: {
        id: job.id,
        toolSlug: job.toolSlug,
        queueName: job.queueName,
        status: job.status,
        progress: job.progress,
        stage: job.stage,
        attempts: job.attempts,
        maxAttempts: job.maxAttempts,
        errorCode: job.errorCode,
        errorMessage: job.errorMessage,
        durationMs: job.durationMs,
        resultSummary: job.resultSummaryJson,
        createdAt: job.createdAt.toISOString(),
        startedAt: job.startedAt?.toISOString() ?? null,
        completedAt: job.completedAt?.toISOString() ?? null,
        expiresAt: job.expiresAt?.toISOString() ?? null,
        inputs,
        outputFile: outRecord && !outRecord.isDeleted
          ? {
              id: outRecord.id,
              name: outRecord.originalName,
              extension: outRecord.extension,
              mimeType: outRecord.mimeType,
              sizeBytes: Number(outRecord.sizeBytes),
              width: outRecord.width,
              height: outRecord.height,
              pageCount: outRecord.pageCount,
              downloadUrl: `/api/files/${outRecord.id}/download`,
              previewUrl: `/api/files/${outRecord.id}/download?inline=1`,
            }
          : null,
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
