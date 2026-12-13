import { NextResponse, type NextRequest } from "next/server";
import {
  AngkorGateUpstreamError,
  angkorgateMiddleware,
  resolveOidcCookieNames,
} from "@angkorgate/nextjs/server";
import { getAppConfig } from "@ekasaar/config";
import {
  applyHttpOnlyOidcCookies,
  isSecureOrigin,
  mapIdpClaimsToApplicationRole,
  refreshConfidentialOidcTokens,
  resolveRequestOrigin,
  verifyServerAccessToken,
} from "@/lib/auth/angkorgate";

const cfg = getAppConfig();

const baseAngkorGateHandler = angkorgateMiddleware({
  baseUrl: cfg.angkorGate.baseUrl,
  clientId: cfg.angkorGate.clientId,
  clientSecret: cfg.angkorGate.clientSecret,
  issuer: cfg.angkorGate.issuer,
  audience: cfg.angkorGate.clientId,
  protectedRoutes: ["/dashboard", "/dashboard/*", "/admin", "/admin/*", "/api/user/*", "/api/admin/*"],
  publicRoutes: [
    "/",
    "/tools",
    "/tools/*",
    "/pricing",
    "/terms",
    "/privacy",
    "/login",
    "/signup",
    "/callback",
    "/logout/callback",
    "/access-denied",
    "/auth/error",
  ],
  loginPath: "/login",
  callbackPath: ["/callback", "/logout/callback"],
  afterSignInPath: "/dashboard",
  afterAuth(authCtx, request) {
    const pathname = request.nextUrl.pathname;
    if ((pathname === "/admin" || pathname.startsWith("/admin/")) && authCtx.isAuthenticated) {
      const mappedRole = authCtx.user ? mapIdpClaimsToApplicationRole(authCtx.user) : "USER";
      // Note: final DB applicationRole & suspension check also runs inside Server Components and Route Handlers.
      // Here we allow ADMIN/SUPER_ADMIN claims through and let server layout verify local DB role overrides too.
      void mappedRole;
    }
  },
});

export async function proxy(request: NextRequest): Promise<Response> {
  const cookieNames = resolveOidcCookieNames();
  const accessToken = request.cookies.get(cookieNames.accessCookie)?.value;
  const refreshToken = request.cookies.get(cookieNames.refreshCookie)?.value;
  const pathname = request.nextUrl.pathname;

  const requiresAuthCheck =
    pathname === "/dashboard" ||
    pathname.startsWith("/dashboard/") ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname.startsWith("/api/user/") ||
    pathname.startsWith("/api/admin/") ||
    pathname === "/login" ||
    pathname === "/signup";

  // Confidential Web token refresh using clientSecret + HttpOnly cookie rotation before middleware verifies
  if (requiresAuthCheck && refreshToken) {
    let validUser = null;
    if (accessToken) {
      try {
        validUser = await verifyServerAccessToken(accessToken);
      } catch (err) {
        if (err instanceof AngkorGateUpstreamError) {
          if (pathname.startsWith("/api/")) {
            return NextResponse.json(
              {
                ok: false,
                error: {
                  code: "AUTH_UNAVAILABLE",
                  message: "AngkorGate authentication service is temporarily unavailable.",
                },
              },
              { status: 503 },
            );
          }
          return NextResponse.redirect(
            new URL("/auth/error?reason=upstream_unavailable", request.url),
          );
        }
      }
    }

    if (!validUser) {
      try {
        const refreshed = await refreshConfidentialOidcTokens({ refreshToken });
        if (refreshed?.access_token) {
          const origin = resolveRequestOrigin(request);
          const secure = isSecureOrigin(origin);

          // Forward refreshed token header to downstream server components / route handlers
          const cookieMap = new Map<string, string>();
          for (const c of request.cookies.getAll()) {
            cookieMap.set(c.name, c.value);
          }
          cookieMap.set(cookieNames.accessCookie, refreshed.access_token);
          if (refreshed.refresh_token) {
            cookieMap.set(cookieNames.refreshCookie, refreshed.refresh_token);
          }
          if (refreshed.id_token) {
            cookieMap.set(cookieNames.idCookie, refreshed.id_token);
          }

          const forwardedHeaders = new Headers(request.headers);
          forwardedHeaders.set(
            "cookie",
            Array.from(cookieMap.entries())
              .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
              .join("; "),
          );

          const nextRes =
            pathname === "/login" || pathname === "/signup"
              ? NextResponse.redirect(new URL("/dashboard", request.url))
              : NextResponse.next({ request: { headers: forwardedHeaders } });
          applyHttpOnlyOidcCookies(nextRes.cookies, refreshed, secure);
          return nextRes;
        }
      } catch (err) {
        if (err instanceof AngkorGateUpstreamError) {
          if (pathname.startsWith("/api/")) {
            return NextResponse.json(
              {
                ok: false,
                error: {
                  code: "AUTH_UNAVAILABLE",
                  message: "AngkorGate token endpoint is temporarily unavailable.",
                },
              },
              { status: 503 },
            );
          }
          return NextResponse.redirect(
            new URL("/auth/error?reason=upstream_unavailable", request.url),
          );
        }
      }
    }
  }

  return baseAngkorGateHandler(request);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|api/storage/signed(?:/|$)|api/files(?:/|$)|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
