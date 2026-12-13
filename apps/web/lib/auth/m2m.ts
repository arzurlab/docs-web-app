import { AngkorGateClient } from "@angkorgate/sdk";
import { getAppConfig } from "@ekasaar/config";

let cachedM2mToken: { token: string; expiresAtMs: number } | null = null;

/**
 * Mints or returns a cached M2M Client Credentials token using dedicated worker-only
 * credentials (`ANGKORGATE_WORKER_CLIENT_ID` / `ANGKORGATE_WORKER_CLIENT_SECRET`).
 * Never reuses browser client credentials.
 */
export async function getWorkerM2mAccessToken(scope = "openid roles"): Promise<string> {
  const cfg = getAppConfig();
  const workerClientId = cfg.angkorGate.workerClientId;
  const workerClientSecret = cfg.angkorGate.workerClientSecret;

  if (!workerClientId || !workerClientSecret) {
    throw new Error(
      "M2M worker credentials (ANGKORGATE_WORKER_CLIENT_ID / ANGKORGATE_WORKER_CLIENT_SECRET) are not configured.",
    );
  }

  const now = Date.now();
  if (cachedM2mToken && cachedM2mToken.expiresAtMs - 15_000 > now) {
    return cachedM2mToken.token;
  }

  const client = new AngkorGateClient({
    baseUrl: cfg.angkorGate.baseUrl,
    clientId: workerClientId,
    clientSecret: workerClientSecret,
    useJwks: true,
  });

  const tokenSet = await client.getClientCredentialsToken({
    clientId: workerClientId,
    clientSecret: workerClientSecret,
    scope,
  });

  const ttlMs = (tokenSet.expires_in ?? 300) * 1000;
  cachedM2mToken = {
    token: tokenSet.access_token,
    expiresAtMs: now + ttlMs,
  };
  return tokenSet.access_token;
}
