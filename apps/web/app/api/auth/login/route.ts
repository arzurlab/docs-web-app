import { NextResponse, type NextRequest } from "next/server";
import {
  PKCE_TX_COOKIE,
  initiateAngkorGateLogin,
  isSecureOrigin,
  resolveRequestOrigin,
} from "@/lib/auth/angkorgate";

export async function GET(request: NextRequest): Promise<Response> {
  const origin = resolveRequestOrigin(request);
  const redirectTo = request.nextUrl.searchParams.get("redirect") ?? "/dashboard";
  const promptParam = request.nextUrl.searchParams.get("prompt");
  const prompt =
    promptParam === "login" ||
    promptParam === "consent" ||
    promptParam === "select_account" ||
    promptParam === "none"
      ? promptParam
      : undefined;

  try {
    const { authorizationUrl, signedTransaction } = await initiateAngkorGateLogin({
      origin,
      redirectTo,
      prompt,
    });

    const res = NextResponse.redirect(authorizationUrl);
    res.cookies.set(PKCE_TX_COOKIE, signedTransaction, {
      httpOnly: true,
      secure: isSecureOrigin(origin),
      sameSite: "lax",
      path: "/",
      maxAge: 600,
    });
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unable to reach AngkorGate OIDC provider";
    const errUrl = new URL("/auth/error", origin);
    errUrl.searchParams.set("reason", "discovery_failed");
    errUrl.searchParams.set("detail", msg.slice(0, 180));
    return NextResponse.redirect(errUrl);
  }
}
