import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { getStorageProvider } from "@ekasaar/storage";
import { sanitizeFilename } from "@ekasaar/validation";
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

    if (file.expiresAt && file.expiresAt.getTime() <= Date.now()) {
      return NextResponse.json(
        { ok: false, error: { code: "FILE_EXPIRED", message: "Temporary file retention expired." } },
        { status: 410 },
      );
    }

    // Strict server-side ownership check BEFORE generating signed URLs or streaming bytes
    assertActorOwnsFile(actor, file);

    const storage = getStorageProvider();
    const mode = request.nextUrl.searchParams.get("mode");
    if (mode === "url") {
      const signedUrl = await storage.getSignedDownloadUrl(file.storageKey, file.originalName, 600);
      return NextResponse.json({
        ok: true,
        data: { signedUrl, expiresInSeconds: 600 },
      });
    }

    const buf = await storage.download(file.storageKey);
    const inline = request.nextUrl.searchParams.get("inline") === "1";
    const safeName = sanitizeFilename(file.originalName, file.extension);
    // Force attachment for HTML/SVG/XML unless safe image/PDF inline preview
    const safeInlineMimes = new Set([
      "application/pdf",
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/avif",
      "image/gif",
      "text/plain",
    ]);
    const disposition =
      inline && safeInlineMimes.has(file.mimeType)
        ? `inline; filename="${safeName}"`
        : `attachment; filename="${safeName}"`;

    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": file.mimeType,
        "Content-Disposition": disposition,
        "Content-Length": String(buf.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
