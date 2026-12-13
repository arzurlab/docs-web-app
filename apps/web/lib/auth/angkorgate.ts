import crypto from "node:crypto";
import {
  AngkorGateClient,
  type OidcDiscoveryDocument,
  type OidcTokenSet,
  type OidcTransaction,
  buildAuthorizationUrl,
  buildEndSessionUrl,
  exchangeAuthorizationCode,
  refreshAccessToken,
} from "@angkorgate/sdk";
import { type AngkorGateUser, validateIdTokenClaims, sanitizeRedirectTo } from "@angkorgate/nextjs";
import {
  AngkorGateUpstreamError,
  resolveOidcCookieNames,
  verifyAngkorGateToken,
} from "@angkorgate/nextjs/server";
import { getAppConfig } from "@ekasaar/config";
import { type ApplicationRole, type UserProfile, prisma } from "@ekasaar/database";

export const PKCE_TX_COOKIE = "ekasaar_ag_pkce_tx";
const DISCOVERY_CACHE_TTL_MS = 5 * 60 * 1000;

let cachedDiscovery: { doc: OidcDiscoveryDocument; fetchedAt: number; baseUrl: string } | null =
  null;

export function getAngkorGateServerClient(fetchImpl?: typeof fetch): AngkorGateClient {
  const cfg = getAppConfig();
  return new AngkorGateClient({
    baseUrl: cfg.angkorGate.baseUrl,
    clientId: cfg.angkorGate.clientId,
    clientSecret: cfg.angkorGate.clientSecret,
    issuer: cfg.angkorGate.issuer,
    audience: cfg.angkorGate.clientId,
    useJwks: true,
    fetchImpl,
  });
}

export async function discoverOidcMetadata(options?: {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  forceRefresh?: boolean;
}): Promise<OidcDiscoveryDocument> {
  const cfg = getAppConfig();
  const baseUrl = (options?.baseUrl ?? cfg.angkorGate.baseUrl).replace(/\/+$/, "");
  const now = Date.now();
  if (
    !options?.forceRefresh &&
    cachedDiscovery &&
    cachedDiscovery.baseUrl === baseUrl &&
    now - cachedDiscovery.fetchedAt < DISCOVERY_CACHE_TTL_MS
  ) {
    return cachedDiscovery.doc;
  }

  const client = new AngkorGateClient({
    baseUrl,
    clientId: cfg.angkorGate.clientId,
    clientSecret: cfg.angkorGate.clientSecret,
    useJwks: true,
    fetchImpl: options?.fetchImpl,
  });

  const doc = await client.getDiscovery();
  cachedDiscovery = { doc, fetchedAt: now, baseUrl };
  return doc;
}

export function clearDiscoveryCache(): void {
  cachedDiscovery = null;
}

export function signPkceTransaction(tx: OidcTransaction, secret?: string): string {
  const signingSecret = secret ?? getAppConfig().guest.sessionSecret;
  const payload = Buffer.from(JSON.stringify(tx), "utf-8").toString("base64url");
  const mac = crypto.createHmac("sha256", signingSecret).update(payload).digest("base64url");
  return `${payload}.${mac}`;
}

export function verifyPkceTransactionCookie(
  cookieVal: string | undefined | null,
  secret?: string,
): OidcTransaction | null {
  if (!cookieVal) return null;
  const parts = cookieVal.split(".");
  if (parts.length !== 2) return null;
  const [payload, mac] = parts;
  if (!payload || !mac) return null;

  const signingSecret = secret ?? getAppConfig().guest.sessionSecret;
  const expectedMac = crypto
    .createHmac("sha256", signingSecret)
    .update(payload)
    .digest("base64url");
  const a = Buffer.from(mac, "utf-8");
  const b = Buffer.from(expectedMac, "utf-8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf-8"),
    ) as OidcTransaction;
    if (!parsed.state || !parsed.nonce || !parsed.codeVerifier || !parsed.redirectUri) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function resolveRequestOrigin(request: Request): string {
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwardedHost) {
    const proto = forwardedProto || "https";
    return `${proto}://${forwardedHost}`;
  }
  const url = new URL(request.url);
  return url.origin;
}

export function isSecureOrigin(originOrUrl: string): boolean {
  return originOrUrl.startsWith("https://") || process.env.NODE_ENV === "production";
}

export async function initiateAngkorGateLogin(params: {
  origin: string;
  redirectTo?: string | null;
  prompt?: "login" | "consent" | "select_account" | "none";
  baseUrl?: string;
  clientId?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ authorizationUrl: string; signedTransaction: string; transaction: OidcTransaction }> {
  const cfg = getAppConfig();
  const baseUrl = (params.baseUrl ?? cfg.angkorGate.baseUrl).replace(/\/+$/, "");
  const clientId = params.clientId ?? cfg.angkorGate.clientId;
  const redirectUri = `${params.origin.replace(/\/+$/, "")}${cfg.angkorGate.callbackPath}`;
  const safeRedirectTo = sanitizeRedirectTo(params.redirectTo ?? "/dashboard", "/dashboard");

  // Discover OIDC metadata from {ANGKORGATE_URL}/oidc/.well-known/openid-configuration
  const discovery = await discoverOidcMetadata({ baseUrl, fetchImpl: params.fetchImpl });

  const { url, transaction } = await buildAuthorizationUrl({
    baseUrl: cfg.angkorGate.publicUrl || baseUrl,
    clientId,
    redirectUri,
    scope: cfg.angkorGate.scopes,
    redirectTo: safeRedirectTo,
    prompt: params.prompt,
  });

  // Respect discovery authorization_endpoint path while preserving browser-reachable public host
  let authorizationUrl = url;
  if (discovery.authorization_endpoint) {
    const built = new URL(url);
    const discoveredAuth = new URL(discovery.authorization_endpoint);
    const publicBase = new URL(cfg.angkorGate.publicUrl || baseUrl);
    discoveredAuth.protocol = publicBase.protocol;
    discoveredAuth.host = publicBase.host;
    discoveredAuth.search = built.search;
    authorizationUrl = discoveredAuth.toString();
  }

  return {
    authorizationUrl,
    signedTransaction: signPkceTransaction(transaction),
    transaction,
  };
}

export function mapIdpClaimsToApplicationRole(user: {
  roles?: string[];
  permissions?: string[];
}): ApplicationRole {
  const cfg = getAppConfig();
  const upperRoles = new Set((user.roles ?? []).map((r) => r.toUpperCase()));
  const perms = new Set(user.permissions ?? []);

  if (cfg.angkorGate.superAdminRoles.some((r) => upperRoles.has(r.toUpperCase()))) {
    return "SUPER_ADMIN";
  }
  if (
    cfg.angkorGate.adminRoles.some((r) => upperRoles.has(r.toUpperCase())) ||
    cfg.angkorGate.adminPermissions.some((p) => perms.has(p))
  ) {
    return "ADMIN";
  }
  return "USER";
}

export async function synchronizeUserProfile(agUser: AngkorGateUser): Promise<UserProfile> {
  if (!agUser.sub) {
    throw new Error("Verified AngkorGate identity is missing required 'sub' claim.");
  }

  const mappedRole = mapIdpClaimsToApplicationRole(agUser);
  const avatarClaim =
    typeof agUser.claims?.picture === "string"
      ? agUser.claims.picture
      : typeof agUser.claims?.avatarUrl === "string"
        ? agUser.claims.avatarUrl
        : null;
  const displayName =
    agUser.name ||
    agUser.preferredUsername ||
    (agUser.email ? agUser.email.split("@")[0] : null) ||
    "Ekasaar User";

  const existing = await prisma.userProfile.findUnique({
    where: { angkorGateSubject: agUser.sub },
  });

  // Preserve elevated application role granted explicitly inside EKASAAR if IdP maps to USER,
  // unless IdP explicitly grants SUPER_ADMIN or ADMIN.
  const effectiveRole: ApplicationRole =
    mappedRole !== "USER"
      ? mappedRole
      : existing?.applicationRole && existing.applicationRole !== "USER"
        ? existing.applicationRole
        : "USER";

  const profile = await prisma.userProfile.upsert({
    where: { angkorGateSubject: agUser.sub },
    update: {
      email: agUser.email ?? existing?.email ?? null,
      displayName,
      avatarUrl: avatarClaim ?? existing?.avatarUrl ?? null,
      applicationRole: effectiveRole,
      idpRoles: agUser.roles ?? [],
      idpPermissions: agUser.permissions ?? [],
      lastLoginAt: new Date(),
    },
    create: {
      angkorGateSubject: agUser.sub,
      email: agUser.email ?? null,
      displayName,
      avatarUrl: avatarClaim,
      applicationRole: mappedRole,
      idpRoles: agUser.roles ?? [],
      idpPermissions: agUser.permissions ?? [],
      lastLoginAt: new Date(),
      preference: {
        create: {
          theme: "system",
          defaultOutputFormat: "pdf",
          autoSaveToWorkspace: true,
          ocrLanguages: getAppConfig().ocr.languages.join(","),
        },
      },
    },
  });

  return profile;
}

export async function fetchUserInfoFromDiscovery(params: {
  accessToken: string;
  discovery: OidcDiscoveryDocument;
  fetchImpl?: typeof fetch;
}): Promise<Record<string, unknown> | null> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  // AngkorGate documents /oidc/me as its userinfo_endpoint in discovery
  const endpoint = params.discovery.userinfo_endpoint;
  if (!endpoint) return null;
  const res = await fetchFn(endpoint, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      Accept: "application/json",
    },
    cache: "no-store",
  });
  if (!res.ok) return null;
  return (await res.json()) as Record<string, unknown>;
}

export async function completeAngkorGateCallback(params: {
  code: string;
  state: string;
  signedTxCookie: string | undefined | null;
  baseUrl?: string;
  clientId?: string;
  clientSecret?: string;
  issuer?: string;
  fetchImpl?: typeof fetch;
  skipDbSync?: boolean;
}): Promise<{
  tokens: OidcTokenSet;
  user: AngkorGateUser;
  profile: UserProfile | null;
  redirectTo: string;
}> {
  const cfg = getAppConfig();
  const tx = verifyPkceTransactionCookie(params.signedTxCookie);
  if (!tx) {
    throw new Error("Missing or tampered OIDC PKCE transaction cookie.");
  }

  const stateA = Buffer.from(params.state, "utf-8");
  const stateB = Buffer.from(tx.state, "utf-8");
  if (stateA.length !== stateB.length || !crypto.timingSafeEqual(stateA, stateB)) {
    throw new Error("OIDC state parameter mismatch.");
  }

  const baseUrl = (params.baseUrl ?? cfg.angkorGate.baseUrl).replace(/\/+$/, "");
  const clientId = params.clientId ?? cfg.angkorGate.clientId;
  const clientSecret =
    params.clientSecret !== undefined ? params.clientSecret : cfg.angkorGate.clientSecret;
  const discovery = await discoverOidcMetadata({ baseUrl, fetchImpl: params.fetchImpl });
  const expectedIssuer = (params.issuer ?? discovery.issuer ?? cfg.angkorGate.issuer).replace(
    /\/+$/,
    "",
  );

  // Confidential Web server-side authorization_code exchange with PKCE code_verifier
  const tokens = await exchangeAuthorizationCode({
    baseUrl,
    clientId,
    clientSecret: clientSecret || undefined,
    code: params.code,
    redirectUri: tx.redirectUri,
    codeVerifier: tx.codeVerifier,
    fetchImpl: params.fetchImpl,
  });

  if (!tokens.access_token) {
    throw new Error("OIDC token endpoint did not return an access_token.");
  }

  // Cryptographically verify ID token signature via JWKS + validate nonce, iss, aud, exp
  if (tokens.id_token) {
    validateIdTokenClaims(tokens.id_token, {
      clientId,
      nonce: tx.nonce,
      issuer: expectedIssuer,
      clockSkewSeconds: 30,
    });
    const verifiedIdUser = await verifyAngkorGateToken(tokens.id_token, {
      baseUrl,
      jwksUrl: discovery.jwks_uri,
      issuer: expectedIssuer,
      audience: clientId,
      strategy: "jwks",
      fetchImpl: params.fetchImpl,
      throwOnUpstreamError: true,
    });
    if (!verifiedIdUser) {
      throw new Error("OIDC id_token failed RS256 JWKS cryptographic verification.");
    }
  }

  // Verify access_token (RS256 JWKS or introspection/UserInfo for opaque tokens)
  const verifiedUser = await verifyServerAccessToken(tokens.access_token, {
    baseUrl,
    jwksUrl: discovery.jwks_uri,
    issuer: expectedIssuer,
    clientId,
    clientSecret,
    fetchImpl: params.fetchImpl,
  });

  if (!verifiedUser) {
    throw new Error("OIDC access_token failed cryptographic verification.");
  }

  // Enrich profile claims from discovered UserInfo endpoint (/oidc/me)
  const userInfoClaims = await fetchUserInfoFromDiscovery({
    accessToken: tokens.access_token,
    discovery,
    fetchImpl: params.fetchImpl,
  });
  if (userInfoClaims && typeof userInfoClaims.sub === "string") {
    if (userInfoClaims.sub !== verifiedUser.sub) {
      throw new Error("OIDC UserInfo subject mismatch.");
    }
    if (typeof userInfoClaims.email === "string" && !verifiedUser.email) {
      verifiedUser.email = userInfoClaims.email;
    }
    if (typeof userInfoClaims.name === "string" && !verifiedUser.name) {
      verifiedUser.name = userInfoClaims.name;
    }
    if (Array.isArray(userInfoClaims.roles) && verifiedUser.roles.length === 0) {
      verifiedUser.roles = userInfoClaims.roles.filter((r): r is string => typeof r === "string");
    }
    if (Array.isArray(userInfoClaims.permissions) && verifiedUser.permissions.length === 0) {
      verifiedUser.permissions = userInfoClaims.permissions.filter(
        (p): p is string => typeof p === "string",
      );
    }
    verifiedUser.claims = { ...verifiedUser.claims, ...userInfoClaims };
  }

  const profile = params.skipDbSync ? null : await synchronizeUserProfile(verifiedUser);

  return {
    tokens,
    user: verifiedUser,
    profile,
    redirectTo: sanitizeRedirectTo(tx.redirectTo, "/dashboard"),
  };
}

export async function verifyServerAccessToken(
  token: string,
  overrides?: {
    baseUrl?: string;
    jwksUrl?: string;
    issuer?: string;
    audience?: string | string[];
    clientId?: string;
    clientSecret?: string;
    fetchImpl?: typeof fetch;
  },
): Promise<AngkorGateUser | null> {
  if (!token) return null;
  const cfg = getAppConfig();
  const baseUrl = (overrides?.baseUrl ?? cfg.angkorGate.baseUrl).replace(/\/+$/, "");
  const clientId = overrides?.clientId ?? cfg.angkorGate.clientId;
  const clientSecret =
    overrides?.clientSecret !== undefined ? overrides.clientSecret : cfg.angkorGate.clientSecret;

  let jwksUrl = overrides?.jwksUrl;
  let issuer = overrides?.issuer ?? cfg.angkorGate.issuer;

  if (!jwksUrl) {
    try {
      const discovery = await discoverOidcMetadata({ baseUrl, fetchImpl: overrides?.fetchImpl });
      jwksUrl = discovery.jwks_uri;
      issuer = overrides?.issuer ?? discovery.issuer ?? issuer;
    } catch {
      jwksUrl = `${baseUrl}/oidc/jwks`;
    }
  }

  return verifyAngkorGateToken(token, {
    baseUrl,
    jwksUrl,
    issuer,
    audience: overrides?.audience ?? clientId,
    clientId,
    clientSecret,
    strategy: "auto",
    fetchUserInfoOnJwt: true,
    clockSkewSeconds: 30,
    throwOnUpstreamError: true,
    fetchImpl: overrides?.fetchImpl,
  });
}

export async function refreshConfidentialOidcTokens(params: {
  refreshToken: string;
  baseUrl?: string;
  clientId?: string;
  clientSecret?: string;
  fetchImpl?: typeof fetch;
}): Promise<OidcTokenSet | null> {
  const cfg = getAppConfig();
  const baseUrl = (params.baseUrl ?? cfg.angkorGate.baseUrl).replace(/\/+$/, "");
  const clientId = params.clientId ?? cfg.angkorGate.clientId;
  const clientSecret =
    params.clientSecret !== undefined ? params.clientSecret : cfg.angkorGate.clientSecret;

  try {
    const refreshed = await refreshAccessToken({
      baseUrl,
      clientId,
      clientSecret: clientSecret || undefined,
      refreshToken: params.refreshToken,
      fetchImpl: params.fetchImpl,
    });
    return refreshed.access_token ? refreshed : null;
  } catch (err) {
    if (err instanceof AngkorGateUpstreamError) throw err;
    return null;
  }
}

export function applyHttpOnlyOidcCookies(
  cookieSetter: {
    set: (
      name: string,
      value: string,
      options: {
        httpOnly: boolean;
        secure: boolean;
        sameSite: "lax";
        path: string;
        maxAge: number;
      },
    ) => unknown;
  },
  tokens: OidcTokenSet,
  secure: boolean,
): void {
  const names = resolveOidcCookieNames();
  const maxAge = typeof tokens.expires_in === "number" && tokens.expires_in > 0 ? tokens.expires_in : 3600;
  const refreshMaxAge = 30 * 24 * 60 * 60;

  cookieSetter.set(names.accessCookie, tokens.access_token, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge,
  });

  if (tokens.refresh_token) {
    cookieSetter.set(names.refreshCookie, tokens.refresh_token, {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge: refreshMaxAge,
    });
  }

  if (tokens.id_token) {
    cookieSetter.set(names.idCookie, tokens.id_token, {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge,
    });
  }
}

export function clearHttpOnlyOidcCookies(cookieDeleter: {
  delete: (name: string) => unknown;
}): void {
  const names = resolveOidcCookieNames();
  cookieDeleter.delete(names.accessCookie);
  cookieDeleter.delete(names.refreshCookie);
  cookieDeleter.delete(names.idCookie);
  cookieDeleter.delete(names.updatedAtCookie);
  cookieDeleter.delete(PKCE_TX_COOKIE);
}

export async function buildOidcLogoutRedirect(params: {
  origin: string;
  accessToken?: string | null;
  refreshToken?: string | null;
  idToken?: string | null;
  baseUrl?: string;
  clientId?: string;
  clientSecret?: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const cfg = getAppConfig();
  const baseUrl = (params.baseUrl ?? cfg.angkorGate.baseUrl).replace(/\/+$/, "");
  const clientId = params.clientId ?? cfg.angkorGate.clientId;
  const clientSecret =
    params.clientSecret !== undefined ? params.clientSecret : cfg.angkorGate.clientSecret;
  const postLogoutRedirectUri = `${params.origin.replace(/\/+$/, "")}${cfg.angkorGate.logoutCallbackPath}`;

  const client = new AngkorGateClient({
    baseUrl,
    clientId,
    clientSecret,
    fetchImpl: params.fetchImpl,
  });

  // Revoke refresh and access tokens when supported
  for (const token of [params.refreshToken, params.accessToken]) {
    if (!token) continue;
    try {
      await client.revokeToken(token, { clientId, clientSecret });
    } catch {
      // Best-effort revocation if provider is unreachable
    }
  }

  try {
    const discovery = await discoverOidcMetadata({ baseUrl, fetchImpl: params.fetchImpl });
    if (discovery.end_session_endpoint) {
      const endUrl = new URL(discovery.end_session_endpoint);
      const publicBase = new URL(cfg.angkorGate.publicUrl || baseUrl);
      endUrl.protocol = publicBase.protocol;
      endUrl.host = publicBase.host;
      endUrl.searchParams.set("post_logout_redirect_uri", postLogoutRedirectUri);
      endUrl.searchParams.set("client_id", clientId);
      if (params.idToken) {
        endUrl.searchParams.set("id_token_hint", params.idToken);
      }
      return endUrl.toString();
    }
  } catch {
    // Fallback to SDK helper below
  }

  return buildEndSessionUrl({
    baseUrl: cfg.angkorGate.publicUrl || baseUrl,
    clientId,
    idTokenHint: params.idToken,
    postLogoutRedirectUri,
  });
}
