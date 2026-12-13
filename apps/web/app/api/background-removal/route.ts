import { NextResponse, type NextRequest } from "next/server";
import { checkPythonAiHealth } from "@ekasaar/processing";
import { BackgroundRemovalRequestSchema, ValidationError } from "@ekasaar/validation";
import {
  apiErrorResponse,
  attachGuestCookieIfNeeded,
  resolveRequestActor,
} from "@/lib/auth/actor";
import { createAndEnqueueToolJob } from "@/lib/processing/submit-job";

export async function GET(): Promise<Response> {
  const health = await checkPythonAiHealth();
  return NextResponse.json({
    ok: true,
    data: health,
  });
}

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const actor = await resolveRequestActor(request, { createGuestIfNeeded: true });
    if (!actor) {
      return NextResponse.json(
        { ok: false, error: { code: "NO_SESSION", message: "Session unavailable." } },
        { status: 400 },
      );
    }
    const body = (await request.json()) as unknown;
    const parsed = BackgroundRemovalRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((i) => i.message).join("; "),
        "INVALID_BG_REMOVAL_OPTIONS",
        400,
      );
    }

    const { job, queueMode } = await createAndEnqueueToolJob({
      actor,
      rawBody: {
        ...parsed.data,
        toolSlug: "remove-background",
      },
      forcedCategory: "ai",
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
