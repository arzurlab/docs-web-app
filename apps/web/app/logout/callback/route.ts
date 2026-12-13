import { NextResponse, type NextRequest } from "next/server";
import { clearHttpOnlyOidcCookies, resolveRequestOrigin } from "@/lib/auth/angkorgate";

export async function GET(request: NextRequest): Promise<Response> {
  const origin = resolveRequestOrigin(request);
  const res = NextResponse.redirect(new URL("/?signedOut=1", origin));
  clearHttpOnlyOidcCookies(res.cookies);
  return res;
}
