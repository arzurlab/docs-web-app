import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { apiErrorResponse, attachGuestCookieIfNeeded, resolveRequestActor } from "@/lib/auth/actor";
import { getActiveGuestPolicy, getTodayGuestUsage } from "@/lib/guest/session";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const actor = await resolveRequestActor(request, { createGuestIfNeeded: true });
    const policy = await getActiveGuestPolicy();

    if (!actor || actor.type === "user") {
      return NextResponse.json({
        ok: true,
        data: {
          mode: "authenticated",
          policy,
          usage: null,
        },
      });
    }

    const usage = await getTodayGuestUsage(actor.guestSession.id);
    const activeJobs = await prisma.processingJob.count({
      where: {
        guestSessionId: actor.guestSession.id,
        status: { in: ["PENDING", "QUEUED", "PROCESSING"] },
      },
    });

    const res = NextResponse.json({
      ok: true,
      data: {
        mode: "guest",
        sessionId: actor.guestSession.id,
        expiresAt: actor.guestSession.expiresAt.toISOString(),
        policy,
        usage: {
          dateKey: usage.dateKey,
          jobsCount: usage.jobsCount,
          remainingDailyJobs: Math.max(0, policy.dailyJobQuota - usage.jobsCount),
          activeConcurrentJobs: activeJobs,
          filesUploadedCount: usage.filesUploadedCount,
          bytesUploaded: Number(usage.bytesUploaded),
          bytesStored: Number(usage.bytesStored),
        },
      },
    });

    return attachGuestCookieIfNeeded(res, actor, request);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
