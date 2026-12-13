import path from "node:path";
import JSZip from "jszip";
import sanitizeHtml from "sanitize-html";
import { z } from "zod";
import {
  PDF_EDITOR_ACTION_TYPES,
  PDF_EDITOR_FONT_FAMILIES,
  PDF_EDITOR_TEXT_ALIGNS,
} from "@ekasaar/shared";

export class ValidationError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code = "VALIDATION_ERROR", status = 400) {
    super(message);
    this.name = "ValidationError";
    this.code = code;
    this.status = status;
  }
}

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export function sanitizeFilename(rawName: string, fallbackExt = "bin"): string {
  const base = rawName
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[\\/]+/g, "_")
    .trim();

  const parsed = path.posix.parse(base.replace(/\\/g, "/"));
  let stem = parsed.name
    .replace(/[^a-zA-Z0-9._ -]/g, "_")
    .replace(/\.+/g, ".")
    .replace(/^[._ -]+|[._ -]+$/g, "")
    .slice(0, 140);

  if (!stem || WINDOWS_RESERVED_NAMES.test(stem)) {
    stem = "document";
  }

  const rawExt = parsed.ext.replace(/^\./, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const ext = rawExt || fallbackExt;
  return `${stem}.${ext}`;
}

export function getExtensionFromFilename(filename: string): string {
  const idx = filename.lastIndexOf(".");
  if (idx <= 0 || idx === filename.length - 1) return "";
  return filename.slice(idx + 1).toLowerCase().trim();
}

export function assertPathInsideRoot(rootDir: string, candidatePath: string): string {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, candidatePath);
  const rootWithSep = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(rootWithSep)) {
    throw new ValidationError("Path traversal detected.", "PATH_TRAVERSAL", 400);
  }
  return resolvedTarget;
}

const EXTENSION_MIME_MAP: Record<string, string[]> = {
  pdf: ["application/pdf"],
  png: ["image/png"],
  jpg: ["image/jpeg", "image/jpg"],
  jpeg: ["image/jpeg", "image/jpg"],
  webp: ["image/webp"],
  avif: ["image/avif"],
  heic: ["image/heic", "image/heif"],
  gif: ["image/gif"],
  bmp: ["image/bmp", "image/x-ms-bmp"],
  tiff: ["image/tiff"],
  ico: ["image/x-icon", "image/vnd.microsoft.icon"],
  svg: ["image/svg+xml", "text/xml", "application/xml"],
  docx: [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/zip",
    "application/octet-stream",
  ],
  xlsx: [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/zip",
    "application/octet-stream",
  ],
  pptx: [
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/zip",
    "application/octet-stream",
  ],
  doc: ["application/msword", "application/octet-stream"],
  xls: ["application/vnd.ms-excel", "application/octet-stream"],
  ppt: ["application/vnd.ms-powerpoint", "application/octet-stream"],
  odt: ["application/vnd.oasis.opendocument.text", "application/zip", "application/octet-stream"],
  ods: [
    "application/vnd.oasis.opendocument.spreadsheet",
    "application/zip",
    "application/octet-stream",
  ],
  odp: [
    "application/vnd.oasis.opendocument.presentation",
    "application/zip",
    "application/octet-stream",
  ],
  epub: ["application/epub+zip", "application/zip", "application/octet-stream"],
  cbz: ["application/vnd.comicbook+zip", "application/zip", "application/octet-stream"],
  rtf: ["application/rtf", "text/rtf", "text/plain"],
  txt: ["text/plain", "application/octet-stream"],
  md: ["text/markdown", "text/plain", "application/octet-stream"],
  html: ["text/html", "application/xhtml+xml", "text/plain"],
  csv: ["text/csv", "text/plain", "application/vnd.ms-excel"],
  tsv: ["text/tab-separated-values", "text/plain"],
  json: ["application/json", "text/json", "text/plain"],
  xml: ["application/xml", "text/xml", "text/plain"],
  yaml: ["application/x-yaml", "text/yaml", "text/x-yaml", "text/plain"],
  yml: ["application/x-yaml", "text/yaml", "text/x-yaml", "text/plain"],
  zip: ["application/zip", "application/x-zip-compressed", "application/octet-stream"],
  tar: ["application/x-tar", "application/tar", "application/octet-stream"],
  gz: ["application/gzip", "application/x-gzip", "application/octet-stream"],
};

export function canonicalMimeForExtension(ext: string): string {
  const clean = ext.toLowerCase().replace(/^\./, "");
  return EXTENSION_MIME_MAP[clean]?.[0] ?? "application/octet-stream";
}

function startsWithBytes(buf: Uint8Array, pattern: number[], offset = 0): boolean {
  if (buf.length < offset + pattern.length) return false;
  for (let i = 0; i < pattern.length; i++) {
    if (buf[offset + i] !== pattern[i]) return false;
  }
  return true;
}

function isExecutableBinaryHeader(buf: Uint8Array): boolean {
  // Reject Windows PE ("MZ"), Linux ELF ("\x7FELF"), Mach-O
  if (startsWithBytes(buf, [0x4d, 0x5a])) return true;
  if (startsWithBytes(buf, [0x7f, 0x45, 0x4c, 0x46])) return true;
  if (startsWithBytes(buf, [0xfe, 0xed, 0xfa, 0xce])) return true;
  if (startsWithBytes(buf, [0xfe, 0xed, 0xfa, 0xcf])) return true;
  return false;
}

function looksLikeUtf8Text(buf: Uint8Array): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    const b = buf[i]!;
    if (b === 0x00) return false;
  }
  return true;
}

export function detectBinarySignature(buf: Uint8Array): string | null {
  if (buf.length === 0) return null;

  // PDF (%PDF- anywhere within first 1024 bytes per PDF spec, typically byte 0)
  const headAscii = Buffer.from(buf.subarray(0, Math.min(buf.length, 1024))).toString("latin1");
  if (headAscii.includes("%PDF-")) return "pdf";

  if (startsWithBytes(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWithBytes(buf, [0xff, 0xd8, 0xff])) return "jpg";
  if (
    startsWithBytes(buf, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    startsWithBytes(buf, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return "gif";
  }
  if (
    startsWithBytes(buf, [0x52, 0x49, 0x46, 0x46]) &&
    startsWithBytes(buf, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return "webp";
  }
  if (startsWithBytes(buf, [0x42, 0x4d])) return "bmp";
  if (
    startsWithBytes(buf, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWithBytes(buf, [0x4d, 0x4d, 0x00, 0x2a])
  ) {
    return "tiff";
  }
  if (startsWithBytes(buf, [0x00, 0x00, 0x01, 0x00])) return "ico";

  // ISO BMFF ftyp box (AVIF / HEIC)
  if (buf.length >= 12 && startsWithBytes(buf, [0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = Buffer.from(buf.subarray(8, 12)).toString("ascii");
    if (brand === "avif" || brand === "avis") return "avif";
    if (brand === "heic" || brand === "heix" || brand === "mif1") return "heic";
  }

  // ZIP / OOXML / ODF / EPUB / CBZ
  if (
    startsWithBytes(buf, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWithBytes(buf, [0x50, 0x4b, 0x05, 0x06])
  ) {
    return "zip-container";
  }

  // Legacy OLE2 Compound Document (DOC / XLS / PPT)
  if (startsWithBytes(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return "ole2";
  }

  // GZIP
  if (startsWithBytes(buf, [0x1f, 0x8b])) return "gz";

  // TAR ("ustar" at byte 257)
  if (buf.length >= 262 && startsWithBytes(buf, [0x75, 0x73, 0x74, 0x61, 0x72], 257)) {
    return "tar";
  }

  if (headAscii.trimStart().startsWith("{\\rtf")) return "rtf";

  return null;
}

export interface ZipSafetyOptions {
  maxEntries?: number;
  maxTotalUncompressedBytes?: number;
  maxCompressionRatio?: number;
}

export async function inspectZipSafety(
  buffer: Uint8Array,
  options: ZipSafetyOptions = {},
): Promise<{ entriesCount: number; totalUncompressedBytes: number; entryNames: string[] }> {
  const maxEntries = options.maxEntries ?? 1000;
  const maxTotalUncompressedBytes = options.maxTotalUncompressedBytes ?? 250 * 1024 * 1024;
  const maxCompressionRatio = options.maxCompressionRatio ?? 100;

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new ValidationError("Malformed or encrypted ZIP container.", "INVALID_ZIP", 400);
  }

  const entryNames = Object.keys(zip.files);
  if (entryNames.length > maxEntries) {
    throw new ValidationError(
      `Archive contains too many entries (${entryNames.length} > ${maxEntries}).`,
      "ZIP_BOMB_ENTRIES",
      400,
    );
  }

  let totalUncompressed = 0;
  for (const name of entryNames) {
    const normalized = name.replace(/\\/g, "/");
    if (
      normalized.startsWith("/") ||
      normalized.includes("../") ||
      normalized === ".." ||
      /^[a-zA-Z]:/.test(normalized)
    ) {
      throw new ValidationError(
        `Archive contains unsafe path traversal entry: ${name}`,
        "ZIP_SLIP_DETECTED",
        400,
      );
    }

    const entry = zip.files[name]!;
    if (entry.dir) continue;
    const internalData = (entry as unknown as { _data?: { uncompressedSize?: number } })._data;
    if (typeof internalData?.uncompressedSize === "number" && internalData.uncompressedSize > 0) {
      totalUncompressed += internalData.uncompressedSize;
    } else {
      const content = await entry.async("uint8array");
      totalUncompressed += content.byteLength;
    }

    if (totalUncompressed > maxTotalUncompressedBytes) {
      throw new ValidationError(
        "Archive exceeds maximum allowed uncompressed size (ZIP bomb protection).",
        "ZIP_BOMB_SIZE",
        400,
      );
    }
  }

  if (buffer.byteLength > 0 && totalUncompressed / buffer.byteLength > maxCompressionRatio) {
    throw new ValidationError(
      "Archive exceeds maximum allowed compression ratio (ZIP bomb protection).",
      "ZIP_BOMB_RATIO",
      400,
    );
  }

  return {
    entriesCount: entryNames.length,
    totalUncompressedBytes: totalUncompressed,
    entryNames,
  };
}

export function sanitizeSvgContent(rawSvg: string): string {
  if (!/<svg[\s>]/i.test(rawSvg)) {
    throw new ValidationError("File does not contain a valid <svg> root element.", "INVALID_SVG", 400);
  }

  // Strip XML DOCTYPE / ENTITY declarations (XXE prevention)
  if (/<!ENTITY/i.test(rawSvg)) {
    throw new ValidationError("SVG XML entity declarations are forbidden.", "SVG_XXE_BLOCKED", 400);
  }
  const withoutDoctype = rawSvg.replace(/<!DOCTYPE[^>]*>/gi, "");

  const cleaned = sanitizeHtml(withoutDoctype, {
    allowedTags: [
      "svg",
      "g",
      "path",
      "rect",
      "circle",
      "ellipse",
      "line",
      "polyline",
      "polygon",
      "text",
      "tspan",
      "defs",
      "linearGradient",
      "radialGradient",
      "stop",
      "clipPath",
      "mask",
      "pattern",
      "symbol",
      "use",
      "title",
      "desc",
    ],
    parser: {
      lowerCaseTags: false,
      lowerCaseAttributeNames: false,
    },
    allowedAttributes: {
      "*": [
        "id",
        "class",
        "viewBox",
        "xmlns",
        "width",
        "height",
        "x",
        "y",
        "x1",
        "y1",
        "x2",
        "y2",
        "cx",
        "cy",
        "r",
        "rx",
        "ry",
        "d",
        "points",
        "fill",
        "fill-opacity",
        "fill-rule",
        "stroke",
        "stroke-width",
        "stroke-linecap",
        "stroke-linejoin",
        "stroke-dasharray",
        "stroke-opacity",
        "opacity",
        "transform",
        "gradientUnits",
        "gradientTransform",
        "offset",
        "stop-color",
        "stop-opacity",
        "clip-path",
        "mask",
        "font-family",
        "font-size",
        "font-weight",
        "text-anchor",
        "dominant-baseline",
        "preserveAspectRatio",
      ],
      use: ["href"],
    },
    transformTags: {
      use: (tagName, attribs) => {
        // Only allow local fragment references (#id), never external SSRF or javascript: URLs
        const href = attribs.href ?? "";
        if (href && !href.startsWith("#")) {
          delete attribs.href;
        }
        return { tagName, attribs };
      },
    },
  });

  if (!/<svg[\s>]/i.test(cleaned)) {
    throw new ValidationError("SVG failed security sanitization.", "INVALID_SVG", 400);
  }
  return cleaned;
}

export interface ValidatedUploadResult {
  safeName: string;
  extension: string;
  canonicalMimeType: string;
  sanitizedBuffer: Buffer;
}

export async function validateUploadedFile(params: {
  originalName: string;
  declaredMimeType?: string;
  buffer: Buffer | Uint8Array;
  maxSizeBytes: number;
  allowedExtensions?: string[];
}): Promise<ValidatedUploadResult> {
  const buf = Buffer.isBuffer(params.buffer) ? params.buffer : Buffer.from(params.buffer);

  if (buf.byteLength === 0) {
    throw new ValidationError("Uploaded file is empty.", "EMPTY_FILE", 400);
  }
  if (buf.byteLength > params.maxSizeBytes) {
    throw new ValidationError(
      `File size (${(buf.byteLength / (1024 * 1024)).toFixed(2)} MB) exceeds maximum limit (${(params.maxSizeBytes / (1024 * 1024)).toFixed(2)} MB).`,
      "FILE_TOO_LARGE",
      413,
    );
  }
  if (isExecutableBinaryHeader(buf)) {
    throw new ValidationError(
      "Executable binary files are strictly prohibited.",
      "EXECUTABLE_REJECTED",
      400,
    );
  }

  const ext = getExtensionFromFilename(params.originalName);
  if (!ext || !EXTENSION_MIME_MAP[ext]) {
    throw new ValidationError(
      `Unsupported file extension: .${ext || "(none)"}`,
      "UNSUPPORTED_FORMAT",
      415,
    );
  }

  if (params.allowedExtensions && params.allowedExtensions.length > 0) {
    const allowedSet = new Set(params.allowedExtensions.map((e) => e.toLowerCase().replace(/^\./, "")));
    if (!allowedSet.has(ext)) {
      throw new ValidationError(
        `File format .${ext} is not accepted. Allowed: ${Array.from(allowedSet).join(", ")}`,
        "FORMAT_NOT_ALLOWED",
        415,
      );
    }
  }

  // Validate declared MIME if provided and non-generic
  if (
    params.declaredMimeType &&
    params.declaredMimeType !== "application/octet-stream" &&
    params.declaredMimeType !== ""
  ) {
    const normalizedMime = params.declaredMimeType.split(";")[0]!.trim().toLowerCase();
    const allowedMimes = EXTENSION_MIME_MAP[ext]!;
    if (!allowedMimes.includes(normalizedMime)) {
      throw new ValidationError(
        `Declared MIME type (${normalizedMime}) does not match .${ext} file format.`,
        "MIME_MISMATCH",
        415,
      );
    }
  }

  // Binary signature verification
  const detected = detectBinarySignature(buf);
  const zipBasedExts = new Set(["zip", "docx", "xlsx", "pptx", "odt", "ods", "odp", "epub", "cbz"]);
  const ole2Exts = new Set(["doc", "xls", "ppt"]);
  const textExts = new Set(["txt", "md", "html", "csv", "tsv", "json", "xml", "yaml", "yml", "svg"]);

  if (ext === "pdf" && detected !== "pdf") {
    throw new ValidationError("Invalid PDF binary signature (%PDF- missing).", "INVALID_SIGNATURE", 415);
  }
  if (ext === "png" && detected !== "png") {
    throw new ValidationError("Invalid PNG binary signature.", "INVALID_SIGNATURE", 415);
  }
  if ((ext === "jpg" || ext === "jpeg") && detected !== "jpg") {
    throw new ValidationError("Invalid JPEG binary signature.", "INVALID_SIGNATURE", 415);
  }
  if (ext === "gif" && detected !== "gif") {
    throw new ValidationError("Invalid GIF binary signature.", "INVALID_SIGNATURE", 415);
  }
  if (ext === "webp" && detected !== "webp") {
    throw new ValidationError("Invalid WebP binary signature.", "INVALID_SIGNATURE", 415);
  }
  if (ext === "bmp" && detected !== "bmp") {
    throw new ValidationError("Invalid BMP binary signature.", "INVALID_SIGNATURE", 415);
  }
  if (ext === "tiff" && detected !== "tiff") {
    throw new ValidationError("Invalid TIFF binary signature.", "INVALID_SIGNATURE", 415);
  }
  if (ext === "ico" && detected !== "ico") {
    throw new ValidationError("Invalid ICO binary signature.", "INVALID_SIGNATURE", 415);
  }
  if (ext === "avif" && detected !== "avif") {
    throw new ValidationError("Invalid AVIF binary signature.", "INVALID_SIGNATURE", 415);
  }
  if (ext === "heic" && detected !== "heic") {
    throw new ValidationError("Invalid HEIC binary signature.", "INVALID_SIGNATURE", 415);
  }
  if (ext === "gz" && detected !== "gz") {
    throw new ValidationError("Invalid GZIP binary signature.", "INVALID_SIGNATURE", 415);
  }
  if (ext === "tar" && detected !== "tar") {
    throw new ValidationError("Invalid TAR ustar header signature.", "INVALID_SIGNATURE", 415);
  }
  if (ext === "rtf" && detected !== "rtf") {
    throw new ValidationError("Invalid RTF header signature.", "INVALID_SIGNATURE", 415);
  }
  if (ole2Exts.has(ext) && detected !== "ole2") {
    throw new ValidationError(`Invalid OLE2 binary signature for .${ext}.`, "INVALID_SIGNATURE", 415);
  }

  if (zipBasedExts.has(ext)) {
    if (detected !== "zip-container") {
      throw new ValidationError(`Invalid ZIP container signature for .${ext}.`, "INVALID_SIGNATURE", 415);
    }
    const zipInfo = await inspectZipSafety(buf);
    if (ext === "docx" && !zipInfo.entryNames.some((n) => n.startsWith("word/"))) {
      throw new ValidationError("Invalid DOCX package structure.", "INVALID_OOXML", 415);
    }
    if (ext === "xlsx" && !zipInfo.entryNames.some((n) => n.startsWith("xl/"))) {
      throw new ValidationError("Invalid XLSX package structure.", "INVALID_OOXML", 415);
    }
    if (ext === "pptx" && !zipInfo.entryNames.some((n) => n.startsWith("ppt/"))) {
      throw new ValidationError("Invalid PPTX package structure.", "INVALID_OOXML", 415);
    }
  }

  let finalBuffer = buf;
  if (textExts.has(ext)) {
    if (!looksLikeUtf8Text(buf)) {
      throw new ValidationError(
        `Binary content rejected for text format .${ext}.`,
        "BINARY_IN_TEXT",
        415,
      );
    }
    if (ext === "svg") {
      const sanitizedSvg = sanitizeSvgContent(buf.toString("utf-8"));
      finalBuffer = Buffer.from(sanitizedSvg, "utf-8");
    } else if (ext === "json") {
      try {
        JSON.parse(buf.toString("utf-8"));
      } catch {
        throw new ValidationError("Invalid JSON syntax.", "INVALID_JSON", 400);
      }
    }
  }

  return {
    safeName: sanitizeFilename(params.originalName, ext),
    extension: ext,
    canonicalMimeType: canonicalMimeForExtension(ext),
    sanitizedBuffer: finalBuffer,
  };
}

export function assertSafeExternalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ValidationError("Invalid URL.", "INVALID_URL", 400);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ValidationError("Only HTTP/HTTPS URLs are permitted.", "SSRF_PROTOCOL_BLOCKED", 400);
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.startsWith("127.") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    host.startsWith("169.254.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host.startsWith("fe80")
  ) {
    throw new ValidationError(
      "Private, loopback, and cloud-metadata addresses are blocked (SSRF protection).",
      "SSRF_PRIVATE_HOST_BLOCKED",
      400,
    );
  }
  return parsed;
}

// ======================== ZOD REQUEST SCHEMAS ========================

export const BACKGROUND_REMOVAL_MODES = ["transparent", "solid", "blur", "custom"] as const;

const HEX_COLOR_REGEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

const SAFE_NAMED_CSS_COLORS = new Set([
  "transparent",
  "black",
  "white",
  "red",
  "green",
  "blue",
  "yellow",
  "cyan",
  "magenta",
  "gray",
  "grey",
  "silver",
  "orange",
  "purple",
  "pink",
  "navy",
  "teal",
  "maroon",
  "olive",
  "lime",
  "aqua",
  "fuchsia",
]);

export function isValidCssColor(value: string): boolean {
  const trimmed = value.trim();
  return HEX_COLOR_REGEX.test(trimmed) || SAFE_NAMED_CSS_COLORS.has(trimmed.toLowerCase());
}

export const BackgroundRemovalOptionsSchema = z.object({
  backgroundMode: z.enum(BACKGROUND_REMOVAL_MODES).default("transparent"),
  backgroundColor: z
    .string()
    .trim()
    .refine(isValidCssColor, {
      message: "backgroundColor must be a valid hex color (e.g. #ffffff) or standard CSS color name.",
    })
    .default("#ffffff"),
  blurSigma: z.number().finite().min(2).max(50).default(18),
  edgeFeather: z.number().finite().min(0).max(5).default(0.8),
});

export const BackgroundRemovalRequestSchema = z
  .object({
    inputFileIds: z.array(z.string().min(1)).min(1).max(30),
    auxiliaryFileIds: z.array(z.string().min(1)).max(5).optional().default([]),
    options: BackgroundRemovalOptionsSchema.optional().default({
      backgroundMode: "transparent",
      backgroundColor: "#ffffff",
      blurSigma: 18,
      edgeFeather: 0.8,
    }),
  })
  .superRefine((data, ctx) => {
    if (data.options.backgroundMode === "custom" && data.auxiliaryFileIds.length < 1) {
      ctx.addIssue({
        code: "custom",
        path: ["auxiliaryFileIds"],
        message:
          'A custom backdrop image (auxiliaryFileIds) is required when backgroundMode is "custom".',
      });
    }
  });

export const CreateJobRequestSchema = z.object({
  toolSlug: z.string().min(1).max(80),
  inputFileIds: z.array(z.string().min(1)).min(1).max(30),
  auxiliaryFileIds: z.array(z.string().min(1)).max(5).optional(),
  options: z.record(z.string(), z.unknown()).optional().default({}),
});

export const PdfEditorPointSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

export const PdfEditorMaskRectSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().min(0).max(20000),
  height: z.number().finite().min(0).max(20000),
  fillColor: z.string().max(32).optional(),
});

export const PdfEditorOverlayActionSchema = z.object({
  id: z.string().max(120).optional(),
  type: z.enum(PDF_EDITOR_ACTION_TYPES),
  page: z.number().int().min(1).max(10000),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().min(0).max(20000).optional(),
  height: z.number().finite().min(0).max(20000).optional(),
  x2: z.number().finite().optional(),
  y2: z.number().finite().optional(),
  text: z.string().max(50000).optional(),
  originalText: z.string().max(50000).optional(),
  fontFamily: z.enum(PDF_EDITOR_FONT_FAMILIES).optional(),
  fontSize: z.number().finite().min(4).max(240).optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  align: z.enum(PDF_EDITOR_TEXT_ALIGNS).optional(),
  lineHeight: z.number().finite().min(0.8).max(4).optional(),
  color: z.string().max(32).optional(),
  fillColor: z.string().max(32).optional(),
  strokeColor: z.string().max(32).optional(),
  strokeWidth: z.number().finite().min(0).max(100).optional(),
  opacity: z.number().finite().min(0).max(1).optional(),
  points: z.array(PdfEditorPointSchema).max(10000).optional(),
  imageDataUrl: z.string().max(5_000_000).optional(),
  maskRect: PdfEditorMaskRectSchema.optional(),
  topOrigin: z.boolean().optional(),
});

export const PdfEditorOptionsSchema = z.object({
  overlays: z.array(PdfEditorOverlayActionSchema).max(5000).default([]),
});

export const CreateFolderSchema = z.object({
  name: z.string().trim().min(1).max(120),
  parentId: z.string().nullable().optional(),
  color: z.string().max(32).nullable().optional(),
});

export const UpdateFileSchema = z.object({
  name: z.string().trim().min(1).max(180).optional(),
  folderId: z.string().nullable().optional(),
  copy: z.boolean().optional(),
});

export const GuestTransferSchema = z.object({
  fileIds: z.array(z.string().min(1)).optional(),
  transferAll: z.boolean().optional().default(true),
});

export const CreateSignatureSchema = z.object({
  label: z.string().trim().min(1).max(80),
  kind: z.enum(["DRAWN", "TYPED", "UPLOADED"]),
  dataUrl: z.string().max(1_500_000).optional(),
  fontFamily: z.string().max(80).optional(),
  isDefault: z.boolean().optional().default(false),
});

export const UpdateUserPreferenceSchema = z.object({
  theme: z.enum(["light", "dark", "system"]).optional(),
  defaultOutputFormat: z.string().min(2).max(16).optional(),
  autoSaveToWorkspace: z.boolean().optional(),
  ocrLanguages: z.string().min(2).max(64).optional(),
  emailNotifications: z.boolean().optional(),
  displayName: z.string().trim().min(1).max(120).optional(),
});

export const AdminUpdateToolSchema = z.object({
  slug: z.string().min(1),
  isEnabled: z.boolean().optional(),
  guestEnabled: z.boolean().optional(),
  accessLevel: z.enum(["PUBLIC_GUEST", "AUTHENTICATED", "ADMIN_ONLY"]).optional(),
  maxFileSizeBytes: z.number().int().positive().max(500 * 1024 * 1024).optional(),
  maxFilesCount: z.number().int().positive().max(100).optional(),
});

export const AdminGuestSettingsSchema = z.object({
  enabled: z.boolean(),
  maxFileSizeBytes: z.number().int().positive().max(500 * 1024 * 1024),
  maxFilesPerJob: z.number().int().positive().max(100),
  maxConcurrentJobs: z.number().int().positive().max(20),
  dailyJobQuota: z.number().int().positive().max(10000),
  sessionTtlSeconds: z.number().int().min(300).max(30 * 86400),
  fileRetentionSeconds: z.number().int().min(60).max(7 * 86400),
  maxPdfPages: z.number().int().min(1).max(5000),
  maxImageDimension: z.number().int().min(256).max(32768),
  maxTempStorageBytes: z.number().int().positive().max(5 * 1024 * 1024 * 1024),
});

export const AdminUpdateUserSchema = z.object({
  userId: z.string().min(1),
  applicationRole: z.enum(["USER", "ADMIN", "SUPER_ADMIN"]).optional(),
  isSuspended: z.boolean().optional(),
  suspendedReason: z.string().max(300).nullable().optional(),
  storageQuotaBytes: z.number().int().positive().optional(),
  dailyJobQuota: z.number().int().positive().optional(),
});
