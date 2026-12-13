import crypto from "node:crypto";
import { getAppConfig } from "@ekasaar/config";

export interface ShareTokenPayload {
  fileId: string;
  fileName: string;
  mimeType: string;
  expiresAt: number;
  passcodeHash?: string;
}

function getSigningSecret(secret?: string): string {
  return secret ?? getAppConfig().guest.sessionSecret;
}

export function hashSharePasscode(passcode: string, secret?: string): string {
  return crypto
    .createHmac("sha256", getSigningSecret(secret))
    .update(`share-passcode:${passcode}`)
    .digest("hex");
}

export function verifySharePasscode(
  passcode: string,
  expectedHash: string,
  secret?: string,
): boolean {
  const actual = Buffer.from(hashSharePasscode(passcode, secret), "utf8");
  const expected = Buffer.from(expectedHash, "utf8");
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function signShareToken(payload: ShareTokenPayload, secret?: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const mac = crypto
    .createHmac("sha256", getSigningSecret(secret))
    .update(`share-token:${encoded}`)
    .digest("base64url");
  return `${encoded}.${mac}`;
}

export function verifyShareToken(
  token: string | null | undefined,
  secret?: string,
): ShareTokenPayload | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, providedMac] = parts;
  if (!encoded || !providedMac) return null;

  const expectedMac = crypto
    .createHmac("sha256", getSigningSecret(secret))
    .update(`share-token:${encoded}`)
    .digest("base64url");

  const providedBuf = Buffer.from(providedMac, "utf8");
  const expectedBuf = Buffer.from(expectedMac, "utf8");
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as ShareTokenPayload;
    if (
      !parsed ||
      typeof parsed.fileId !== "string" ||
      typeof parsed.fileName !== "string" ||
      typeof parsed.mimeType !== "string" ||
      typeof parsed.expiresAt !== "number"
    ) {
      return null;
    }
    if (parsed.expiresAt <= Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
