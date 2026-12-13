import { NextResponse, type NextRequest } from "next/server";
import { PDFDocument } from "pdf-lib";
import { inspectImageDimensions } from "@ekasaar/processing";
import { prisma } from "@ekasaar/database";
import { buildStorageKey, computeSha256, getStorageProvider } from "@ekasaar/storage";
import { ValidationError, validateUploadedFile } from "@ekasaar/validation";
import {
  apiErrorResponse,
  attachGuestCookieIfNeeded,
  resolveRequestActor,
} from "@/lib/auth/actor";
import { currentUtcDateKey, getActiveGuestPolicy, getTodayGuestUsage } from "@/lib/guest/session";
import { recordUserActivity } from "@/lib/security/audit";
import { checkSlidingRateLimit } from "@/lib/security/rate-limit";

function serializeFile(f: {
  id: string;
  originalName: string;
  safeName: string;
  mimeType: string;
  extension: string;
  sizeBytes: bigint;
  kind: string;
  pageCount: number | null;
  width: number | null;
  height: number | null;
  folderId: string | null;
  isTemporary: boolean;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: f.id,
    name: f.originalName,
    safeName: f.safeName,
    mimeType: f.mimeType,
    extension: f.extension,
    sizeBytes: Number(f.sizeBytes),
    kind: f.kind,
    pageCount: f.pageCount,
    width: f.width,
    height: f.height,
    folderId: f.folderId,
    isTemporary: f.isTemporary,
    expiresAt: f.expiresAt?.toISOString() ?? null,
    createdAt: f.createdAt.toISOString(),
    updatedAt: f.updatedAt.toISOString(),
    downloadUrl: `/api/files/${f.id}/download`,
    previewUrl: `/api/files/${f.id}/download?inline=1`,
  };
}

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const actor = await resolveRequestActor(request, { createGuestIfNeeded: false });
    if (!actor) {
      return NextResponse.json({ ok: true, data: { files: [], totalBytes: 0 } });
    }

    const search = request.nextUrl.searchParams.get("search")?.trim() ?? "";
    const folderIdParam = request.nextUrl.searchParams.get("folderId");
    const kindParam = request.nextUrl.searchParams.get("kind");
    const favoritesOnly = request.nextUrl.searchParams.get("favorites") === "1";
    const sort = request.nextUrl.searchParams.get("sort") ?? "recent";

    const whereClause: Record<string, unknown> = {
      isDeleted: false,
      ...(actor.type === "user"
        ? { ownerUserId: actor.profile.id }
        : { guestSessionId: actor.guestSession.id }),
    };

    if (search) {
      whereClause.originalName = { contains: search, mode: "insensitive" };
    }
    if (folderIdParam === "root") {
      whereClause.folderId = null;
    } else if (folderIdParam) {
      whereClause.folderId = folderIdParam;
    }
    if (kindParam) {
      whereClause.kind = kindParam;
    }
    if (favoritesOnly && actor.type === "user") {
      whereClause.favorites = { some: { userProfileId: actor.profile.id } };
    }

    const orderBy =
      sort === "name"
        ? { originalName: "asc" as const }
        : sort === "size"
          ? { sizeBytes: "desc" as const }
          : { createdAt: "desc" as const };

    const files = await prisma.file.findMany({
      where: whereClause,
      orderBy,
      take: 150,
    });

    const agg = await prisma.file.aggregate({
      where: {
        isDeleted: false,
        ...(actor.type === "user"
          ? { ownerUserId: actor.profile.id }
          : { guestSessionId: actor.guestSession.id }),
      },
      _sum: { sizeBytes: true },
    });

    return NextResponse.json({
      ok: true,
      data: {
        files: files.map(serializeFile),
        totalBytes: Number(agg._sum.sizeBytes ?? 0n),
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    const rl = checkSlidingRateLimit({ key: `upload:${ip}`, limit: 40, windowMs: 60_000 });
    if (!rl.allowed) {
      return NextResponse.json(
        { ok: false, error: { code: "RATE_LIMITED", message: "Too many uploads. Please wait a moment." } },
        { status: 429 },
      );
    }

    const actor = await resolveRequestActor(request, { createGuestIfNeeded: true });
    if (!actor) {
      throw new ValidationError("Unable to establish session.", "SESSION_FAILED", 400);
    }

    const guestPolicy = await getActiveGuestPolicy();
    if (actor.type === "guest" && !guestPolicy.enabled) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "GUEST_DISABLED",
            message: "Guest uploads are disabled. Please sign in with AngkorGate.",
          },
        },
        { status: 403 },
      );
    }

    const formData = await request.formData();
    const rawFiles = formData.getAll("files").concat(formData.getAll("file"));
    const uploadBlobs = rawFiles.filter((item): item is File => item instanceof File);

    if (uploadBlobs.length === 0) {
      throw new ValidationError("No file provided in multipart form data.", "MISSING_FILE", 400);
    }

    const maxFilesCount = actor.type === "guest" ? guestPolicy.maxFilesPerJob : 30;
    if (uploadBlobs.length > maxFilesCount) {
      throw new ValidationError(
        `Maximum ${maxFilesCount} files can be uploaded at once.`,
        "TOO_MANY_FILES",
        400,
      );
    }

    const rawFolderId = formData.get("folderId");
    const folderId =
      typeof rawFolderId === "string" && rawFolderId.trim().length > 0
        ? rawFolderId.trim()
        : null;
    if (folderId) {
      if (actor.type !== "user") {
        throw new ValidationError("Guest uploads cannot target a workspace folder.", "FORBIDDEN", 403);
      }
      const targetFolder = await prisma.folder.findFirst({
        where: { id: folderId, ownerUserId: actor.profile.id },
        select: { id: true },
      });
      if (!targetFolder) {
        throw new ValidationError("Target folder not found.", "FOLDER_NOT_FOUND", 404);
      }
    }
    const requestedKind = formData.get("kind") === "WORKSPACE" ? "WORKSPACE" : "INPUT";
    const maxPerFileBytes =
      actor.type === "guest" ? guestPolicy.maxFileSizeBytes : 100 * 1024 * 1024;

    // Check remaining storage quota
    if (actor.type === "user") {
      const usedAgg = await prisma.file.aggregate({
        where: { ownerUserId: actor.profile.id, isDeleted: false },
        _sum: { sizeBytes: true },
      });
      const incomingBytes = uploadBlobs.reduce((acc, f) => acc + f.size, 0);
      const usedBytes = Number(usedAgg._sum.sizeBytes ?? 0n);
      if (usedBytes + incomingBytes > Number(actor.profile.storageQuotaBytes)) {
        throw new ValidationError(
          "Uploading these files would exceed your storage quota.",
          "STORAGE_QUOTA_EXCEEDED",
          413,
        );
      }
    } else {
      const guestUsage = await getTodayGuestUsage(actor.guestSession.id);
      const incomingBytes = uploadBlobs.reduce((acc, f) => acc + f.size, 0);
      if (Number(guestUsage.bytesStored) + incomingBytes > guestPolicy.maxTempStorageBytes) {
        throw new ValidationError(
          "Temporary guest storage quota exceeded. Sign in with AngkorGate for persistent workspace storage.",
          "GUEST_STORAGE_EXCEEDED",
          413,
        );
      }
    }

    const storage = getStorageProvider();
    const savedRecords = [];
    let totalUploadedBytes = 0;

    for (const blob of uploadBlobs) {
      const rawBuf = Buffer.from(await blob.arrayBuffer());
      const validated = await validateUploadedFile({
        originalName: blob.name,
        declaredMimeType: blob.type,
        buffer: rawBuf,
        maxSizeBytes: maxPerFileBytes,
      });

      let pageCount: number | null = null;
      let width: number | null = null;
      let height: number | null = null;

      if (validated.extension === "pdf") {
        try {
          const pdfDoc = await PDFDocument.load(validated.sanitizedBuffer, {
            ignoreEncryption: true,
          });
          pageCount = pdfDoc.getPageCount();
          if (actor.type === "guest" && pageCount > guestPolicy.maxPdfPages) {
            throw new ValidationError(
              `PDF "${blob.name}" has ${pageCount} pages, exceeding the guest limit of ${guestPolicy.maxPdfPages} pages.`,
              "GUEST_MAX_PAGES_EXCEEDED",
              400,
            );
          }
        } catch (err) {
          if (err instanceof ValidationError) throw err;
        }
      } else if (
        ["png", "jpg", "jpeg", "webp", "avif", "tiff", "gif", "svg"].includes(validated.extension)
      ) {
        try {
          const meta = await inspectImageDimensions(validated.sanitizedBuffer);
          width = meta.width;
          height = meta.height;
          if (
            actor.type === "guest" &&
            ((width && width > guestPolicy.maxImageDimension) ||
              (height && height > guestPolicy.maxImageDimension))
          ) {
            throw new ValidationError(
              `Image dimensions (${width}x${height}) exceed guest limit of ${guestPolicy.maxImageDimension}px.`,
              "GUEST_MAX_IMAGE_DIMENSION_EXCEEDED",
              400,
            );
          }
        } catch (err) {
          if (err instanceof ValidationError) throw err;
        }
      }

      const isGuest = actor.type === "guest";
      const storageKey = buildStorageKey({
        scope: isGuest ? "guest" : "user",
        ownerId: isGuest ? actor.guestSession.id : actor.profile.id,
        fileName: validated.safeName,
      });

      await storage.upload(storageKey, validated.sanitizedBuffer, validated.canonicalMimeType);

      const expiresAt = isGuest
        ? new Date(Date.now() + guestPolicy.fileRetentionSeconds * 1000)
        : null;

      const created = await prisma.file.create({
        data: {
          originalName: validated.safeName,
          safeName: validated.safeName,
          storageProvider: storage.providerType,
          storageKey,
          mimeType: validated.canonicalMimeType,
          extension: validated.extension,
          sizeBytes: BigInt(validated.sanitizedBuffer.byteLength),
          checksumSha256: computeSha256(validated.sanitizedBuffer),
          kind: isGuest ? "INPUT" : requestedKind,
          pageCount,
          width,
          height,
          ownerUserId: actor.type === "user" ? actor.profile.id : null,
          guestSessionId: actor.type === "guest" ? actor.guestSession.id : null,
          folderId: actor.type === "user" ? folderId : null,
          isTemporary: isGuest,
          expiresAt,
        },
      });

      savedRecords.push(serializeFile(created));
      totalUploadedBytes += validated.sanitizedBuffer.byteLength;
    }

    if (actor.type === "guest") {
      const dateKey = currentUtcDateKey();
      await prisma.guestUsage.upsert({
        where: {
          guestSessionId_dateKey: {
            guestSessionId: actor.guestSession.id,
            dateKey,
          },
        },
        update: {
          filesUploadedCount: { increment: savedRecords.length },
          bytesUploaded: { increment: BigInt(totalUploadedBytes) },
          bytesStored: { increment: BigInt(totalUploadedBytes) },
        },
        create: {
          guestSessionId: actor.guestSession.id,
          dateKey,
          filesUploadedCount: savedRecords.length,
          bytesUploaded: BigInt(totalUploadedBytes),
          bytesStored: BigInt(totalUploadedBytes),
        },
      });
    }

    await recordUserActivity({
      userProfileId: actor.type === "user" ? actor.profile.id : null,
      guestSessionId: actor.type === "guest" ? actor.guestSession.id : null,
      action: "file.uploaded",
      resourceType: "File",
      resourceId: savedRecords[0]?.id ?? null,
      metadataJson: { count: savedRecords.length, totalBytes: totalUploadedBytes },
      request,
    });

    const res = NextResponse.json(
      { ok: true, data: { files: savedRecords } },
      { status: 201 },
    );
    return attachGuestCookieIfNeeded(res, actor, request);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
