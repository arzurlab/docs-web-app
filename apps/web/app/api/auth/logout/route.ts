import { NextResponse, type NextRequest } from "next/server";
import { resolveOidcCookieNames } from "@angkorgate/nextjs/server";
import {
  buildOidcLogoutRedirect,
  clearHttpOnlyOidcCookies,
  resolveRequestOrigin,
} from "@/lib/auth/angkorgate";

async function handleLogout(request: NextRequest): Promise<Response> {
  const origin = resolveRequestOrigin(request);
  const names = resolveOidcCookieNames();
  const accessToken = request.cookies.get(names.accessCookie)?.value ?? null;
  const refreshToken = request.cookies.get(names.refreshCookie)?.value ?? null;
  const idToken = request.cookies.get(names.idCookie)?.value ?? null;

  let endSessionUrl = `${origin}/logout/callback`;
  try {
    endSessionUrl = await buildOidcLogoutRedirect({
      origin,
      accessToken,
      refreshToken,
      idToken,
    });
  } catch {
    endSessionUrl = `${origin}/logout/callback`;
  }

  if (request.method === "POST") {
    const res = NextResponse.json({ ok: true, data: { redirectUrl: endSessionUrl } });
    clearHttpOnlyOidcCookies(res.cookies);
    return res;
  }

  const res = NextResponse.redirect(endSessionUrl);
  clearHttpOnlyOidcCookies(res.cookies);
  return res;
}

export async function GET(request: NextRequest): Promise<Response> {
  return handleLogout(request);
}

export async function POST(request: NextRequest): Promise<Response> {
  return handleLogout(request);
}
