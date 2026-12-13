import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import {
  PKCE_TX_COOKIE,
  applyHttpOnlyOidcCookies,
  completeAngkorGateCallback,
  isSecureOrigin,
  resolveRequestOrigin,
} from "@/lib/auth/angkorgate";
import { getExistingGuestSession } from "@/lib/guest/session";
import { recordAuditLog } from "@/lib/security/audit";

export async function GET(request: NextRequest): Promise<Response> {
  const origin = resolveRequestOrigin(request);
  const oidcError = request.nextUrl.searchParams.get("error");
  if (oidcError) {
    const desc = request.nextUrl.searchParams.get("error_description") ?? oidcError;
    const errUrl = new URL("/auth/error", origin);
    errUrl.searchParams.set("reason", oidcError);
    errUrl.searchParams.set("detail", desc.slice(0, 200));
    const res = NextResponse.redirect(errUrl);
    res.cookies.delete(PKCE_TX_COOKIE);
    return res;
  }

  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  const signedTxCookie = request.cookies.get(PKCE_TX_COOKIE)?.value;

  if (!code || !state) {
    const errUrl = new URL("/auth/error?reason=missing_code_or_state", origin);
    return NextResponse.redirect(errUrl);
  }

  try {
    const { tokens, profile, redirectTo } = await completeAngkorGateCallback({
      code,
      state,
      signedTxCookie,
    });

    if (profile?.isSuspended) {
      const deniedUrl = new URL("/access-denied?reason=account_suspended", origin);
      const res = NextResponse.redirect(deniedUrl);
      res.cookies.delete(PKCE_TX_COOKIE);
      return res;
    }

    // Check if the user has active guest files so we can offer explicit opt-in transfer
    const guestSession = await getExistingGuestSession(request);
    let hasEligibleGuestFiles = false;
    if (guestSession && !guestSession.transferredToUserId) {
      const count = await prisma.file.count({
        where: {
          guestSessionId: guestSession.id,
          ownerUserId: null,
          isDeleted: false,
        },
      });
      hasEligibleGuestFiles = count > 0;
    }

    await recordAuditLog({
      actorUserId: profile?.id ?? null,
      actorSubject: profile?.angkorGateSubject ?? null,
      actorRole: profile?.applicationRole ?? null,
      action: "auth.oidc.login",
      targetType: "UserProfile",
      targetId: profile?.id ?? null,
      request,
    });

    const destination = new URL(redirectTo, origin);
    if (hasEligibleGuestFiles) {
      destination.searchParams.set("guestTransfer", "available");
    }

    const res = NextResponse.redirect(destination);
    res.cookies.delete(PKCE_TX_COOKIE);
    applyHttpOnlyOidcCookies(res.cookies, tokens, isSecureOrigin(origin));
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "OIDC callback verification failed";
    const errUrl = new URL("/auth/error", origin);
    errUrl.searchParams.set("reason", "callback_verification_failed");
    errUrl.searchParams.set("detail", msg.slice(0, 200));
    const res = NextResponse.redirect(errUrl);
    res.cookies.delete(PKCE_TX_COOKIE);
    return res;
  }
}
