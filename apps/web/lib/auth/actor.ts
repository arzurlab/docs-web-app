import { NextResponse } from "next/server";
import { getAppConfig } from "@ekasaar/config";
import type { File as DbFile, GuestSession, ProcessingJob, UserProfile } from "@ekasaar/database";
import { ValidationError } from "@ekasaar/validation";
import { isSecureOrigin, resolveRequestOrigin } from "@/lib/auth/angkorgate";
import { AuthorizationError, getAuthenticatedUser } from "@/lib/authorization/rbac";
import { getExistingGuestSession, getOrCreateGuestSession } from "@/lib/guest/session";

export type RequestActor =
  | {
      type: "user";
      profile: UserProfile;
      guestSession: GuestSession | null;
      newGuestCookie: null;
      guestCookieMaxAge: number;
    }
  | {
      type: "guest";
      profile: null;
      guestSession: GuestSession;
      newGuestCookie: string | null;
      guestCookieMaxAge: number;
    };

export async function resolveRequestActor(
  request: Request,
  options?: { createGuestIfNeeded?: boolean },
): Promise<RequestActor | null> {
  const authCtx = await getAuthenticatedUser(request);
  if (authCtx) {
    const existingGuest = await getExistingGuestSession(request);
    return {
      type: "user",
      profile: authCtx.profile,
      guestSession: existingGuest,
      newGuestCookie: null,
      guestCookieMaxAge: 0,
    };
  }

  if (options?.createGuestIfNeeded === false) {
    const existing = await getExistingGuestSession(request);
    if (!existing) return null;
    return {
      type: "guest",
      profile: null,
      guestSession: existing,
      newGuestCookie: null,
      guestCookieMaxAge: getAppConfig().guest.sessionTtlSeconds,
    };
  }

  const created = await getOrCreateGuestSession(request);
  return {
    type: "guest",
    profile: null,
    guestSession: created.session,
    newGuestCookie: created.newCookieValue,
    guestCookieMaxAge: created.maxAgeSeconds,
  };
}

export function attachGuestCookieIfNeeded(
  response: NextResponse,
  actor: RequestActor | null,
  request: Request,
): NextResponse {
  if (actor?.type === "guest" && actor.newGuestCookie) {
    const cfg = getAppConfig();
    const origin = resolveRequestOrigin(request);
    response.cookies.set(cfg.guest.cookieName, actor.newGuestCookie, {
      httpOnly: true,
      secure: isSecureOrigin(origin),
      sameSite: "lax",
      path: "/",
      maxAge: actor.guestCookieMaxAge,
    });
  }
  return response;
}

export function assertActorOwnsFile(actor: RequestActor | null, file: DbFile): void {
  if (!actor || file.isDeleted) {
    throw new AuthorizationError("File not found or access denied.", 403, "FORBIDDEN");
  }
  if (actor.type === "user") {
    if (actor.profile.applicationRole === "ADMIN" || actor.profile.applicationRole === "SUPER_ADMIN") {
      return;
    }
    if (file.ownerUserId && file.ownerUserId === actor.profile.id) return;
    if (actor.guestSession && file.guestSessionId === actor.guestSession.id) return;
    throw new AuthorizationError("You do not own this file.", 403, "FORBIDDEN");
  }
  if (!file.guestSessionId || file.guestSessionId !== actor.guestSession.id) {
    throw new AuthorizationError("This file does not belong to your guest session.", 403, "FORBIDDEN");
  }
}

export function assertActorOwnsJob(actor: RequestActor | null, job: ProcessingJob): void {
  if (!actor) {
    throw new AuthorizationError("Job access denied.", 403, "FORBIDDEN");
  }
  if (actor.type === "user") {
    if (actor.profile.applicationRole === "ADMIN" || actor.profile.applicationRole === "SUPER_ADMIN") {
      return;
    }
    if (job.ownerUserId && job.ownerUserId === actor.profile.id) return;
    if (actor.guestSession && job.guestSessionId === actor.guestSession.id) return;
    throw new AuthorizationError("You do not own this processing job.", 403, "FORBIDDEN");
  }
  if (!job.guestSessionId || job.guestSessionId !== actor.guestSession.id) {
    throw new AuthorizationError("This job does not belong to your guest session.", 403, "FORBIDDEN");
  }
}

export function apiErrorResponse(err: unknown): NextResponse {
  if (err instanceof AuthorizationError) {
    return NextResponse.json(
      { ok: false, error: { code: err.code, message: err.message } },
      { status: err.status },
    );
  }
  if (err instanceof ValidationError) {
    return NextResponse.json(
      { ok: false, error: { code: err.code, message: err.message } },
      { status: err.status },
    );
  }
  console.error("[api] Unhandled server error:", err);
  const isProduction = process.env.NODE_ENV === "production";
  const message = isProduction
    ? "Internal server error"
    : err instanceof Error
      ? err.message
      : "Unexpected server error";
  return NextResponse.json(
    { ok: false, error: { code: "INTERNAL_ERROR", message } },
    { status: 500 },
  );
}
