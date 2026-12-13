import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import {
  apiErrorResponse,
  attachGuestCookieIfNeeded,
  resolveRequestActor,
} from "@/lib/auth/actor";
import { createAndEnqueueToolJob } from "@/lib/processing/submit-job";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const actor = await resolveRequestActor(request, { createGuestIfNeeded: false });
    if (!actor) {
      return NextResponse.json({ ok: true, data: { jobs: [] } });
    }

    const jobs = await prisma.processingJob.findMany({
      where:
        actor.type === "user"
          ? { ownerUserId: actor.profile.id }
          : { guestSessionId: actor.guestSession.id },
      orderBy: { createdAt: "desc" },
      take: 50,
      include: {
        files: {
          include: { file: true },
          orderBy: { orderIndex: "asc" },
        },
      },
    });

    return NextResponse.json({
      ok: true,
      data: {
        jobs: jobs.map((j) => {
          const outFile = j.files.find((f) => f.role === "OUTPUT")?.file;
          return {
            id: j.id,
            toolSlug: j.toolSlug,
            status: j.status,
            progress: j.progress,
            stage: j.stage,
            errorCode: j.errorCode,
            errorMessage: j.errorMessage,
            durationMs: j.durationMs,
            resultSummary: j.resultSummaryJson,
            createdAt: j.createdAt.toISOString(),
            completedAt: j.completedAt?.toISOString() ?? null,
            outputFile: outFile && !outFile.isDeleted
              ? {
                  id: outFile.id,
                  name: outFile.originalName,
                  extension: outFile.extension,
                  mimeType: outFile.mimeType,
                  sizeBytes: Number(outFile.sizeBytes),
                  downloadUrl: `/api/files/${outFile.id}/download`,
                  previewUrl: `/api/files/${outFile.id}/download?inline=1`,
                }
              : null,
          };
        }),
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const actor = await resolveRequestActor(request, { createGuestIfNeeded: true });
    if (!actor) {
      return NextResponse.json(
        { ok: false, error: { code: "NO_SESSION", message: "Unable to create session." } },
        { status: 400 },
      );
    }

    const rawBody = await request.json();
    const { job, queueMode } = await createAndEnqueueToolJob({
      actor,
      rawBody,
      request,
    });

    const res = NextResponse.json(
      {
        ok: true,
        data: {
          jobId: job.id,
          status: job.status,
          progress: job.progress,
          stage: job.stage,
          queueMode,
          eventsUrl: `/api/jobs/${job.id}/events`,
        },
      },
      { status: 202 },
    );

    return attachGuestCookieIfNeeded(res, actor, request);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
