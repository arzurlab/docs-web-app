import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { getStorageProvider } from "@ekasaar/storage";
import { sanitizeFilename } from "@ekasaar/validation";
import { verifySharePasscode, verifyShareToken } from "@/lib/security/share-tokens";

async function loadActiveSharedFile(token: string) {
  const payload = verifyShareToken(token);
  if (!payload) {
    return { errorStatus: 404 as const, errorMessage: "This share link is invalid or has expired." };
  }

  const file = await prisma.file.findUnique({ where: { id: payload.fileId } });
  if (!file || file.isDeleted) {
    return { errorStatus: 404 as const, errorMessage: "The shared file is no longer available." };
  }
  if (file.expiresAt && file.expiresAt.getTime() <= Date.now()) {
    return { errorStatus: 410 as const, errorMessage: "The shared file retention period has expired." };
  }

  return { payload, file };
}

async function streamFileResponse(file: {
  storageKey: string;
  originalName: string;
  extension: string;
  mimeType: string;
}) {
  const storage = getStorageProvider();
  const buf = await storage.download(file.storageKey);
  const safeName = sanitizeFilename(file.originalName, file.extension);

  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": file.mimeType,
      "Content-Disposition": `attachment; filename="${safeName}"`,
      "Content-Length": String(buf.byteLength),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await context.params;
  const result = await loadActiveSharedFile(token);
  if ("errorStatus" in result) {
    return NextResponse.json(
      { ok: false, error: { code: "SHARE_UNAVAILABLE", message: result.errorMessage } },
      { status: result.errorStatus },
    );
  }

  const { payload, file } = result;
  const wantsDownload = request.nextUrl.searchParams.get("download") === "1";

  if (wantsDownload) {
    if (payload.passcodeHash) {
      return NextResponse.json(
        { ok: false, error: { code: "PASSCODE_REQUIRED", message: "Passcode required to download." } },
        { status: 401 },
      );
    }
    return streamFileResponse(file);
  }

  return NextResponse.json({
    ok: true,
    data: {
      fileName: file.originalName,
      mimeType: file.mimeType,
      extension: file.extension,
      sizeBytes: Number(file.sizeBytes),
      expiresAt: new Date(payload.expiresAt).toISOString(),
      hasPasscode: Boolean(payload.passcodeHash),
    },
  });
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await context.params;
  const result = await loadActiveSharedFile(token);
  if ("errorStatus" in result) {
    return NextResponse.json(
      { ok: false, error: { code: "SHARE_UNAVAILABLE", message: result.errorMessage } },
      { status: result.errorStatus },
    );
  }

  const { payload, file } = result;
  if (payload.passcodeHash) {
    const body = (await request.json().catch(() => null)) as { passcode?: unknown } | null;
    const passcode = typeof body?.passcode === "string" ? body.passcode.trim() : "";
    if (!passcode || !verifySharePasscode(passcode, payload.passcodeHash)) {
      return NextResponse.json(
        { ok: false, error: { code: "INVALID_PASSCODE", message: "Incorrect passcode." } },
        { status: 401 },
      );
    }
  }

  return streamFileResponse(file);
}
