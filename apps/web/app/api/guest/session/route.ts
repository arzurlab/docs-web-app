import { NextResponse, type NextRequest } from "next/server";
import { getAppConfig } from "@ekasaar/config";
import { isSecureOrigin, resolveRequestOrigin } from "@/lib/auth/angkorgate";
import { apiErrorResponse } from "@/lib/auth/actor";
import { getActiveGuestPolicy, getOrCreateGuestSession } from "@/lib/guest/session";

async function handleGuestSession(request: NextRequest): Promise<Response> {
  try {
    const policy = await getActiveGuestPolicy();
    if (!policy.enabled) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "GUEST_DISABLED",
            message: "Guest access is currently disabled by an administrator.",
          },
        },
        { status: 403 },
      );
    }

    const { session, newCookieValue, maxAgeSeconds } = await getOrCreateGuestSession(request);
    const res = NextResponse.json({
      ok: true,
      data: {
        sessionId: session.id,
        expiresAt: session.expiresAt.toISOString(),
        policy,
      },
    });

    if (newCookieValue) {
      const cfg = getAppConfig();
      const origin = resolveRequestOrigin(request);
      res.cookies.set(cfg.guest.cookieName, newCookieValue, {
        httpOnly: true,
        secure: isSecureOrigin(origin),
        sameSite: "lax",
        path: "/",
        maxAge: maxAgeSeconds,
      });
    }
    return res;
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function GET(request: NextRequest): Promise<Response> {
  return handleGuestSession(request);
}

export async function POST(request: NextRequest): Promise<Response> {
  return handleGuestSession(request);
}
