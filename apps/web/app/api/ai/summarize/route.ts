import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@ekasaar/database";
import { executeConversionTool } from "@ekasaar/processing";
import { getStorageProvider } from "@ekasaar/storage";
import { sanitizeFilename } from "@ekasaar/validation";
import {
  apiErrorResponse,
  assertActorOwnsFile,
  resolveRequestActor,
} from "@/lib/auth/actor";
import { summarizeDocumentText } from "@/lib/ai/summarize-text";

const SummarizeRequestSchema = z.object({
  fileId: z.string().trim().min(1, "fileId is required."),
});

const PLAIN_TEXT_EXTS = new Set(["txt", "md", "csv", "json", "log", "xml", "html"]);
const CONVERTIBLE_DOC_EXTS = new Set(["pdf", "docx", "rtf", "odt", "epub"]);

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const body = await request.json().catch(() => null);
    const parsed = SummarizeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "INVALID_REQUEST",
            message: parsed.error.issues[0]?.message ?? "Invalid summarize request.",
          },
        },
        { status: 400 },
      );
    }

    const { fileId } = parsed.data;
    const actor = await resolveRequestActor(request, { createGuestIfNeeded: false });
    const file = await prisma.file.findUnique({ where: { id: fileId } });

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

    assertActorOwnsFile(actor, file);

    const ext = file.extension.toLowerCase().replace(/^\./, "");
    if (!PLAIN_TEXT_EXTS.has(ext) && !CONVERTIBLE_DOC_EXTS.has(ext)) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "UNSUPPORTED_FORMAT",
            message: `Smart summary is not supported for .${ext} files.`,
          },
        },
        { status: 400 },
      );
    }

    const storage = getStorageProvider();
    const buf = await storage.download(file.storageKey);

    let extractedText = "";
    if (PLAIN_TEXT_EXTS.has(ext)) {
      const raw = buf.toString("utf-8");
      extractedText = ext === "html" ? raw.replace(/<[^>]+>/g, " ") : raw;
    } else {
      const converted = await executeConversionTool({
        toolSlug: "universal-converter",
        inputs: [
          {
            id: file.id,
            originalName: file.originalName,
            safeName: sanitizeFilename(file.originalName, ext),
            extension: ext,
            mimeType: file.mimeType,
            buffer: buf,
          },
        ],
        auxiliaryInputs: [],
        options: { targetFormat: "txt" },
        jobId: `summarize-${file.id}`,
        onProgress: async () => undefined,
      });
      extractedText = converted.buffer.toString("utf-8");
    }

    const result = summarizeDocumentText(extractedText, file.originalName, ext);

    return NextResponse.json({
      ok: true,
      data: {
        fileId: file.id,
        ...result,
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
