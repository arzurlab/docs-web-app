import { NextResponse, type NextRequest } from "next/server";
import {
  apiErrorResponse,
  attachGuestCookieIfNeeded,
  resolveRequestActor,
} from "@/lib/auth/actor";
import { createAndEnqueueToolJob } from "@/lib/processing/submit-job";

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const actor = await resolveRequestActor(request, { createGuestIfNeeded: true });
    if (!actor) {
      return NextResponse.json(
        { ok: false, error: { code: "NO_SESSION", message: "Session unavailable." } },
        { status: 400 },
      );
    }
    const rawBody = await request.json();
    const { job, queueMode } = await createAndEnqueueToolJob({
      actor,
      rawBody,
      forcedCategory: "images",
      request,
    });
    const res = NextResponse.json(
      { ok: true, data: { jobId: job.id, status: job.status, queueMode } },
      { status: 202 },
    );
    return attachGuestCookieIfNeeded(res, actor, request);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
