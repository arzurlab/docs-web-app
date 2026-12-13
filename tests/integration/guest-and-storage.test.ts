import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@ekasaar/database";
import { runExpiredResourcesCleanup } from "@ekasaar/processing";
import { LocalStorageProvider, buildStorageKey, computeSha256 } from "@ekasaar/storage";
import { assertActorOwnsFile } from "@/lib/auth/actor";
import { AuthorizationError } from "@/lib/authorization/rbac";
import {
  hashGuestToken,
  signGuestCookieValue,
  transferGuestSessionToAccount,
  verifyGuestCookieValue,
} from "@/lib/guest/session";

describe("Guest Sessions, Isolation, Cleanup & Guest-to-Account Transfer", () => {
  let tempStorageDir = "";
  const createdUserIds: string[] = [];
  const createdGuestIds: string[] = [];

  beforeAll(async () => {
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), "ekasaar-storage-test-"));
  });

  afterAll(async () => {
    for (const gid of createdGuestIds) {
      await prisma.guestSession.delete({ where: { id: gid } }).catch(() => undefined);
    }
    for (const uid of createdUserIds) {
      await prisma.userProfile.delete({ where: { id: uid } }).catch(() => undefined);
    }
    if (tempStorageDir) {
      await fs.rm(tempStorageDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("verifies signed guest cookies and rejects forged client session IDs", () => {
    const rawToken = crypto.randomBytes(32).toString("base64url");
    const signed = signGuestCookieValue(rawToken);
    expect(verifyGuestCookieValue(signed)).toBe(rawToken);
    expect(verifyGuestCookieValue(`${rawToken}.forgedsignature`)).toBeNull();
    expect(verifyGuestCookieValue("unverified-plain-session-id")).toBeNull();
  });

  it("enforces strict cross-guest and cross-user isolation, cleans up expired guest files, and transfers eligible files on explicit choice", async () => {
    const storage = new LocalStorageProvider({ rootDir: tempStorageDir });

    const guestA = await prisma.guestSession.create({
      data: {
        sessionTokenHash: hashGuestToken(crypto.randomBytes(32).toString("hex")),
        isActive: true,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    const guestB = await prisma.guestSession.create({
      data: {
        sessionTokenHash: hashGuestToken(crypto.randomBytes(32).toString("hex")),
        isActive: true,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    createdGuestIds.push(guestA.id, guestB.id);

    const payload = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF", "utf-8");
    const keyA = buildStorageKey({ scope: "guest", ownerId: guestA.id, fileName: "guestA.pdf" });
    await storage.upload(keyA, payload, "application/pdf");

    const fileA = await prisma.file.create({
      data: {
        originalName: "guestA.pdf",
        safeName: "guestA.pdf",
        storageProvider: "LOCAL",
        storageKey: keyA,
        mimeType: "application/pdf",
        extension: "pdf",
        sizeBytes: BigInt(payload.byteLength),
        checksumSha256: computeSha256(payload),
        guestSessionId: guestA.id,
        isTemporary: true,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });

    // Guest A owns fileA; Guest B is strictly forbidden (403)
    expect(() =>
      assertActorOwnsFile(
        {
          type: "guest",
          profile: null,
          guestSession: guestA,
          newGuestCookie: null,
          guestCookieMaxAge: 3600,
        },
        fileA,
      ),
    ).not.toThrow();

    expect(() =>
      assertActorOwnsFile(
        {
          type: "guest",
          profile: null,
          guestSession: guestB,
          newGuestCookie: null,
          guestCookieMaxAge: 3600,
        },
        fileA,
      ),
    ).toThrow(AuthorizationError);

    // Explicit transfer to User 1
    const user1 = await prisma.userProfile.create({
      data: {
        angkorGateSubject: `test_sub_${crypto.randomUUID()}`,
        email: "user1@example.com",
        displayName: "User One",
      },
    });
    const user2 = await prisma.userProfile.create({
      data: {
        angkorGateSubject: `test_sub_${crypto.randomUUID()}`,
        email: "user2@example.com",
        displayName: "User Two",
      },
    });
    createdUserIds.push(user1.id, user2.id);

    const transferred = await transferGuestSessionToAccount({
      guestSessionId: guestA.id,
      userProfileId: user1.id,
      transferAll: true,
    });
    expect(transferred.transferredFilesCount).toBe(1);

    // Cross-account re-transfer to User 2 is blocked!
    await expect(
      transferGuestSessionToAccount({
        guestSessionId: guestA.id,
        userProfileId: user2.id,
        transferAll: true,
      }),
    ).rejects.toThrow(/already transferred/i);

    // Duplicate transfer by User 1 transfers 0 additional files
    const dup = await transferGuestSessionToAccount({
      guestSessionId: guestA.id,
      userProfileId: user1.id,
      transferAll: true,
    });
    expect(dup.transferredFilesCount).toBe(0);

    // Expired file cleanup test
    const expiredKey = buildStorageKey({
      scope: "guest",
      ownerId: guestB.id,
      fileName: "expired.pdf",
    });
    await storage.upload(expiredKey, payload, "application/pdf");
    const expiredFile = await prisma.file.create({
      data: {
        originalName: "expired.pdf",
        safeName: "expired.pdf",
        storageProvider: "LOCAL",
        storageKey: expiredKey,
        mimeType: "application/pdf",
        extension: "pdf",
        sizeBytes: BigInt(payload.byteLength),
        checksumSha256: computeSha256(payload),
        guestSessionId: guestB.id,
        isTemporary: true,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const report = await runExpiredResourcesCleanup();
    expect(report.deletedFilesCount).toBeGreaterThanOrEqual(1);

    const afterCleanup = await prisma.file.findUnique({ where: { id: expiredFile.id } });
    expect(afterCleanup?.isDeleted).toBe(true);
  });
});
