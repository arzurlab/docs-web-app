import type { NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import {
  apiErrorResponse,
  assertActorOwnsJob,
  resolveRequestActor,
} from "@/lib/auth/actor";

const TERMINAL_STATES = new Set(["COMPLETED", "FAILED", "CANCELLED", "EXPIRED"]);

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { id } = await context.params;
    const actor = await resolveRequestActor(request, { createGuestIfNeeded: false });
    const initialJob = await prisma.processingJob.findUnique({ where: { id } });

    if (!initialJob) {
      return Response.json(
        { ok: false, error: { code: "NOT_FOUND", message: "Job not found." } },
        { status: 404 },
      );
    }
    assertActorOwnsJob(actor, initialJob);

    const encoder = new TextEncoder();
    let closed = false;

    const stream = new ReadableStream({
      async start(controller) {
        const pushSnapshot = async (): Promise<boolean> => {
          const job = await prisma.processingJob.findUnique({
            where: { id },
            include: {
              files: {
                where: { role: "OUTPUT" },
                include: { file: true },
              },
            },
          });
          if (!job) {
            controller.enqueue(
              encoder.encode(`event: error\ndata: ${JSON.stringify({ message: "Job deleted" })}\n\n`),
            );
            return true;
          }

          const outFile = job.files[0]?.file;
          const payload = {
            id: job.id,
            status: job.status,
            progress: job.progress,
            stage: job.stage,
            errorCode: job.errorCode,
            errorMessage: job.errorMessage,
            durationMs: job.durationMs,
            resultSummary: job.resultSummaryJson,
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

          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
          return TERMINAL_STATES.has(job.status);
        };

        try {
          let done = await pushSnapshot();
          let ticks = 0;
          while (!done && !closed && ticks < 240) {
            await new Promise((r) => setTimeout(r, 650));
            if (closed || request.signal.aborted) break;
            done = await pushSnapshot();
            ticks++;
          }
        } catch {
          // Stream closed cleanly
        } finally {
          try {
            controller.close();
          } catch {
            // Already closed
          }
        }
      },
      cancel() {
        closed = true;
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
