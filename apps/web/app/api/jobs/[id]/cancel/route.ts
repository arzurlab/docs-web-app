import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { cancelQueuedOrRunningJob } from "@ekasaar/processing";
import {
  apiErrorResponse,
  assertActorOwnsJob,
  resolveRequestActor,
} from "@/lib/auth/actor";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { id } = await context.params;
    const actor = await resolveRequestActor(request, { createGuestIfNeeded: false });
    const job = await prisma.processingJob.findUnique({ where: { id } });
    if (!job) {
      return NextResponse.json(
        { ok: false, error: { code: "NOT_FOUND", message: "Job not found." } },
        { status: 404 },
      );
    }
    assertActorOwnsJob(actor, job);

    const cancelled = await cancelQueuedOrRunningJob(job.id);
    return NextResponse.json({
      ok: true,
      data: { jobId: job.id, cancelled },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
