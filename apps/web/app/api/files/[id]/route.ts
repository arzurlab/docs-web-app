import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { buildStorageKey, getStorageProvider } from "@ekasaar/storage";
import { UpdateFileSchema, ValidationError, sanitizeFilename } from "@ekasaar/validation";
import {
  apiErrorResponse,
  assertActorOwnsFile,
  resolveRequestActor,
} from "@/lib/auth/actor";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { id } = await context.params;
    const actor = await resolveRequestActor(request, { createGuestIfNeeded: false });
    const file = await prisma.file.findUnique({ where: { id } });
    if (!file || file.isDeleted) {
      return NextResponse.json(
        { ok: false, error: { code: "NOT_FOUND", message: "File not found." } },
        { status: 404 },
      );
    }
    assertActorOwnsFile(actor, file);

    return NextResponse.json({
      ok: true,
      data: {
        id: file.id,
        name: file.originalName,
        safeName: file.safeName,
        mimeType: file.mimeType,
        extension: file.extension,
        sizeBytes: Number(file.sizeBytes),
        kind: file.kind,
        pageCount: file.pageCount,
        width: file.width,
        height: file.height,
        folderId: file.folderId,
        metadata: file.metadataJson,
        isTemporary: file.isTemporary,
        expiresAt: file.expiresAt?.toISOString() ?? null,
        createdAt: file.createdAt.toISOString(),
        downloadUrl: `/api/files/${file.id}/download`,
        previewUrl: `/api/files/${file.id}/download?inline=1`,
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { id } = await context.params;
    const actor = await resolveRequestActor(request, { createGuestIfNeeded: false });
    const file = await prisma.file.findUnique({ where: { id } });
    if (!file || file.isDeleted) {
      throw new ValidationError("File not found.", "NOT_FOUND", 404);
    }
    assertActorOwnsFile(actor, file);

    const raw = await request.json();
    const parsed = UpdateFileSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError("Invalid file update payload.", "INVALID_PAYLOAD", 400);
    }

    if (typeof parsed.data.folderId === "string" && parsed.data.folderId.length > 0) {
      if (actor?.type !== "user") {
        throw new ValidationError("Folders are only available to signed-in users.", "FORBIDDEN", 403);
      }
      const targetFolder = await prisma.folder.findFirst({
        where: { id: parsed.data.folderId, ownerUserId: actor.profile.id },
        select: { id: true },
      });
      if (!targetFolder) {
        throw new ValidationError("Target folder not found.", "FOLDER_NOT_FOUND", 404);
      }
    }

    // Copy file operation
    if (parsed.data.copy && actor?.type === "user") {
      const usedAgg = await prisma.file.aggregate({
        where: { ownerUserId: actor.profile.id, isDeleted: false },
        _sum: { sizeBytes: true },
      });
      const usedBytes = Number(usedAgg._sum.sizeBytes ?? 0n);
      if (usedBytes + Number(file.sizeBytes) > Number(actor.profile.storageQuotaBytes)) {
        throw new ValidationError(
          "Copying this file would exceed your storage quota.",
          "STORAGE_QUOTA_EXCEEDED",
          413,
        );
      }

      const storage = getStorageProvider();
      const copyName = sanitizeFilename(
        parsed.data.name ?? `copy-${file.originalName}`,
        file.extension,
      );
      const copyKey = buildStorageKey({
        scope: "user",
        ownerId: actor.profile.id,
        fileName: copyName,
      });
      await storage.copy(file.storageKey, copyKey);
      const copied = await prisma.file.create({
        data: {
          originalName: copyName,
          safeName: copyName,
          storageProvider: file.storageProvider,
          storageKey: copyKey,
          mimeType: file.mimeType,
          extension: file.extension,
          sizeBytes: file.sizeBytes,
          checksumSha256: file.checksumSha256,
          kind: "WORKSPACE",
          pageCount: file.pageCount,
          width: file.width,
          height: file.height,
          ownerUserId: actor.profile.id,
          folderId: parsed.data.folderId !== undefined ? parsed.data.folderId : file.folderId,
          isTemporary: false,
        },
      });
      return NextResponse.json({
        ok: true,
        data: { id: copied.id, name: copied.originalName, folderId: copied.folderId },
      });
    }

    const nextName = parsed.data.name
      ? sanitizeFilename(parsed.data.name, file.extension)
      : file.originalName;

    const updated = await prisma.file.update({
      where: { id: file.id },
      data: {
        originalName: nextName,
        safeName: nextName,
        ...(parsed.data.folderId !== undefined ? { folderId: parsed.data.folderId } : {}),
      },
    });

    return NextResponse.json({
      ok: true,
      data: {
        id: updated.id,
        name: updated.originalName,
        folderId: updated.folderId,
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { id } = await context.params;
    const actor = await resolveRequestActor(request, { createGuestIfNeeded: false });
    const file = await prisma.file.findUnique({ where: { id } });
    if (!file || file.isDeleted) {
      throw new ValidationError("File not found.", "NOT_FOUND", 404);
    }
    assertActorOwnsFile(actor, file);

    const storage = getStorageProvider();
    await storage.delete(file.storageKey).catch(() => undefined);

    await prisma.file.update({
      where: { id: file.id },
      data: {
        isDeleted: true,
        deletedAt: new Date(),
      },
    });

    return NextResponse.json({ ok: true, data: { deletedId: file.id } });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
