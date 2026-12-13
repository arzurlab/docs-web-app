import crypto from "node:crypto";
import { clearJwksCache } from "@angkorgate/nextjs/server";
import { createPkceChallenge } from "@angkorgate/sdk";
import { beforeEach, describe, expect, it } from "vitest";
import {
  buildOidcLogoutRedirect,
  clearDiscoveryCache,
  completeAngkorGateCallback,
  discoverOidcMetadata,
  initiateAngkorGateLogin,
  mapIdpClaimsToApplicationRole,
  refreshConfidentialOidcTokens,
  signPkceTransaction,
  verifyServerAccessToken,
} from "@/lib/auth/angkorgate";

interface RsaSigningKey {
  kid: string;
  privateKey: CryptoKey;
  publicJwk: JsonWebKey & { kid: string; use: string; alg: string };
}

async function generateRsaSigningKey(kid: string): Promise<RsaSigningKey> {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const exported = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  return {
    kid,
    privateKey: pair.privateKey,
    publicJwk: {
      ...exported,
      kid,
      use: "sig",
      alg: "RS256",
    },
  };
}

async function signRs256Jwt(
  key: RsaSigningKey,
  payload: Record<string, unknown>,
): Promise<string> {
  const headerB64 = Buffer.from(
    JSON.stringify({ alg: "RS256", typ: "JWT", kid: key.kid }),
    "utf-8",
  ).toString("base64url");
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, signingInput);
  const sigB64 = Buffer.from(sig).toString("base64url");
  return `${headerB64}.${payloadB64}.${sigB64}`;
}

describe("AngkorGate IAM — OIDC Discovery, PKCE Confidential Exchange, RS256 JWKS & RBAC", () => {
  const baseUrl = "http://angkorgate.test";
  const issuer = "http://angkorgate.test/oidc";
  const clientId = "ekasaar";
  const clientSecret = "ag_secret_test_confidential_999";

  beforeEach(() => {
    clearDiscoveryCache();
    clearJwksCache();
  });

  it("performs OIDC discovery (/oidc/me UserInfo), Confidential Web PKCE S256 callback, JWKS verification, refresh, and logout", async () => {
    const key1 = await generateRsaSigningKey("ag-key-1");
    const key2 = await generateRsaSigningKey("ag-key-2");
    let activeKeys: RsaSigningKey[] = [key1];
    const revokedTokens: string[] = [];

    let storedChallenge = "";
    let storedNonce = "";

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

      if (url.endsWith("/oidc/.well-known/openid-configuration") || url.endsWith("/.well-known/openid-configuration")) {
        return Response.json({
          issuer,
          authorization_endpoint: `${baseUrl}/oidc/auth`,
          token_endpoint: `${baseUrl}/oidc/token`,
          userinfo_endpoint: `${baseUrl}/oidc/me`,
          jwks_uri: `${baseUrl}/oidc/jwks`,
          revocation_endpoint: `${baseUrl}/oidc/revoke`,
          end_session_endpoint: `${baseUrl}/oidc/session/end`,
        });
      }

      if (url === `${baseUrl}/oidc/jwks`) {
        return Response.json({ keys: activeKeys.map((k) => k.publicJwk) });
      }

      if (url === `${baseUrl}/oidc/token`) {
        const headers = new Headers(init?.headers);
        const expectedBasic = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
        if (headers.get("authorization") !== expectedBasic) {
          return Response.json({ error: "invalid_client" }, { status: 401 });
        }

        const params = new URLSearchParams(String(init?.body ?? ""));
        const grantType = params.get("grant_type");

        if (grantType === "authorization_code") {
          const verifier = params.get("code_verifier") ?? "";
          const computedChallenge = await createPkceChallenge(verifier);
          if (!verifier || computedChallenge !== storedChallenge) {
            return Response.json(
              { error: "invalid_grant", error_description: "PKCE S256 verification failed" },
              { status: 400 },
            );
          }

          const now = Math.floor(Date.now() / 1000);
          const accessJwt = await signRs256Jwt(key1, {
            iss: issuer,
            aud: clientId,
            sub: "user_ag_001",
            email: "kakada@angkorgate.local",
            name: "Kakada Heng",
            roles: ["ADMIN"],
            permissions: ["ekasaar:admin"],
            iat: now,
            exp: now + 3600,
          });
          const idJwt = await signRs256Jwt(key1, {
            iss: issuer,
            aud: clientId,
            sub: "user_ag_001",
            nonce: storedNonce,
            email: "kakada@angkorgate.local",
            iat: now,
            exp: now + 3600,
          });

          return Response.json({
            access_token: accessJwt,
            refresh_token: "rt_initial_123",
            id_token: idJwt,
            expires_in: 3600,
            token_type: "Bearer",
          });
        }

        if (grantType === "refresh_token") {
          if (params.get("refresh_token") !== "rt_initial_123") {
            return Response.json({ error: "invalid_grant" }, { status: 400 });
          }
          const now = Math.floor(Date.now() / 1000);
          // Sign refreshed JWT with rotated key2!
          const rotatedAccess = await signRs256Jwt(key2, {
            iss: issuer,
            aud: clientId,
            sub: "user_ag_001",
            email: "kakada@angkorgate.local",
            name: "Kakada Heng",
            roles: ["ADMIN"],
            iat: now,
            exp: now + 3600,
          });
          return Response.json({
            access_token: rotatedAccess,
            refresh_token: "rt_rotated_456",
            expires_in: 3600,
            token_type: "Bearer",
          });
        }
      }

      if (url === `${baseUrl}/oidc/me`) {
        return Response.json({
          sub: "user_ag_001",
          email: "kakada@angkorgate.local",
          name: "Kakada Heng",
          roles: ["ADMIN"],
          permissions: ["ekasaar:admin"],
        });
      }

      if (url === `${baseUrl}/oidc/revoke`) {
        const params = new URLSearchParams(String(init?.body ?? ""));
        revokedTokens.push(params.get("token") ?? "");
        return new Response(null, { status: 200 });
      }

      return new Response("Not Found", { status: 404 });
    };

    // 1. Discovery verifies /oidc/me UserInfo endpoint
    const discovery = await discoverOidcMetadata({ baseUrl, fetchImpl: mockFetch });
    expect(discovery.userinfo_endpoint).toBe(`${baseUrl}/oidc/me`);

    // 2. Initiate login with PKCE S256
    const loginInit = await initiateAngkorGateLogin({
      origin: "http://localhost:3000",
      redirectTo: "/dashboard?tab=files",
      baseUrl,
      clientId,
      fetchImpl: mockFetch,
    });
    const authUrl = new URL(loginInit.authorizationUrl);
    expect(authUrl.pathname).toBe("/oidc/auth");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    storedChallenge = authUrl.searchParams.get("code_challenge") ?? "";
    storedNonce = loginInit.transaction.nonce;

    // 3. Reject state mismatch
    await expect(
      completeAngkorGateCallback({
        code: "auth_code_xyz",
        state: "wrong_state_value",
        signedTxCookie: loginInit.signedTransaction,
        baseUrl,
        clientId,
        clientSecret,
        issuer,
        fetchImpl: mockFetch,
        skipDbSync: true,
      }),
    ).rejects.toThrow(/state/i);

    // 4. Reject nonce mismatch
    const tamperedNonceTx = signPkceTransaction({
      ...loginInit.transaction,
      nonce: "mismatched_nonce",
    });
    await expect(
      completeAngkorGateCallback({
        code: "auth_code_xyz",
        state: loginInit.transaction.state,
        signedTxCookie: tamperedNonceTx,
        baseUrl,
        clientId,
        clientSecret,
        issuer,
        fetchImpl: mockFetch,
        skipDbSync: true,
      }),
    ).rejects.toThrow(/nonce/i);

    // 5. Complete valid Confidential Web PKCE exchange
    const completed = await completeAngkorGateCallback({
      code: "auth_code_xyz",
      state: loginInit.transaction.state,
      signedTxCookie: loginInit.signedTransaction,
      baseUrl,
      clientId,
      clientSecret,
      issuer,
      fetchImpl: mockFetch,
      skipDbSync: true,
    });
    expect(completed.user.sub).toBe("user_ag_001");
    expect(completed.user.email).toBe("kakada@angkorgate.local");
    expect(completed.redirectTo).toBe("/dashboard?tab=files");

    // 6. JWKS key rotation + Refresh token exchange
    activeKeys = [key1, key2];
    const refreshed = await refreshConfidentialOidcTokens({
      refreshToken: "rt_initial_123",
      baseUrl,
      clientId,
      clientSecret,
      fetchImpl: mockFetch,
    });
    expect(refreshed?.refresh_token).toBe("rt_rotated_456");

    const rotatedUser = await verifyServerAccessToken(refreshed!.access_token, {
      baseUrl,
      jwksUrl: `${baseUrl}/oidc/jwks`,
      issuer,
      audience: clientId,
      clientId,
      clientSecret,
      fetchImpl: mockFetch,
    });
    expect(rotatedUser?.sub).toBe("user_ag_001");

    // 7. Reject expired and wrong-audience tokens
    const now = Math.floor(Date.now() / 1000);
    const expiredJwt = await signRs256Jwt(key1, {
      iss: issuer,
      aud: clientId,
      sub: "user_ag_001",
      exp: now - 120,
    });
    const wrongAudJwt = await signRs256Jwt(key1, {
      iss: issuer,
      aud: "some-other-client",
      sub: "user_ag_001",
      exp: now + 3600,
    });
    const forgedKey = await generateRsaSigningKey("ag-key-1");
    const invalidSigJwt = await signRs256Jwt(forgedKey, {
      iss: issuer,
      aud: clientId,
      sub: "attacker",
      exp: now + 3600,
    });

    expect(
      await verifyServerAccessToken(expiredJwt, {
        baseUrl,
        jwksUrl: `${baseUrl}/oidc/jwks`,
        issuer,
        audience: clientId,
        fetchImpl: mockFetch,
      }),
    ).toBeNull();

    expect(
      await verifyServerAccessToken(wrongAudJwt, {
        baseUrl,
        jwksUrl: `${baseUrl}/oidc/jwks`,
        issuer,
        audience: clientId,
        fetchImpl: mockFetch,
      }),
    ).toBeNull();

    expect(
      await verifyServerAccessToken(invalidSigJwt, {
        baseUrl,
        jwksUrl: `${baseUrl}/oidc/jwks`,
        issuer,
        audience: clientId,
        fetchImpl: mockFetch,
      }),
    ).toBeNull();

    // 8. Logout revokes tokens and builds RP-Initiated end_session_endpoint redirect
    const logoutUrl = await buildOidcLogoutRedirect({
      origin: "http://localhost:3000",
      accessToken: completed.tokens.access_token,
      refreshToken: completed.tokens.refresh_token,
      idToken: completed.tokens.id_token,
      baseUrl,
      clientId,
      clientSecret,
      fetchImpl: mockFetch,
    });
    expect(revokedTokens).toContain("rt_initial_123");
    expect(logoutUrl).toContain("/oidc/session/end");
    expect(logoutUrl).toContain(encodeURIComponent("http://localhost:3000/logout/callback"));
  });

  it("maps AngkorGate IdP roles explicitly without assuming every IdP role is an EKASAAR admin", () => {
    expect(mapIdpClaimsToApplicationRole({ roles: ["CUSTOMER"] })).toBe("USER");
    expect(mapIdpClaimsToApplicationRole({ roles: ["HR", "RECEPTIONIST", "DEVELOPER"] })).toBe(
      "USER",
    );
    expect(mapIdpClaimsToApplicationRole({ roles: ["ADMIN"] })).toBe("ADMIN");
    expect(mapIdpClaimsToApplicationRole({ roles: ["CUSTOMER"], permissions: ["ekasaar:admin"] })).toBe(
      "ADMIN",
    );
    expect(mapIdpClaimsToApplicationRole({ roles: ["SUPER_ADMIN"] })).toBe("SUPER_ADMIN");
  });
});
