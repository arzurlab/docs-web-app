import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { ValidationError } from "@ekasaar/validation";
import {
  apiErrorResponse,
  assertActorOwnsFile,
  resolveRequestActor,
} from "@/lib/auth/actor";
import { hashSharePasscode, signShareToken } from "@/lib/security/share-tokens";

const TTL_MS_BY_PRESET: Record<string, number> = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
};

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const actor = await resolveRequestActor(request, { createGuestIfNeeded: false });
    const body = (await request.json().catch(() => null)) as {
      fileId?: unknown;
      expiresIn?: unknown;
      passcode?: unknown;
    } | null;

    const fileId = typeof body?.fileId === "string" ? body.fileId.trim() : "";
    if (!fileId) {
      throw new ValidationError("fileId is required.", "INVALID_PAYLOAD", 400);
    }

    const expiresInKey =
      typeof body?.expiresIn === "string" && body.expiresIn in TTL_MS_BY_PRESET
        ? body.expiresIn
        : "24h";
    const ttlMs = TTL_MS_BY_PRESET[expiresInKey]!;
    const passcode =
      typeof body?.passcode === "string" ? body.passcode.trim() : "";

    if (passcode && passcode.length < 3) {
      throw new ValidationError(
        "Passcode must be at least 3 characters if provided.",
        "INVALID_PASSCODE",
        400,
      );
    }

    const file = await prisma.file.findUnique({ where: { id: fileId } });
    if (!file || file.isDeleted) {
      throw new ValidationError("File not found.", "NOT_FOUND", 404);
    }
    if (file.expiresAt && file.expiresAt.getTime() <= Date.now()) {
      throw new ValidationError("Temporary file retention has expired.", "FILE_EXPIRED", 410);
    }

    assertActorOwnsFile(actor, file);

    let expiresAt = Date.now() + ttlMs;
    if (file.expiresAt) {
      expiresAt = Math.min(expiresAt, file.expiresAt.getTime());
    }

    const token = signShareToken({
      fileId: file.id,
      fileName: file.originalName,
      mimeType: file.mimeType,
      expiresAt,
      ...(passcode ? { passcodeHash: hashSharePasscode(passcode) } : {}),
    });

    const sharePath = `/share/${token}`;
    const origin = request.nextUrl.origin;

    return NextResponse.json({
      ok: true,
      data: {
        token,
        sharePath,
        shareUrl: `${origin}${sharePath}`,
        expiresAt: new Date(expiresAt).toISOString(),
        hasPasscode: Boolean(passcode),
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
