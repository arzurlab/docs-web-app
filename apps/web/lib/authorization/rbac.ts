import { cookies, headers } from "next/headers";
import type { AngkorGateUser } from "@angkorgate/nextjs";
import { resolveOidcCookieNames } from "@angkorgate/nextjs/server";
import { type ApplicationRole, type UserProfile, prisma } from "@ekasaar/database";
import { synchronizeUserProfile, verifyServerAccessToken } from "@/lib/auth/angkorgate";

export class AuthorizationError extends Error {
  readonly status: number;
  readonly code: "UNAUTHORIZED" | "FORBIDDEN" | "SUSPENDED" | "AUTH_UNAVAILABLE";

  constructor(
    message: string,
    status: 401 | 403 | 503,
    code: "UNAUTHORIZED" | "FORBIDDEN" | "SUSPENDED" | "AUTH_UNAVAILABLE",
  ) {
    super(message);
    this.name = "AuthorizationError";
    this.status = status;
    this.code = code;
  }
}

export interface AuthenticatedContext {
  agUser: AngkorGateUser;
  profile: UserProfile;
  accessToken: string;
}

function extractBearerHeader(headerVal: string | null): string | null {
  if (!headerVal) return null;
  const match = /^Bearer\s+(.+)$/i.exec(headerVal.trim());
  return match?.[1]?.trim() ?? null;
}

export async function getAuthenticatedUser(
  request?: Request,
): Promise<AuthenticatedContext | null> {
  const cookieNames = resolveOidcCookieNames();
  let token: string | null = null;

  if (request) {
    token = extractBearerHeader(request.headers.get("authorization"));
    if (!token) {
      const cookieHeader = request.headers.get("cookie") ?? "";
      const match = cookieHeader
        .split(";")
        .map((c) => c.trim())
        .find((c) => c.startsWith(`${cookieNames.accessCookie}=`));
      if (match) {
        token = decodeURIComponent(match.slice(cookieNames.accessCookie.length + 1));
      }
    }
  } else {
    const hdrs = await headers();
    token = extractBearerHeader(hdrs.get("authorization"));
    if (!token) {
      const cookieStore = await cookies();
      token = cookieStore.get(cookieNames.accessCookie)?.value ?? null;
    }
  }

  if (!token) return null;

  let agUser: AngkorGateUser | null = null;
  try {
    agUser = await verifyServerAccessToken(token);
  } catch {
    throw new AuthorizationError(
      "AngkorGate identity verification service is currently unreachable.",
      503,
      "AUTH_UNAVAILABLE",
    );
  }

  if (!agUser) return null;

  let profile = await prisma.userProfile.findUnique({
    where: { angkorGateSubject: agUser.sub },
  });
  if (!profile) {
    profile = await synchronizeUserProfile(agUser);
  }

  if (profile.isSuspended) {
    throw new AuthorizationError(
      profile.suspendedReason
        ? `Your EKASAAR workspace access is suspended: ${profile.suspendedReason}`
        : "Your EKASAAR workspace access is suspended.",
      403,
      "SUSPENDED",
    );
  }

  return {
    agUser,
    profile,
    accessToken: token,
  };
}

export async function requireAuthenticatedUser(request?: Request): Promise<AuthenticatedContext> {
  const ctx = await getAuthenticatedUser(request);
  if (!ctx) {
    throw new AuthorizationError("Authentication through AngkorGate is required.", 401, "UNAUTHORIZED");
  }
  return ctx;
}

export function isAdminRole(role: ApplicationRole): boolean {
  return role === "ADMIN" || role === "SUPER_ADMIN";
}

export async function requireAdminUser(request?: Request): Promise<AuthenticatedContext> {
  const ctx = await requireAuthenticatedUser(request);
  if (!isAdminRole(ctx.profile.applicationRole)) {
    throw new AuthorizationError(
      "Administrator privileges are required for this operation.",
      403,
      "FORBIDDEN",
    );
  }
  return ctx;
}
