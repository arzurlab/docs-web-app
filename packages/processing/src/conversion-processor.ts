import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import { promisify } from "node:util";
import { Document, Packer, Paragraph, Table, TableCell, TableRow, TextRun } from "docx";
import ExcelJS from "exceljs";
import { XMLBuilder, XMLParser } from "fast-xml-parser";
import * as yaml from "js-yaml";
import JSZip from "jszip";
import mammoth from "mammoth";
import { marked } from "marked";
import { PDFDocument } from "pdf-lib";
import PptxGenJS from "pptxgenjs";
import sanitizeHtml from "sanitize-html";
import sharp from "sharp";
import * as tar from "tar";
import * as XLSX from "xlsx";
import { findConversionPair } from "@ekasaar/shared";
import { canonicalMimeForExtension, inspectZipSafety, sanitizeFilename } from "@ekasaar/validation";
import { encodeSharpPipelineToFormat, normalizeImageInputForSharp } from "./image-processor";
import { executeOcrTool } from "./ocr-processor";
import {
  ProcessingEngineError,
  invokePythonEngine,
  withIsolatedTempDir,
} from "./python-bridge";
import type { ProcessorContext, ProcessorInputFile, ProcessorOutputArtifact } from "./types";

const gzipAsync = promisify(zlib.gzip);

const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 250 * 1024 * 1024;
const MAX_TAR_ENTRIES = 2000;
const DISALLOWED_TAR_ENTRY_TYPES = new Set([
  "SymbolicLink",
  "Link",
  "BlockDevice",
  "CharacterDevice",
  "FIFO",
]);

function isSafeTarEntryPath(entryPath: string, resolvedExtractDir: string): boolean {
  if (!entryPath || entryPath.includes("\0")) return false;
  if (
    entryPath.startsWith("/") ||
    entryPath.startsWith("\\") ||
    path.isAbsolute(entryPath) ||
    /^[a-zA-Z]:/.test(entryPath)
  ) {
    return false;
  }
  const segments = entryPath.split(/[\\/]+/);
  if (segments.some((seg) => seg === "..")) {
    return false;
  }
  const resolvedTarget = path.resolve(resolvedExtractDir, entryPath);
  return (
    resolvedTarget === resolvedExtractDir ||
    resolvedTarget.startsWith(`${resolvedExtractDir}${path.sep}`)
  );
}

async function inspectTarSafety(tarPath: string, extractDir: string): Promise<void> {
  const resolvedExtractDir = path.resolve(extractDir);
  let entryCount = 0;
  let totalUncompressedBytes = 0;

  await tar.t({
    file: tarPath,
    onEntry: (entry) => {
      entryCount += 1;
      if (entryCount > MAX_TAR_ENTRIES) {
        throw new ProcessingEngineError(
          `TAR archive exceeds maximum entry limit (${MAX_TAR_ENTRIES}).`,
          "TAR_BOMB",
        );
      }

      if (DISALLOWED_TAR_ENTRY_TYPES.has(entry.type)) {
        throw new ProcessingEngineError(
          `TAR archive contains disallowed entry type: ${entry.type}.`,
          "TAR_UNSAFE_ENTRY",
        );
      }

      if (!isSafeTarEntryPath(entry.path, resolvedExtractDir)) {
        throw new ProcessingEngineError(
          `TAR archive contains unsafe path: ${entry.path}`,
          "TAR_PATH_TRAVERSAL",
        );
      }

      const entrySize = Number.isFinite(entry.size) && entry.size > 0 ? entry.size : 0;
      totalUncompressedBytes += entrySize;
      if (totalUncompressedBytes > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
        throw new ProcessingEngineError(
          "TAR archive exceeds uncompressed safety limit.",
          "TAR_BOMB",
        );
      }
    },
  });
}

async function gunzipToFileWithLimit(
  compressed: Buffer,
  outputPath: string,
  maxBytes: number,
): Promise<void> {
  let inflatedBytes = 0;
  const gunzip = zlib.createGunzip();
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      inflatedBytes += chunk.byteLength;
      if (inflatedBytes > maxBytes) {
        callback(
          new ProcessingEngineError(
            "GZIP payload exceeds uncompressed safety limit.",
            "GZIP_BOMB",
          ),
        );
        return;
      }
      callback(null, chunk);
    },
  });

  try {
    await pipeline(
      Readable.from([compressed]),
      gunzip,
      limiter,
      fsSync.createWriteStream(outputPath),
    );
  } catch (err) {
    await fs.rm(outputPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

function stripHtmlTags(rawHtml: string): string {
  return sanitizeHtml(rawHtml, { allowedTags: [], allowedAttributes: {} })
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function flattenRecord(obj: Record<string, unknown>, prefix = ""): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      Object.assign(out, flattenRecord(v as Record<string, unknown>, key));
    } else if (Array.isArray(v)) {
      out[key] = JSON.stringify(v);
    } else if (v === null || v === undefined) {
      out[key] = "";
    } else {
      out[key] = v as string | number | boolean;
    }
  }
  return out;
}

async function renderHtmlToPdfBuffer(
  htmlBody: string,
  options: { pageSize?: string; orientation?: string; signal?: AbortSignal },
): Promise<{ buffer: Buffer; pageCount: number }> {
  const safeBody = sanitizeHtml(htmlBody, {
    allowedTags: [
      "h1",
      "h2",
      "h3",
      "h4",
      "p",
      "br",
      "hr",
      "strong",
      "b",
      "em",
      "i",
      "u",
      "ul",
      "ol",
      "li",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
      "pre",
      "code",
      "blockquote",
      "div",
      "span",
    ],
    allowedAttributes: {},
  });

  const fullHtml = `<!DOCTYPE html><html><body>${safeBody || "<p> </p>"}</body></html>`;
  return withIsolatedTempDir(async (tempDir) => {
    const inputHtmlPath = path.join(tempDir, "doc.html");
    const outputPath = path.join(tempDir, "doc.pdf");
    await fs.writeFile(inputHtmlPath, fullHtml, "utf-8");
    const res = await invokePythonEngine<{ pageCount: number }>({
      scriptName: "pdf_engine.py",
      tempDir,
      signal: options.signal,
      spec: {
        operation: "html-to-pdf",
        inputHtmlPath,
        outputPath,
        pageSize: options.pageSize ?? "a4",
        orientation: options.orientation ?? "portrait",
      },
    });
    return {
      buffer: await fs.readFile(outputPath),
      pageCount: res.pageCount,
    };
  });
}

async function buildDocxFromTextAndTables(
  pages: Array<{ paragraphs: string[]; tables?: string[][][] }>,
): Promise<Buffer> {
  const children: Array<Paragraph | Table> = [];
  for (const page of pages) {
    for (const para of page.paragraphs) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: para, size: 22 })],
          spacing: { after: 160 },
        }),
      );
    }
    for (const tbl of page.tables ?? []) {
      if (tbl.length === 0) continue;
      const rows = tbl.map(
        (r) =>
          new TableRow({
            children: r.map(
              (cell) =>
                new TableCell({
                  children: [new Paragraph({ children: [new TextRun({ text: cell, size: 20 })] })],
                }),
            ),
          }),
      );
      children.push(new Table({ rows }));
    }
  }
  if (children.length === 0) {
    children.push(new Paragraph({ children: [new TextRun({ text: " " })] }));
  }
  const doc = new Document({ sections: [{ children }] });
  return Buffer.from(await Packer.toBuffer(doc));
}

async function buildMinimalEpub(title: string, htmlBody: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
  );
  const safeChapter = sanitizeHtml(htmlBody, {
    allowedTags: ["h1", "h2", "h3", "p", "br", "strong", "em", "ul", "ol", "li", "blockquote", "pre"],
    allowedAttributes: {},
  });
  zip.file(
    "OEBPS/chapter1.xhtml",
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${escapeHtml(title)}</title></head>
<body>${safeChapter || "<p></p>"}</body>
</html>`,
  );
  zip.file(
    "OEBPS/content.opf",
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="BookId" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="BookId">urn:uuid:ekasaar-epub</dc:identifier>
    <dc:title>${escapeHtml(title)}</dc:title>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`,
  );
  zip.file(
    "OEBPS/nav.xhtml",
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Navigation</title></head>
<body><nav epub:type="toc"><ol><li><a href="chapter1.xhtml">${escapeHtml(title)}</a></li></ol></nav></body>
</html>`,
  );
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

async function extractTextOrHtmlFromDocument(file: ProcessorInputFile): Promise<{
  html: string;
  text: string;
}> {
  const ext = file.extension.toLowerCase();
  if (ext === "docx") {
    const htmlRes = await mammoth.convertToHtml({ buffer: file.buffer });
    const rawRes = await mammoth.extractRawText({ buffer: file.buffer });
    return { html: htmlRes.value, text: rawRes.value.trim() };
  }
  if (ext === "md") {
    const rawMd = file.buffer.toString("utf-8");
    const renderedHtml = await marked.parse(rawMd);
    return { html: renderedHtml, text: rawMd };
  }
  if (ext === "html") {
    const rawHtml = file.buffer.toString("utf-8");
    return { html: rawHtml, text: stripHtmlTags(rawHtml) };
  }
  if (ext === "rtf") {
    const raw = file.buffer.toString("latin1");
    const stripped = raw
      .replace(/\\par[d]?/g, "\n")
      .replace(/\{\*?\\[^{}]+}|[{}]|\\\n?[A-Za-z]+\n?(?:-?\d+)?[ ]?/g, "")
      .trim();
    const paragraphsHtml = stripped
      .split(/\n+/)
      .map((p) => `<p>${escapeHtml(p)}</p>`)
      .join("");
    return { html: paragraphsHtml, text: stripped };
  }
  if (ext === "odt") {
    await inspectZipSafety(file.buffer);
    const zip = await JSZip.loadAsync(file.buffer);
    const contentXml = await zip.file("content.xml")?.async("string");
    if (!contentXml) {
      throw new ProcessingEngineError("ODT archive is missing content.xml.", "INVALID_ODT");
    }
    const text = stripHtmlTags(contentXml.replace(/<text:p[^>]*>/g, "\n<p>").replace(/<\/text:p>/g, "</p>"));
    const html = text
      .split(/\n+/)
      .filter(Boolean)
      .map((p) => `<p>${escapeHtml(p)}</p>`)
      .join("");
    return { html, text };
  }
  if (ext === "epub") {
    await inspectZipSafety(file.buffer);
    const zip = await JSZip.loadAsync(file.buffer);
    const xhtmlFiles = Object.keys(zip.files)
      .filter((n) => /\.(xhtml|html|htm)$/i.test(n) && !/nav\./i.test(n))
      .sort();
    const htmlParts: string[] = [];
    for (const entryName of xhtmlFiles) {
      const content = await zip.file(entryName)?.async("string");
      if (content) htmlParts.push(content);
    }
    const combinedHtml = htmlParts.join("\n<hr/>\n");
    return { html: combinedHtml, text: stripHtmlTags(combinedHtml) };
  }

  // Plain TXT
  const rawTxt = file.buffer.toString("utf-8");
  const html = rawTxt
    .split(/\r?\n\r?\n/)
    .map((block) => `<p>${escapeHtml(block).replace(/\r?\n/g, "<br/>")}</p>`)
    .join("");
  return { html, text: rawTxt };
}

function parseStructuredDataToObjects(
  file: ProcessorInputFile,
): { rows: Array<Record<string, unknown>>; rawData: unknown } {
  const ext = file.extension.toLowerCase() === "yml" ? "yaml" : file.extension.toLowerCase();
  const text = file.buffer.toString("utf-8");

  if (ext === "json") {
    const parsed = JSON.parse(text) as unknown;
    const rows = Array.isArray(parsed)
      ? parsed.map((item) =>
          item && typeof item === "object" ? (item as Record<string, unknown>) : { value: item },
        )
      : parsed && typeof parsed === "object"
        ? [parsed as Record<string, unknown>]
        : [{ value: parsed }];
    return { rows, rawData: parsed };
  }

  if (ext === "yaml") {
    const parsed = yaml.load(text);
    const rows = Array.isArray(parsed)
      ? parsed.map((item) =>
          item && typeof item === "object" ? (item as Record<string, unknown>) : { value: item },
        )
      : parsed && typeof parsed === "object"
        ? [parsed as Record<string, unknown>]
        : [{ value: parsed }];
    return { rows, rawData: parsed };
  }

  if (ext === "xml") {
    const parser = new XMLParser({ ignoreAttributes: false });
    const parsed = parser.parse(text) as Record<string, unknown>;
    const rootVal = Object.values(parsed)[0];
    let rows: Array<Record<string, unknown>> = [];
    if (rootVal && typeof rootVal === "object") {
      const innerVals = Object.values(rootVal as Record<string, unknown>);
      const firstArr = innerVals.find((v) => Array.isArray(v)) as unknown[] | undefined;
      if (firstArr) {
        rows = firstArr.map((item) =>
          item && typeof item === "object" ? (item as Record<string, unknown>) : { value: item },
        );
      } else {
        rows = [rootVal as Record<string, unknown>];
      }
    }
    return { rows, rawData: parsed };
  }

  // CSV / TSV / XLSX / XLS / ODS via SheetJS
  const wb =
    ext === "csv" || ext === "tsv"
      ? XLSX.read(text, { type: "string", FS: ext === "tsv" ? "\t" : "," })
      : XLSX.read(file.buffer, { type: "buffer" });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) return { rows: [], rawData: [] };
  const sheet = wb.Sheets[firstSheetName]!;
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
  return { rows, rawData: rows };
}

function rowsToHtmlTable(title: string, rows: Array<Record<string, unknown>>): string {
  const flattened = rows.slice(0, 1500).map((r) => flattenRecord(r));
  const headers = Array.from(new Set(flattened.flatMap((r) => Object.keys(r))));
  if (headers.length === 0) {
    return `<h1>${escapeHtml(title)}</h1><p>No tabular rows found.</p>`;
  }
  const ths = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
  const trs = flattened
    .map(
      (row) =>
        `<tr>${headers.map((h) => `<td>${escapeHtml(String(row[h] ?? ""))}</td>`).join("")}</tr>`,
    )
    .join("");
  return `<h1>${escapeHtml(title)}</h1><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`;
}

async function buildImagesToPdf(
  images: ProcessorInputFile[],
  options: Record<string, unknown>,
): Promise<{ buffer: Buffer; pageCount: number }> {
  const pdfDoc = await PDFDocument.create();
  const pageSizeMode = String(options.pageSize || "fit");
  const margin = Math.max(0, Number(options.margin ?? 18));

  for (const imgFile of images) {
    const normalized = await normalizeImageInputForSharp(imgFile);
    const pngBytes = await sharp(normalized).rotate().png().toBuffer();
    const embedded = await pdfDoc.embedPng(pngBytes);

    let pageW = embedded.width + margin * 2;
    let pageH = embedded.height + margin * 2;
    if (pageSizeMode === "a4") {
      pageW = 595.28;
      pageH = 841.89;
    } else if (pageSizeMode === "letter") {
      pageW = 612;
      pageH = 792;
    }

    const page = pdfDoc.addPage([pageW, pageH]);
    const availW = Math.max(36, pageW - margin * 2);
    const availH = Math.max(36, pageH - margin * 2);
    const scale = Math.min(availW / embedded.width, availH / embedded.height);
    const drawW = embedded.width * scale;
    const drawH = embedded.height * scale;

    page.drawImage(embedded, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  return {
    buffer: Buffer.from(await pdfDoc.save()),
    pageCount: pdfDoc.getPageCount(),
  };
}

function resolveConversionTargetExt(
  toolSlug: string,
  options: Record<string, unknown>,
): string {
  let targetExt: string;
  if (toolSlug === "pdf-to-image") targetExt = String(options.format || "png").toLowerCase();
  else if (toolSlug === "pdf-to-word") targetExt = "docx";
  else if (toolSlug === "word-to-pdf" || toolSlug === "excel-to-pdf") targetExt = "pdf";
  else if (toolSlug === "pdf-to-excel") targetExt = String(options.format || "xlsx").toLowerCase();
  else if (toolSlug === "pdf-to-pptx") targetExt = "pptx";
  else if (toolSlug === "pdf-to-html") targetExt = String(options.format || "html").toLowerCase();
  else targetExt = String(options.targetFormat || options.format || "pdf").toLowerCase();

  if (targetExt === "jpeg") targetExt = "jpg";
  if (targetExt === "yml") targetExt = "yaml";
  return targetExt;
}

export async function executeConversionTool(
  ctx: ProcessorContext,
): Promise<ProcessorOutputArtifact> {
  const { toolSlug, inputs, options, onProgress } = ctx;
  const first = inputs[0];
  if (!first) {
    throw new ProcessingEngineError("At least one input file is required.", "MISSING_INPUT");
  }

  // Dedicated multi-image to PDF shortcut
  if (toolSlug === "image-to-pdf") {
    await onProgress(25, "Embedding images into PDF pages");
    const res = await buildImagesToPdf(inputs, options);
    return {
      fileName: sanitizeFilename(`${path.parse(first.safeName).name}.pdf`, "pdf"),
      extension: "pdf",
      mimeType: "application/pdf",
      buffer: res.buffer,
      pageCount: res.pageCount,
      summary: { sourceImages: inputs.length, pageCount: res.pageCount },
    };
  }

  const targetExt = resolveConversionTargetExt(toolSlug, options);

  // Batch multi-file universal-converter -> ZIP archive (unless merging multiple images into one PDF)
  if (toolSlug === "universal-converter" && inputs.length > 1) {
    const allImagesToPdf =
      targetExt === "pdf" &&
      inputs.every((item) => {
        const ext = item.extension.toLowerCase() === "yml" ? "yaml" : item.extension.toLowerCase();
        return findConversionPair(ext, "pdf")?.category === "image";
      });

    if (allImagesToPdf) {
      await onProgress(30, "Embedding images into PDF pages");
      const built = await buildImagesToPdf(inputs, options);
      const stem = path.parse(first.safeName).name;
      return {
        fileName: sanitizeFilename(`${stem}.pdf`, "pdf"),
        extension: "pdf",
        mimeType: "application/pdf",
        buffer: built.buffer,
        pageCount: built.pageCount,
        summary: { sourceImages: inputs.length, pageCount: built.pageCount },
      };
    }

    const zip = new JSZip();
    let totalOutBytes = 0;
    for (let i = 0; i < inputs.length; i++) {
      const item = inputs[i]!;
      const itemArtifact = await executeSingleConversion(ctx, item, targetExt);
      const entryName = sanitizeFilename(
        `${String(i + 1).padStart(2, "0")}-${itemArtifact.fileName}`,
        itemArtifact.extension,
      );
      zip.file(entryName, itemArtifact.buffer);
      totalOutBytes += itemArtifact.buffer.byteLength;
      await onProgress(
        15 + Math.round(((i + 1) / inputs.length) * 75),
        `Converted file ${i + 1}/${inputs.length}`,
      );
    }
    const zipBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    return {
      fileName: sanitizeFilename(`batch-converted-${targetExt}.zip`, "zip"),
      extension: "zip",
      mimeType: "application/zip",
      buffer: zipBuf,
      summary: { batchCount: inputs.length, targetFormat: targetExt, totalOutputBytes: totalOutBytes },
    };
  }

  return executeSingleConversion(ctx, first, targetExt);
}

async function executeSingleConversion(
  ctx: ProcessorContext,
  first: ProcessorInputFile,
  targetExt: string,
): Promise<ProcessorOutputArtifact> {
  const { inputs, options, onProgress, signal } = ctx;

  // Determine source format
  const srcExt = first.extension.toLowerCase() === "yml" ? "yaml" : first.extension.toLowerCase();

  const pair = findConversionPair(srcExt, targetExt);
  if (!pair) {
    throw new ProcessingEngineError(
      `Conversion from .${srcExt} to .${targetExt} is not supported.`,
      "UNSUPPORTED_CONVERSION_PAIR",
    );
  }

  const stem = path.parse(first.safeName).name;

  // ==================== 1. PDF SOURCE CONVERSIONS ====================
  if (srcExt === "pdf") {
    return withIsolatedTempDir(async (tempDir) => {
      const inputPath = path.join(tempDir, "source.pdf");
      await fs.writeFile(inputPath, first.buffer);

      if (["png", "jpg", "webp", "tiff", "svg"].includes(targetExt)) {
        await onProgress(25, `Rendering PDF pages to ${targetExt.toUpperCase()}`);
        const renderDir = path.join(tempDir, "rendered");
        const dpi = Number(options.dpi || 150);
        const pyFmt = targetExt === "svg" ? "svg" : targetExt === "jpg" ? "jpg" : "png";
        const res = await invokePythonEngine<{ files: string[]; pageCount: number }>({
          scriptName: "pdf_engine.py",
          tempDir,
          signal,
          spec: { operation: "render-pages", inputPath, outputDir: renderDir, format: pyFmt, dpi },
        });

        const convertedPages: Array<{ name: string; buf: Buffer }> = [];
        for (let i = 0; i < res.files.length; i++) {
          const rawBuf = await fs.readFile(res.files[i]!);
          if (targetExt === "webp" || targetExt === "tiff") {
            const encoded = await encodeSharpPipelineToFormat(sharp(rawBuf), targetExt, 86, false);
            convertedPages.push({
              name: `page-${String(i + 1).padStart(3, "0")}.${targetExt}`,
              buf: encoded.buffer,
            });
          } else {
            convertedPages.push({
              name: `page-${String(i + 1).padStart(3, "0")}.${targetExt}`,
              buf: rawBuf,
            });
          }
        }

        if (convertedPages.length === 1) {
          return {
            fileName: sanitizeFilename(`${stem}.${targetExt}`, targetExt),
            extension: targetExt,
            mimeType: canonicalMimeForExtension(targetExt),
            buffer: convertedPages[0]!.buf,
            pageCount: 1,
          };
        }

        const zip = new JSZip();
        for (const p of convertedPages) zip.file(p.name, p.buf);
        const zipBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
        return {
          fileName: sanitizeFilename(`${stem}-${targetExt}-pages.zip`, "zip"),
          extension: "zip",
          mimeType: "application/zip",
          buffer: zipBuf,
          pageCount: res.pageCount,
          summary: { pageCount: res.pageCount, pageFormat: targetExt },
        };
      }

      if (targetExt === "docx") {
        await onProgress(30, "Extracting structured blocks & tables into DOCX");
        const structPath = path.join(tempDir, "structured.json");
        await invokePythonEngine({
          scriptName: "pdf_engine.py",
          tempDir,
          signal,
          spec: { operation: "extract-content", mode: "structured", inputPath, outputPath: structPath },
        });
        const parsed = JSON.parse(await fs.readFile(structPath, "utf-8")) as {
          pages: Array<{ page: number; paragraphs: string[]; tables: string[][][] }>;
        };
        const extractedCharCount = parsed.pages.reduce(
          (sum, p) => sum + p.paragraphs.join(" ").trim().length,
          0,
        );
        const hasTables = parsed.pages.some((p) => (p.tables?.length ?? 0) > 0);
        const enableOcrFallback = options.enableOcrFallback !== false;

        if (extractedCharCount < 10 && !hasTables && enableOcrFallback) {
          await onProgress(45, "No selectable text detected — running OCR fallback");
          try {
            const ocrArtifact = await executeOcrTool({
              ...ctx,
              toolSlug: "ocr-extract",
              inputs: [first],
              options: {
                ...options,
                outputFormat: "docx",
                language: String(options.language || "eng"),
              },
            });
            return {
              fileName: sanitizeFilename(`${stem}.docx`, "docx"),
              extension: "docx",
              mimeType: canonicalMimeForExtension("docx"),
              buffer: ocrArtifact.buffer,
              pageCount: ocrArtifact.pageCount ?? parsed.pages.length,
              summary: {
                ...(ocrArtifact.summary ?? {}),
                ocrFallbackUsed: true,
              },
            };
          } catch (ocrErr) {
            const noticePages = [
              {
                paragraphs: [
                  "[No selectable text was detected in this PDF, and OCR fallback could not complete.]",
                  ocrErr instanceof Error ? `Details: ${ocrErr.message}` : "",
                ].filter(Boolean),
              },
            ];
            const docxBuf = await buildDocxFromTextAndTables(noticePages);
            return {
              fileName: sanitizeFilename(`${stem}.docx`, "docx"),
              extension: "docx",
              mimeType: canonicalMimeForExtension("docx"),
              buffer: docxBuf,
              pageCount: parsed.pages.length,
              summary: {
                ocrFallbackUsed: false,
                ocrFallbackError: ocrErr instanceof Error ? ocrErr.message : "OCR unavailable",
              },
            };
          }
        }

        const docxBuf = await buildDocxFromTextAndTables(parsed.pages);
        return {
          fileName: sanitizeFilename(`${stem}.docx`, "docx"),
          extension: "docx",
          mimeType: canonicalMimeForExtension("docx"),
          buffer: docxBuf,
          pageCount: parsed.pages.length,
          summary: { ocrFallbackUsed: false },
        };
      }

      if (targetExt === "xlsx" || targetExt === "csv") {
        await onProgress(30, "Extracting PDF tables");
        const tablesPath = path.join(tempDir, "tables.json");
        const res = await invokePythonEngine<{
          tablesCount: number;
          tables: Array<{ page: number; tableIndex: number; rows: string[][] }>;
        }>({
          scriptName: "pdf_engine.py",
          tempDir,
          signal,
          spec: { operation: "extract-content", mode: "tables", inputPath, outputPath: tablesPath },
        });

        if (targetExt === "csv") {
          const lines = res.tables.flatMap((t) =>
            t.rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")),
          );
          return {
            fileName: sanitizeFilename(`${stem}.csv`, "csv"),
            extension: "csv",
            mimeType: "text/csv",
            buffer: Buffer.from(lines.join("\n") || "No tables detected", "utf-8"),
            summary: { tablesCount: res.tablesCount },
          };
        }

        const wb = new ExcelJS.Workbook();
        if (res.tables.length === 0) {
          wb.addWorksheet("Extracted").addRow(["No tabular structures were detected in this PDF."]);
        } else {
          for (const tbl of res.tables) {
            const ws = wb.addWorksheet(`P${tbl.page}_T${tbl.tableIndex}`);
            for (const r of tbl.rows) ws.addRow(r);
          }
        }
        return {
          fileName: sanitizeFilename(`${stem}.xlsx`, "xlsx"),
          extension: "xlsx",
          mimeType: canonicalMimeForExtension("xlsx"),
          buffer: Buffer.from(await wb.xlsx.writeBuffer()),
          summary: { tablesCount: res.tablesCount },
        };
      }

      if (targetExt === "pptx") {
        await onProgress(30, "Rendering PDF pages onto PowerPoint slides");
        const renderDir = path.join(tempDir, "slides");
        const res = await invokePythonEngine<{ files: string[]; pageCount: number }>({
          scriptName: "pdf_engine.py",
          tempDir,
          signal,
          spec: { operation: "render-pages", inputPath, outputDir: renderDir, format: "png", dpi: 144 },
        });
        const pptx = new PptxGenJS();
        pptx.layout = "LAYOUT_WIDE";
        for (const imgPath of res.files) {
          const slide = pptx.addSlide();
          const b64 = (await fs.readFile(imgPath)).toString("base64");
          slide.addImage({
            data: `image/png;base64,${b64}`,
            x: 0.5,
            y: 0.25,
            w: 12.3,
            h: 7.0,
            sizing: { type: "contain", w: 12.3, h: 7.0 },
          });
        }
        const pptxBuf = (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
        return {
          fileName: sanitizeFilename(`${stem}.pptx`, "pptx"),
          extension: "pptx",
          mimeType: canonicalMimeForExtension("pptx"),
          buffer: Buffer.from(pptxBuf),
          pageCount: res.pageCount,
        };
      }

      if (targetExt === "html" || targetExt === "txt" || targetExt === "md") {
        await onProgress(30, `Converting PDF to ${targetExt.toUpperCase()}`);
        const outPath = path.join(tempDir, "out.raw");
        await invokePythonEngine({
          scriptName: "pdf_engine.py",
          tempDir,
          signal,
          spec: {
            operation: "extract-content",
            mode: targetExt === "html" ? "html" : "text",
            inputPath,
            outputPath: outPath,
          },
        });
        const raw = await fs.readFile(outPath, "utf-8");
        const finalContent =
          targetExt === "html"
            ? `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><title>${escapeHtml(stem)}</title></head><body>${sanitizeHtml(raw)}</body></html>`
            : raw;
        return {
          fileName: sanitizeFilename(`${stem}.${targetExt}`, targetExt),
          extension: targetExt,
          mimeType: canonicalMimeForExtension(targetExt),
          buffer: Buffer.from(finalContent, "utf-8"),
        };
      }

      throw new ProcessingEngineError(
        `Unsupported PDF conversion target: .${targetExt}`,
        "UNSUPPORTED_CONVERSION_PAIR",
      );
    });
  }

  // ==================== 2. CBZ -> PDF ====================
  if (srcExt === "cbz" && targetExt === "pdf") {
    await onProgress(25, "Unpacking CBZ comic pages into PDF");
    await inspectZipSafety(first.buffer);
    const zip = await JSZip.loadAsync(first.buffer);
    const imgEntries = Object.keys(zip.files)
      .filter((n) => !zip.files[n]!.dir && /\.(jpg|jpeg|png|webp)$/i.test(n))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (imgEntries.length === 0) {
      throw new ProcessingEngineError("CBZ archive contains no raster image pages.", "EMPTY_CBZ");
    }
    const pageInputs: ProcessorInputFile[] = [];
    for (const entryName of imgEntries) {
      const buf = await zip.file(entryName)!.async("nodebuffer");
      const ext = entryName.split(".").pop()!.toLowerCase();
      pageInputs.push({
        id: entryName,
        originalName: entryName,
        safeName: path.basename(entryName),
        extension: ext,
        mimeType: canonicalMimeForExtension(ext),
        buffer: buf,
      });
    }
    const built = await buildImagesToPdf(pageInputs, { pageSize: "fit", margin: 0 });
    return {
      fileName: sanitizeFilename(`${stem}.pdf`, "pdf"),
      extension: "pdf",
      mimeType: "application/pdf",
      buffer: built.buffer,
      pageCount: built.pageCount,
    };
  }

  // ==================== 3. IMAGE CONVERSIONS ====================
  if (pair.category === "image") {
    await onProgress(30, `Converting image .${srcExt} -> .${targetExt}`);
    if (targetExt === "pdf") {
      const built = await buildImagesToPdf(inputs, options);
      return {
        fileName: sanitizeFilename(`${stem}.pdf`, "pdf"),
        extension: "pdf",
        mimeType: "application/pdf",
        buffer: built.buffer,
        pageCount: built.pageCount,
      };
    }
    const normalized = await normalizeImageInputForSharp(first);
    const encoded = await encodeSharpPipelineToFormat(
      sharp(normalized, { animated: srcExt === "gif" }),
      targetExt,
      86,
      false,
    );
    return {
      fileName: sanitizeFilename(`${stem}.${encoded.ext}`, encoded.ext),
      extension: encoded.ext,
      mimeType: canonicalMimeForExtension(encoded.ext),
      buffer: encoded.buffer,
      width: encoded.width,
      height: encoded.height,
    };
  }

  // ==================== 4. ARCHIVE CONVERSIONS (ZIP <-> TAR <-> GZ) ====================
  if (pair.category === "archive") {
    await onProgress(30, `Repackaging archive .${srcExt} -> .${targetExt}`);
    return withIsolatedTempDir(async (tempDir) => {
      const extractDir = path.join(tempDir, "extracted");
      await fs.mkdir(extractDir, { recursive: true });

      if (srcExt === "zip") {
        await inspectZipSafety(first.buffer);
        const zip = await JSZip.loadAsync(first.buffer);
        for (const [name, entry] of Object.entries(zip.files)) {
          if (entry.dir) continue;
          const dstPath = path.join(extractDir, name);
          await fs.mkdir(path.dirname(dstPath), { recursive: true });
          await fs.writeFile(dstPath, await entry.async("nodebuffer"));
        }
      } else if (srcExt === "tar") {
        const tarPath = path.join(tempDir, "input.tar");
        await fs.writeFile(tarPath, first.buffer);
        await inspectTarSafety(tarPath, extractDir);
        const resolvedExtractDir = path.resolve(extractDir);
        let extractedEntries = 0;
        let extractedBytes = 0;
        await tar.x({
          file: tarPath,
          cwd: extractDir,
          preservePaths: false,
          filter: (p, entry) => {
            extractedEntries += 1;
            const entrySize = Number.isFinite(entry.size) && entry.size > 0 ? entry.size : 0;
            extractedBytes += entrySize;
            if (
              extractedEntries > MAX_TAR_ENTRIES ||
              extractedBytes > MAX_ARCHIVE_UNCOMPRESSED_BYTES
            ) {
              return false;
            }
            if (DISALLOWED_TAR_ENTRY_TYPES.has(entry.type)) {
              return false;
            }
            return isSafeTarEntryPath(p, resolvedExtractDir);
          },
        });
      } else if (srcExt === "gz") {
        const outFileName = path.basename(stem.replace(/\.tar$/i, "") || "payload.bin");
        await gunzipToFileWithLimit(
          first.buffer,
          path.join(extractDir, outFileName),
          MAX_ARCHIVE_UNCOMPRESSED_BYTES,
        );
      }

      if (targetExt === "zip") {
        const outZip = new JSZip();
        const walk = async (dir: string, relPrefix = ""): Promise<void> => {
          const entries = await fs.readdir(dir, { withFileTypes: true });
          for (const ent of entries) {
            const full = path.join(dir, ent.name);
            const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
            if (ent.isDirectory()) await walk(full, rel);
            else if (ent.isFile()) outZip.file(rel, await fs.readFile(full));
          }
        };
        await walk(extractDir);
        const buf = await outZip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
        return {
          fileName: sanitizeFilename(`${stem}.zip`, "zip"),
          extension: "zip",
          mimeType: "application/zip",
          buffer: buf,
        };
      }

      const outTarPath = path.join(tempDir, "output.tar");
      const topItems = await fs.readdir(extractDir);
      await tar.c({ file: outTarPath, cwd: extractDir }, topItems);
      const tarBuf = await fs.readFile(outTarPath);

      if (targetExt === "tar") {
        return {
          fileName: sanitizeFilename(`${stem}.tar`, "tar"),
          extension: "tar",
          mimeType: canonicalMimeForExtension("tar"),
          buffer: tarBuf,
        };
      }

      const gzBuf = await gzipAsync(tarBuf);
      return {
        fileName: sanitizeFilename(`${stem}.tar.gz`, "gz"),
        extension: "gz",
        mimeType: canonicalMimeForExtension("gz"),
        buffer: gzBuf,
      };
    });
  }

  // ==================== 5. DATA & SPREADSHEET CONVERSIONS ====================
  if (pair.category === "data" || ["xlsx", "xls", "ods"].includes(srcExt)) {
    await onProgress(30, `Transforming structured data .${srcExt} -> .${targetExt}`);
    const { rows, rawData } = parseStructuredDataToObjects(first);

    if (targetExt === "json") {
      return {
        fileName: sanitizeFilename(`${stem}.json`, "json"),
        extension: "json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(rawData, null, 2), "utf-8"),
      };
    }
    if (targetExt === "yaml") {
      return {
        fileName: sanitizeFilename(`${stem}.yaml`, "yaml"),
        extension: "yaml",
        mimeType: canonicalMimeForExtension("yaml"),
        buffer: Buffer.from(yaml.dump(rawData, { noRefs: true }), "utf-8"),
      };
    }
    if (targetExt === "xml") {
      const builder = new XMLBuilder({ format: true, ignoreAttributes: false });
      const xmlBody = builder.build({ dataset: { record: rows } });
      return {
        fileName: sanitizeFilename(`${stem}.xml`, "xml"),
        extension: "xml",
        mimeType: "application/xml",
        buffer: Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n${xmlBody}`, "utf-8"),
      };
    }
    if (targetExt === "csv" || targetExt === "tsv") {
      const flat = rows.map((r) => flattenRecord(r));
      const ws = XLSX.utils.json_to_sheet(flat);
      const outText = XLSX.utils.sheet_to_csv(ws, { FS: targetExt === "tsv" ? "\t" : "," });
      return {
        fileName: sanitizeFilename(`${stem}.${targetExt}`, targetExt),
        extension: targetExt,
        mimeType: canonicalMimeForExtension(targetExt),
        buffer: Buffer.from(outText, "utf-8"),
      };
    }
    if (targetExt === "xlsx") {
      const flat = rows.map((r) => flattenRecord(r));
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Data");
      const headers = Array.from(new Set(flat.flatMap((r) => Object.keys(r))));
      if (headers.length > 0) {
        ws.addRow(headers);
        for (const r of flat) {
          ws.addRow(headers.map((h) => r[h] ?? ""));
        }
      }
      return {
        fileName: sanitizeFilename(`${stem}.xlsx`, "xlsx"),
        extension: "xlsx",
        mimeType: canonicalMimeForExtension("xlsx"),
        buffer: Buffer.from(await wb.xlsx.writeBuffer()),
      };
    }
    if (targetExt === "html") {
      const tableHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><title>${escapeHtml(stem)}</title></head><body>${rowsToHtmlTable(stem, rows)}</body></html>`;
      return {
        fileName: sanitizeFilename(`${stem}.html`, "html"),
        extension: "html",
        mimeType: "text/html",
        buffer: Buffer.from(tableHtml, "utf-8"),
      };
    }
    if (targetExt === "pdf") {
      const rendered = await renderHtmlToPdfBuffer(rowsToHtmlTable(stem, rows), {
        orientation: String(options.orientation || "landscape"),
        signal,
      });
      return {
        fileName: sanitizeFilename(`${stem}.pdf`, "pdf"),
        extension: "pdf",
        mimeType: "application/pdf",
        buffer: rendered.buffer,
        pageCount: rendered.pageCount,
      };
    }
  }

  // ==================== 6. OFFICE & TEXT DOCUMENT CONVERSIONS ====================
  await onProgress(30, `Converting document .${srcExt} -> .${targetExt}`);
  const extracted = await extractTextOrHtmlFromDocument(first);

  if (targetExt === "pdf") {
    const rendered = await renderHtmlToPdfBuffer(extracted.html, {
      pageSize: String(options.pageSize || "a4"),
      signal,
    });
    return {
      fileName: sanitizeFilename(`${stem}.pdf`, "pdf"),
      extension: "pdf",
      mimeType: "application/pdf",
      buffer: rendered.buffer,
      pageCount: rendered.pageCount,
    };
  }
  if (targetExt === "txt") {
    return {
      fileName: sanitizeFilename(`${stem}.txt`, "txt"),
      extension: "txt",
      mimeType: "text/plain",
      buffer: Buffer.from(extracted.text, "utf-8"),
    };
  }
  if (targetExt === "md") {
    return {
      fileName: sanitizeFilename(`${stem}.md`, "md"),
      extension: "md",
      mimeType: "text/markdown",
      buffer: Buffer.from(extracted.text, "utf-8"),
    };
  }
  if (targetExt === "html") {
    const docHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><title>${escapeHtml(stem)}</title></head><body>${sanitizeHtml(extracted.html)}</body></html>`;
    return {
      fileName: sanitizeFilename(`${stem}.html`, "html"),
      extension: "html",
      mimeType: "text/html",
      buffer: Buffer.from(docHtml, "utf-8"),
    };
  }
  if (targetExt === "docx") {
    const paragraphs = extracted.text.split(/\r?\n+/).filter(Boolean);
    const docxBuf = await buildDocxFromTextAndTables([{ paragraphs }]);
    return {
      fileName: sanitizeFilename(`${stem}.docx`, "docx"),
      extension: "docx",
      mimeType: canonicalMimeForExtension("docx"),
      buffer: docxBuf,
    };
  }
  if (targetExt === "epub") {
    const epubBuf = await buildMinimalEpub(stem, extracted.html);
    return {
      fileName: sanitizeFilename(`${stem}.epub`, "epub"),
      extension: "epub",
      mimeType: canonicalMimeForExtension("epub"),
      buffer: epubBuf,
    };
  }

  throw new ProcessingEngineError(
    `No active conversion handler for .${srcExt} -> .${targetExt}.`,
    "UNSUPPORTED_CONVERSION_PAIR",
  );
}
