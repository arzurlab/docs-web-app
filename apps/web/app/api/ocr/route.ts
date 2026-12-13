import { NextResponse, type NextRequest } from "next/server";
import { getAppConfig } from "@ekasaar/config";
import {
  apiErrorResponse,
  attachGuestCookieIfNeeded,
  resolveRequestActor,
} from "@/lib/auth/actor";
import { createAndEnqueueToolJob } from "@/lib/processing/submit-job";

export async function GET(): Promise<Response> {
  const cfg = getAppConfig();
  return NextResponse.json({
    ok: true,
    data: {
      enabled: cfg.ocr.enabled,
      engine: "tesseract.js-wasm + pymupdf-searchable-pdf",
      configuredLanguages: cfg.ocr.languages,
      supportedLanguages: ["eng", "fra", "deu", "spa"],
    },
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
    const body = (await request.json()) as Record<string, unknown>;
    const { job, queueMode } = await createAndEnqueueToolJob({
      actor,
      rawBody: {
        ...body,
        toolSlug: "ocr-extract",
      },
      forcedCategory: "ocr",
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
