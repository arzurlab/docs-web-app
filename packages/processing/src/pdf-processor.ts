import fs from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import {
  LineCapStyle,
  PDFDocument,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import {
  PDF_EDITOR_FONT_OPTIONS_BY_VALUE,
  type PdfEditorFontFamily,
  type PdfEditorOverlayAction,
  type PdfEditorTextAlign,
} from "@ekasaar/shared";
import { canonicalMimeForExtension, sanitizeFilename } from "@ekasaar/validation";
import {
  ProcessingEngineError,
  invokePythonEngine,
  withIsolatedTempDir,
} from "./python-bridge";
import type { ProcessorContext, ProcessorOutputArtifact } from "./types";

function parseOptionalHexRgb(hexColor?: string): { r: number; g: number; b: number } | null {
  if (!hexColor) return null;
  const trimmed = hexColor.trim().toLowerCase();
  if (!trimmed || trimmed === "transparent" || trimmed === "none") return null;
  let clean = trimmed.replace(/^#/, "");
  if (clean.length === 3) {
    clean = `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`;
  }
  if (clean.length !== 6 || !/^[0-9a-f]{6}$/i.test(clean)) return null;
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  return {
    r: Number.isFinite(r) ? r : 0,
    g: Number.isFinite(g) ? g : 0,
    b: Number.isFinite(b) ? b : 0,
  };
}

function parseHexRgb(hexColor?: string, fallback = "#000000"): { r: number; g: number; b: number } {
  return parseOptionalHexRgb(hexColor) ?? parseOptionalHexRgb(fallback) ?? { r: 0, g: 0, b: 0 };
}

/**
 * Parses 1-based page range expressions like "1, 3-5, 8" into zero-based page indices.
 */
export function parsePageRanges(expr: string, totalPages: number): number[] {
  const trimmed = expr.trim();
  if (!trimmed || trimmed.toLowerCase() === "all") {
    return Array.from({ length: totalPages }, (_, i) => i);
  }
  const indices: number[] = [];
  const seen = new Set<number>();
  for (const token of trimmed.split(",")) {
    const part = token.trim();
    if (!part) continue;
    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    if (rangeMatch) {
      const start = Number.parseInt(rangeMatch[1]!, 10);
      const end = Number.parseInt(rangeMatch[2]!, 10);
      const lo = Math.max(1, Math.min(start, end));
      const hi = Math.min(totalPages, Math.max(start, end));
      for (let p = lo; p <= hi; p++) {
        if (!seen.has(p - 1)) {
          seen.add(p - 1);
          indices.push(p - 1);
        }
      }
    } else if (/^\d+$/.test(part)) {
      const p = Number.parseInt(part, 10);
      if (p >= 1 && p <= totalPages && !seen.has(p - 1)) {
        seen.add(p - 1);
        indices.push(p - 1);
      }
    }
  }
  if (indices.length === 0) {
    throw new ProcessingEngineError(
      `No valid pages matched "${expr}" in a ${totalPages}-page PDF.`,
      "INVALID_PAGE_RANGE",
    );
  }
  return indices;
}

export type { PdfEditorOverlayAction };

type FontVariantKey = `${PdfEditorFontFamily}:${0 | 1}:${0 | 1}`;
type FallbackFontGroup = "helvetica" | "times" | "courier";
type FallbackFontKey = `${FallbackFontGroup}:${0 | 1}:${0 | 1}`;

const FALLBACK_STANDARD_FONT_MAP: Record<FallbackFontKey, StandardFonts> = {
  "helvetica:0:0": StandardFonts.Helvetica,
  "helvetica:1:0": StandardFonts.HelveticaBold,
  "helvetica:0:1": StandardFonts.HelveticaOblique,
  "helvetica:1:1": StandardFonts.HelveticaBoldOblique,
  "times:0:0": StandardFonts.TimesRoman,
  "times:1:0": StandardFonts.TimesRomanBold,
  "times:0:1": StandardFonts.TimesRomanItalic,
  "times:1:1": StandardFonts.TimesRomanBoldItalic,
  "courier:0:0": StandardFonts.Courier,
  "courier:1:0": StandardFonts.CourierBold,
  "courier:0:1": StandardFonts.CourierOblique,
  "courier:1:1": StandardFonts.CourierBoldOblique,
};

const googleFontTtfCache = new Map<FontVariantKey, Uint8Array | null>();

interface ParsedFontFace {
  weight: number;
  italic: boolean;
  url: string;
}

function parseGoogleFontCssFaces(cssText: string): ParsedFontFace[] {
  const faces: ParsedFontFace[] = [];
  const blockRegex = /@font-face\s*\{([^}]+)\}/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(cssText)) !== null) {
    const block = match[1] ?? "";
    const urlMatch = /url\(\s*['"]?(https:\/\/fonts\.gstatic\.com\/[^'")\s]+)['"]?\s*\)/i.exec(block);
    if (!urlMatch?.[1]) continue;
    const styleMatch = /font-style\s*:\s*([a-z]+)/i.exec(block);
    const weightMatch = /font-weight\s*:\s*(\d{3})/i.exec(block);
    faces.push({
      weight: weightMatch?.[1] ? Number.parseInt(weightMatch[1], 10) : 400,
      italic: (styleMatch?.[1] ?? "").toLowerCase() === "italic",
      url: urlMatch[1],
    });
  }
  return faces;
}

async function fetchGoogleFontTtfBytes(
  family: PdfEditorFontFamily,
  bold: boolean,
  italic: boolean,
): Promise<Uint8Array | null> {
  const option = PDF_EDITOR_FONT_OPTIONS_BY_VALUE[family];
  if (!option?.googleFontSpec) return null;

  // Keep automated unit/integration tests deterministic and offline-safe unless opted in.
  if (process.env.VITEST === "true" && process.env.EKASAAR_FETCH_GOOGLE_FONTS_IN_TEST !== "true") {
    return null;
  }

  const key: FontVariantKey = `${family}:${bold ? 1 : 0}:${italic ? 1 : 0}`;
  if (googleFontTtfCache.has(key)) {
    return googleFontTtfCache.get(key) ?? null;
  }

  try {
    const cssRes = await fetch(
      `https://fonts.googleapis.com/css2?family=${option.googleFontSpec}`,
      {
        // Legacy UA instructs Google Fonts CSS2 to return TrueType (.ttf) URLs compatible with pdf-lib/fontkit.
        headers: { "User-Agent": "Mozilla/4.0 (compatible; MSIE 8.0; Windows NT 6.1)" },
        signal: AbortSignal.timeout(4000),
      },
    );
    if (!cssRes.ok) {
      googleFontTtfCache.set(key, null);
      return null;
    }

    const cssText = await cssRes.text();
    const faces = parseGoogleFontCssFaces(cssText);
    if (faces.length === 0) {
      googleFontTtfCache.set(key, null);
      return null;
    }

    const targetWeight = bold ? 700 : 400;
    const chosen =
      faces.find((f) => f.weight === targetWeight && f.italic === italic) ??
      faces.find((f) => f.weight === targetWeight && !f.italic) ??
      faces.find((f) => f.italic === italic) ??
      faces.find((f) => f.weight === 400 && !f.italic) ??
      faces[0]!;

    const fontRes = await fetch(chosen.url, { signal: AbortSignal.timeout(4000) });
    if (!fontRes.ok) {
      googleFontTtfCache.set(key, null);
      return null;
    }

    const bytes = new Uint8Array(await fontRes.arrayBuffer());
    if (bytes.byteLength < 64) {
      googleFontTtfCache.set(key, null);
      return null;
    }

    googleFontTtfCache.set(key, bytes);
    return bytes;
  } catch {
    return null;
  }
}

export function normalizeEditorFontFamily(family?: string): PdfEditorFontFamily {
  if (family && Object.prototype.hasOwnProperty.call(PDF_EDITOR_FONT_OPTIONS_BY_VALUE, family)) {
    return family as PdfEditorFontFamily;
  }
  return "helvetica";
}

function createLazyFontResolver(pdfDoc: PDFDocument) {
  const cache = new Map<FontVariantKey, PDFFont>();
  let fontkitRegistered = false;

  return async (
    family: PdfEditorFontFamily = "helvetica",
    bold = false,
    italic = false,
  ): Promise<PDFFont> => {
    const safeFamily = normalizeEditorFontFamily(family);
    const key: FontVariantKey = `${safeFamily}:${bold ? 1 : 0}:${italic ? 1 : 0}`;
    const cached = cache.get(key);
    if (cached) return cached;

    const ttfBytes = await fetchGoogleFontTtfBytes(safeFamily, bold, italic);
    if (ttfBytes) {
      try {
        if (!fontkitRegistered) {
          pdfDoc.registerFontkit(fontkit);
          fontkitRegistered = true;
        }
        const embeddedCustom = await pdfDoc.embedFont(ttfBytes, { subset: true });
        cache.set(key, embeddedCustom);
        return embeddedCustom;
      } catch {
        // Fall through to StandardFonts fallback below
      }
    }

    const fallbackGroup = PDF_EDITOR_FONT_OPTIONS_BY_VALUE[safeFamily].pdfFallback;
    const fallbackKey: FallbackFontKey = `${fallbackGroup}:${bold ? 1 : 0}:${italic ? 1 : 0}`;
    const embedded = await pdfDoc.embedFont(FALLBACK_STANDARD_FONT_MAP[fallbackKey]);
    cache.set(key, embedded);
    return embedded;
  };
}

const UNICODE_TO_WINANSI_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\r\n?/g, "\n"],
  [/\t/g, "    "],
  [/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, " "],
  [/[\u200B-\u200D\uFEFF]/g, ""],
  [/[\u2018\u2019\u201A\u2032]/g, "'"],
  [/[\u201C\u201D\u201E\u2033]/g, '"'],
  [/[\u2013\u2212]/g, "-"],
  [/\u2014/g, "--"],
  [/\u2026/g, "..."],
  [/[\u2022\u2023\u25E6\u25AA\u25CF\u25B8]/g, "*"],
  [/[\u00B7\u2219]/g, "."],
  [/\u2192/g, "->"],
  [/\u2190/g, "<-"],
  [/\u2194/g, "<->"],
  [/\u2264/g, "<="],
  [/\u2265/g, ">="],
  [/\u2260/g, "!="],
  [/[\u2713\u2714]/g, "[x]"],
  [/[\u2717\u2718]/g, "[ ]"],
];

/**
 * Normalizes common Unicode punctuation into WinAnsi-safe equivalents and strips/replaces
 * any remaining characters that StandardFonts cannot encode so pdf-lib drawText never throws.
 */
export function sanitizeWinAnsiText(rawText: string, font?: PDFFont): string {
  let text = rawText;
  for (const [pattern, replacement] of UNICODE_TO_WINANSI_REPLACEMENTS) {
    text = text.replace(pattern, replacement);
  }

  let out = "";
  for (const ch of text) {
    if (ch === "\n") {
      out += "\n";
      continue;
    }
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      continue;
    }
    if (font) {
      try {
        font.encodeText(ch);
        out += ch;
      } catch {
        out += "?";
      }
    } else if (code <= 0xff) {
      out += ch;
    } else {
      out += "?";
    }
  }
  return out;
}

function getPageVisibleBox(page: PDFPage): { x: number; y: number; width: number; height: number } {
  try {
    const crop = page.getCropBox();
    if (crop && crop.width > 0 && crop.height > 0) {
      return crop;
    }
  } catch {
    // fallback to MediaBox
  }
  try {
    const media = page.getMediaBox();
    if (media && media.width > 0 && media.height > 0) {
      return media;
    }
  } catch {
    // fallback to page size
  }
  const size = page.getSize();
  return { x: 0, y: 0, width: size.width, height: size.height };
}

function measureTextWidthWithSpacing(
  text: string,
  font: PDFFont,
  fontSize: number,
  letterSpacing = 0,
): number {
  const base = font.widthOfTextAtSize(text, fontSize);
  if (!letterSpacing || text.length <= 1) return base;
  return Math.max(0, base + letterSpacing * (text.length - 1));
}

function wrapMultilineText(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth?: number,
  letterSpacing = 0,
): string[] {
  const paragraphs = text.split("\n");
  if (!maxWidth || maxWidth <= 0) {
    return paragraphs;
  }

  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para) {
      lines.push("");
      continue;
    }
    const words = para.split(" ");
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (measureTextWidthWithSpacing(candidate, font, fontSize, letterSpacing) <= maxWidth) {
        current = candidate;
      } else {
        if (current) {
          lines.push(current);
          current = "";
        }
        if (measureTextWidthWithSpacing(word, font, fontSize, letterSpacing) <= maxWidth) {
          current = word;
        } else {
          // Break an overlong word by character
          let chunk = "";
          for (const ch of word) {
            const nextChunk = chunk + ch;
            if (chunk && measureTextWidthWithSpacing(nextChunk, font, fontSize, letterSpacing) > maxWidth) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk = nextChunk;
            }
          }
          current = chunk;
        }
      }
    }
    lines.push(current);
  }
  return lines;
}

function drawMultilineTextBlock(params: {
  page: PDFPage;
  text: string;
  font: PDFFont;
  fontSize: number;
  x: number;
  firstBaselineY: number;
  maxWidth?: number;
  align?: PdfEditorTextAlign;
  lineHeightMultiplier?: number;
  color: { r: number; g: number; b: number };
  opacity: number;
  underline?: boolean;
  strikethrough?: boolean;
  uppercase?: boolean;
  letterSpacing?: number;
}): { lineCount: number; totalHeight: number } {
  const {
    page,
    text,
    font,
    fontSize,
    x,
    firstBaselineY,
    maxWidth,
    align = "left",
    lineHeightMultiplier = 1.2,
    color,
    opacity,
    underline = false,
    strikethrough = false,
    uppercase = false,
    letterSpacing = 0,
  } = params;

  const transformedText = uppercase ? text.toUpperCase() : text;
  const safeText = sanitizeWinAnsiText(transformedText, font);
  const lines = wrapMultilineText(safeText, font, fontSize, maxWidth, letterSpacing);
  const lineStep = fontSize * (lineHeightMultiplier > 0 ? lineHeightMultiplier : 1.2);
  const decorationThickness = Math.max(0.6, fontSize * 0.06);

  lines.forEach((line, idx) => {
    if (!line) return;
    const lineWidth = measureTextWidthWithSpacing(line, font, fontSize, letterSpacing);
    let lineX = x;
    if (maxWidth && maxWidth > 0) {
      if (align === "center") {
        lineX = x + Math.max(0, (maxWidth - lineWidth) / 2);
      } else if (align === "right") {
        lineX = x + Math.max(0, maxWidth - lineWidth);
      }
    }
    const baselineY = firstBaselineY - idx * lineStep;
    if (letterSpacing > 0) {
      let cursorX = lineX;
      for (const ch of line) {
        page.drawText(ch, {
          x: cursorX,
          y: baselineY,
          size: fontSize,
          font,
          color: rgb(color.r, color.g, color.b),
          opacity,
        });
        cursorX += font.widthOfTextAtSize(ch, fontSize) + letterSpacing;
      }
    } else {
      page.drawText(line, {
        x: lineX,
        y: baselineY,
        size: fontSize,
        font,
        color: rgb(color.r, color.g, color.b),
        opacity,
      });
    }

    if (underline) {
      const uy = baselineY - fontSize * 0.14;
      page.drawLine({
        start: { x: lineX, y: uy },
        end: { x: lineX + lineWidth, y: uy },
        thickness: decorationThickness,
        color: rgb(color.r, color.g, color.b),
        opacity,
      });
    }
    if (strikethrough) {
      const sy = baselineY + fontSize * 0.3;
      page.drawLine({
        start: { x: lineX, y: sy },
        end: { x: lineX + lineWidth, y: sy },
        thickness: decorationThickness,
        color: rgb(color.r, color.g, color.b),
        opacity,
      });
    }
  });

  return {
    lineCount: lines.length,
    totalHeight: lines.length * lineStep,
  };
}

async function applyOverlayActionsToPdf(
  pdfDoc: PDFDocument,
  actions: PdfEditorOverlayAction[],
): Promise<void> {
  const getFont = createLazyFontResolver(pdfDoc);
  const pages = pdfDoc.getPages();
  if (pages.length === 0) return;

  for (const act of actions) {
    const pageIdx = Math.max(0, Math.min(pages.length - 1, (act.page || 1) - 1));
    const page: PDFPage = pages[pageIdx]!;
    const box = getPageVisibleBox(page);
    const useTopOrigin = act.topOrigin !== false;

    const toPdfX = (localX: number) => box.x + localX;
    const toPdfPointY = (localY: number) =>
      useTopOrigin ? box.y + box.height - localY : box.y + localY;
    const toPdfRectY = (localY: number, height: number) =>
      useTopOrigin ? box.y + box.height - localY - height : box.y + localY;

    const opacity =
      typeof act.opacity === "number" ? Math.max(0.05, Math.min(1, act.opacity)) : 1;
    const defaultColor = parseHexRgb(act.color, "#111827");
    const strokeWidth = typeof act.strokeWidth === "number" ? Math.max(0, act.strokeWidth) : 2;
    const pdfX = toPdfX(act.x);

    if (act.maskRect && act.maskRect.width > 0 && act.maskRect.height > 0) {
      const pad = 0.75;
      const maskX = toPdfX(act.maskRect.x);
      const maskY = toPdfRectY(act.maskRect.y, act.maskRect.height);
      const maskColor = parseOptionalHexRgb(act.maskRect.fillColor) ?? { r: 1, g: 1, b: 1 };
      page.drawRectangle({
        x: maskX - pad,
        y: maskY - pad,
        width: act.maskRect.width + pad * 2,
        height: act.maskRect.height + pad * 2,
        color: rgb(maskColor.r, maskColor.g, maskColor.b),
        opacity: 1,
      });
    }

    if (act.type === "text-edit") {
      const fSize = Math.max(4, act.fontSize ?? 12);
      const font = await getFont(act.fontFamily, act.bold, act.italic);
      const ascent = font.heightAtSize(fSize, { descender: false }) || fSize * 0.82;
      const w = Math.max(12, act.width ?? 140);
      const h = Math.max(fSize * 1.15, act.height ?? fSize * 1.3);
      const rectY = toPdfRectY(act.y, h);
      const maskColor = parseOptionalHexRgb(act.fillColor) ?? { r: 1, g: 1, b: 1 };
      const borderRgb = parseOptionalHexRgb(act.strokeColor);
      const pad = 1;

      // Opaque mask rectangle covering original text stream
      page.drawRectangle({
        x: pdfX - pad,
        y: rectY - pad,
        width: w + pad * 2,
        height: h + pad * 2,
        color: rgb(maskColor.r, maskColor.g, maskColor.b),
        borderColor: borderRgb ? rgb(borderRgb.r, borderRgb.g, borderRgb.b) : undefined,
        borderWidth: borderRgb ? strokeWidth : 0,
        opacity: 1,
      });

      if (act.text && act.text.length > 0) {
        const firstBaselineY = useTopOrigin
          ? box.y + box.height - act.y - ascent
          : box.y + act.y + Math.max(0, h - ascent);
        drawMultilineTextBlock({
          page,
          text: act.text,
          font,
          fontSize: fSize,
          x: pdfX,
          firstBaselineY,
          maxWidth: w,
          align: act.align,
          lineHeightMultiplier: act.lineHeight,
          color: defaultColor,
          opacity,
          underline: act.underline,
          strikethrough: act.strikethrough,
          uppercase: act.uppercase,
          letterSpacing: act.letterSpacing,
        });
      }
    } else if (act.type === "whiteout") {
      const w = Math.max(4, act.width ?? 120);
      const h = Math.max(4, act.height ?? 24);
      const rectY = toPdfRectY(act.y, h);
      const fillRgb =
        parseOptionalHexRgb(act.fillColor) ??
        parseOptionalHexRgb(act.color) ?? { r: 1, g: 1, b: 1 };
      const borderRgb = parseOptionalHexRgb(act.strokeColor);
      page.drawRectangle({
        x: pdfX,
        y: rectY,
        width: w,
        height: h,
        color: rgb(fillRgb.r, fillRgb.g, fillRgb.b),
        borderColor: borderRgb ? rgb(borderRgb.r, borderRgb.g, borderRgb.b) : undefined,
        borderWidth: borderRgb ? strokeWidth : 0,
        opacity,
      });
    } else if (act.type === "text") {
      const fSize = Math.max(4, act.fontSize ?? 14);
      const font = await getFont(act.fontFamily, act.bold, act.italic);
      const ascent = font.heightAtSize(fSize, { descender: false }) || fSize * 0.82;
      const textContent = act.text ?? "";
      const fillRgb = parseOptionalHexRgb(act.fillColor);
      const borderRgb = parseOptionalHexRgb(act.strokeColor);

      if ((fillRgb || borderRgb) && (act.width || act.height)) {
        const boxW = Math.max(24, act.width ?? 140);
        const boxH = Math.max(fSize * 1.25, act.height ?? fSize * 1.4);
        const rectY = toPdfRectY(act.y, boxH);
        page.drawRectangle({
          x: pdfX,
          y: rectY,
          width: boxW,
          height: boxH,
          color: fillRgb ? rgb(fillRgb.r, fillRgb.g, fillRgb.b) : undefined,
          borderColor: borderRgb ? rgb(borderRgb.r, borderRgb.g, borderRgb.b) : undefined,
          borderWidth: borderRgb ? strokeWidth : 0,
          opacity,
        });
      }

      if (textContent.length > 0) {
        const firstBaselineY = useTopOrigin
          ? box.y + box.height - act.y - ascent
          : box.y + act.y;
        drawMultilineTextBlock({
          page,
          text: textContent,
          font,
          fontSize: fSize,
          x: pdfX,
          firstBaselineY,
          maxWidth: act.width,
          align: act.align,
          lineHeightMultiplier: act.lineHeight,
          color: defaultColor,
          opacity,
          underline: act.underline,
          strikethrough: act.strikethrough,
          uppercase: act.uppercase,
          letterSpacing: act.letterSpacing,
        });
      }
    } else if (act.type === "comment") {
      const fSize = Math.max(6, act.fontSize ?? 11);
      const font = await getFont(act.fontFamily, act.bold, act.italic);
      const ascent = font.heightAtSize(fSize, { descender: false }) || fSize * 0.82;
      const noteText = sanitizeWinAnsiText(act.text || "Comment", font);
      const pad = 6;
      const w = Math.max(120, act.width ?? 180);
      const wrapped = wrapMultilineText(noteText, font, fSize, w - pad * 2);
      const lineStep = fSize * (act.lineHeight ?? 1.25);
      const computedH = Math.max(fSize + pad * 2, wrapped.length * lineStep + pad * 2);
      const h = Math.max(computedH, act.height ?? computedH);
      const rectY = toPdfRectY(act.y, h);
      const fillRgb = parseOptionalHexRgb(act.fillColor) ?? parseHexRgb("#fef3c7");
      const borderRgb = parseOptionalHexRgb(act.strokeColor) ?? parseHexRgb("#eab308");
      const noteOpacity = typeof act.opacity === "number" ? opacity : 0.94;

      page.drawRectangle({
        x: pdfX,
        y: rectY,
        width: w,
        height: h,
        color: rgb(fillRgb.r, fillRgb.g, fillRgb.b),
        borderColor: rgb(borderRgb.r, borderRgb.g, borderRgb.b),
        borderWidth: typeof act.strokeWidth === "number" ? strokeWidth : 1,
        opacity: noteOpacity,
      });

      const firstBaselineY = rectY + h - pad - ascent;
      drawMultilineTextBlock({
        page,
        text: noteText,
        font,
        fontSize: fSize,
        x: pdfX + pad,
        firstBaselineY,
        maxWidth: w - pad * 2,
        align: act.align,
        lineHeightMultiplier: act.lineHeight ?? 1.25,
        color: defaultColor,
        opacity: noteOpacity,
        underline: act.underline,
        strikethrough: act.strikethrough,
        uppercase: act.uppercase,
        letterSpacing: act.letterSpacing,
      });
    } else if (act.type === "stamp") {
      const fSize = Math.max(8, act.fontSize ?? 14);
      const font = await getFont(act.fontFamily ?? "helvetica", act.bold ?? true, act.italic);
      const label = sanitizeWinAnsiText((act.text || "APPROVED").toUpperCase(), font);
      const textWidth = font.widthOfTextAtSize(label, fSize);
      const textHeight = font.heightAtSize(fSize, { descender: false }) || fSize * 0.8;
      const stampColor = parseOptionalHexRgb(act.strokeColor) ?? parseHexRgb(act.color, "#dc2626");
      const fillRgb = parseOptionalHexRgb(act.fillColor);
      const stampW = Math.max(act.width ?? 0, textWidth + 24, 100);
      const stampH = Math.max(act.height ?? 0, fSize + 18, 32);
      const sy = toPdfRectY(act.y, stampH);
      const stampOpacity = typeof act.opacity === "number" ? opacity : 0.9;

      page.drawRectangle({
        x: pdfX,
        y: sy,
        width: stampW,
        height: stampH,
        color: fillRgb ? rgb(fillRgb.r, fillRgb.g, fillRgb.b) : undefined,
        borderColor: rgb(stampColor.r, stampColor.g, stampColor.b),
        borderWidth: strokeWidth || 2,
        opacity: stampOpacity,
      });
      page.drawText(label, {
        x: pdfX + Math.max(8, (stampW - textWidth) / 2),
        y: sy + Math.max(4, (stampH - textHeight) / 2),
        size: fSize,
        font,
        color: rgb(stampColor.r, stampColor.g, stampColor.b),
        opacity: stampOpacity,
      });
    } else if (act.type === "rect") {
      const w = Math.max(2, act.width ?? 120);
      const h = Math.max(2, act.height ?? 60);
      const rectY = toPdfRectY(act.y, h);
      const fillRgb = parseOptionalHexRgb(act.fillColor);
      const explicitStroke = parseOptionalHexRgb(act.strokeColor);
      const strokeRgb =
        explicitStroke ??
        (act.strokeColor === "none" || act.strokeColor === "transparent"
          ? null
          : fillRgb
            ? null
            : defaultColor);

      page.drawRectangle({
        x: pdfX,
        y: rectY,
        width: w,
        height: h,
        color: fillRgb ? rgb(fillRgb.r, fillRgb.g, fillRgb.b) : undefined,
        borderColor: strokeRgb ? rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b) : undefined,
        borderWidth: strokeRgb ? strokeWidth : 0,
        opacity,
      });
    } else if (act.type === "ellipse") {
      const w = Math.max(2, act.width ?? 120);
      const h = Math.max(2, act.height ?? 60);
      const rectY = toPdfRectY(act.y, h);
      const fillRgb = parseOptionalHexRgb(act.fillColor);
      const explicitStroke = parseOptionalHexRgb(act.strokeColor);
      const strokeRgb =
        explicitStroke ??
        (act.strokeColor === "none" || act.strokeColor === "transparent"
          ? null
          : fillRgb
            ? null
            : defaultColor);

      page.drawEllipse({
        x: pdfX + w / 2,
        y: rectY + h / 2,
        xScale: w / 2,
        yScale: h / 2,
        color: fillRgb ? rgb(fillRgb.r, fillRgb.g, fillRgb.b) : undefined,
        borderColor: strokeRgb ? rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b) : undefined,
        borderWidth: strokeRgb ? strokeWidth : 0,
        opacity,
      });
    } else if (act.type === "line" || act.type === "arrow") {
      const startX = pdfX;
      const startY = toPdfPointY(act.y);
      const endLocalX = typeof act.x2 === "number" ? act.x2 : act.x + (act.width ?? 120);
      const endLocalY = typeof act.y2 === "number" ? act.y2 : act.y + (act.height ?? 0);
      const endX = toPdfX(endLocalX);
      const endY = toPdfPointY(endLocalY);
      const strokeRgb = parseOptionalHexRgb(act.strokeColor) ?? defaultColor;
      const thickness = strokeWidth > 0 ? strokeWidth : 2;

      page.drawLine({
        start: { x: startX, y: startY },
        end: { x: endX, y: endY },
        thickness,
        color: rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b),
        opacity,
        lineCap: LineCapStyle.Round,
      });

      if (act.type === "arrow") {
        const dx = endX - startX;
        const dy = endY - startY;
        const len = Math.hypot(dx, dy);
        if (len > 1) {
          const angle = Math.atan2(dy, dx);
          const headLen = Math.min(len * 0.45, Math.max(8, thickness * 4.2));
          const spread = Math.PI / 6; // 30 degrees
          const leftWing = {
            x: endX - headLen * Math.cos(angle - spread),
            y: endY - headLen * Math.sin(angle - spread),
          };
          const rightWing = {
            x: endX - headLen * Math.cos(angle + spread),
            y: endY - headLen * Math.sin(angle + spread),
          };
          page.drawLine({
            start: { x: endX, y: endY },
            end: leftWing,
            thickness,
            color: rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b),
            opacity,
            lineCap: LineCapStyle.Round,
          });
          page.drawLine({
            start: { x: endX, y: endY },
            end: rightWing,
            thickness,
            color: rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b),
            opacity,
            lineCap: LineCapStyle.Round,
          });
        }
      }
    } else if (act.type === "highlight") {
      const w = Math.max(4, act.width ?? 140);
      const h = Math.max(4, act.height ?? 18);
      const rectY = toPdfRectY(act.y, h);
      const hlColor = parseOptionalHexRgb(act.fillColor) ?? parseHexRgb(act.color, "#fde047");
      const hlOpacity = typeof act.opacity === "number" ? opacity : 0.35;
      page.drawRectangle({
        x: pdfX,
        y: rectY,
        width: w,
        height: h,
        color: rgb(hlColor.r, hlColor.g, hlColor.b),
        opacity: hlOpacity,
      });
    } else if (act.type === "underline" || act.type === "strikethrough") {
      const w = Math.max(4, act.width ?? 140);
      const h = Math.max(4, act.height ?? 16);
      const lineY = useTopOrigin
        ? box.y + box.height - act.y - (act.type === "strikethrough" ? h / 2 : h)
        : box.y + act.y + (act.type === "strikethrough" ? h / 2 : 0);
      const strokeRgb = parseOptionalHexRgb(act.strokeColor) ?? defaultColor;
      page.drawLine({
        start: { x: pdfX, y: lineY },
        end: { x: pdfX + w, y: lineY },
        thickness: strokeWidth > 0 ? strokeWidth : 1.8,
        color: rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b),
        opacity,
        lineCap: LineCapStyle.Round,
      });
    } else if (act.type === "freehand" && Array.isArray(act.points) && act.points.length >= 2) {
      const strokeRgb = parseOptionalHexRgb(act.strokeColor) ?? defaultColor;
      const thickness = typeof act.strokeWidth === "number" && act.strokeWidth > 0 ? act.strokeWidth : 2.2;
      for (let i = 1; i < act.points.length; i++) {
        const p0 = act.points[i - 1]!;
        const p1 = act.points[i]!;
        page.drawLine({
          start: { x: toPdfX(p0.x), y: toPdfPointY(p0.y) },
          end: { x: toPdfX(p1.x), y: toPdfPointY(p1.y) },
          thickness,
          color: rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b),
          opacity,
          lineCap: LineCapStyle.Round,
        });
      }
    } else if ((act.type === "image" || act.type === "signature") && act.imageDataUrl) {
      const match = /^data:image\/(png|jpeg|jpg);base64,(.+)$/i.exec(act.imageDataUrl);
      if (match) {
        const imgBytes = Buffer.from(match[2]!, "base64");
        const embedded =
          match[1]!.toLowerCase() === "png"
            ? await pdfDoc.embedPng(imgBytes)
            : await pdfDoc.embedJpg(imgBytes);
        const w = Math.min(box.width, Math.max(4, act.width ?? 160));
        const h = Math.min(box.height, Math.max(4, act.height ?? 64));
        const rectY = toPdfRectY(act.y, h);
        const clampedX = Math.max(box.x, Math.min(box.x + box.width - w, pdfX));
        const clampedY = Math.max(box.y, Math.min(box.y + box.height - h, rectY));
        page.drawImage(embedded, {
          x: clampedX,
          y: clampedY,
          width: w,
          height: h,
          opacity,
        });
      }
    }
  }
}

export async function executePdfTool(ctx: ProcessorContext): Promise<ProcessorOutputArtifact> {
  const { toolSlug, inputs, options, onProgress, signal } = ctx;
  const first = inputs[0];
  if (!first) {
    throw new ProcessingEngineError("At least one PDF input file is required.", "MISSING_INPUT");
  }

  // 1. MERGE PDF
  if (toolSlug === "merge-pdf") {
    if (inputs.length < 2) {
      throw new ProcessingEngineError("Merge PDF requires at least 2 PDF files.", "MIN_FILES_2");
    }
    await onProgress(15, "Loading PDF documents");
    const merged = await PDFDocument.create();
    for (let i = 0; i < inputs.length; i++) {
      const srcDoc = await PDFDocument.load(inputs[i]!.buffer, { ignoreEncryption: false });
      const copiedPages = await merged.copyPages(srcDoc, srcDoc.getPageIndices());
      for (const page of copiedPages) {
        merged.addPage(page);
      }
      await onProgress(15 + Math.round(((i + 1) / inputs.length) * 70), `Merged file ${i + 1}/${inputs.length}`);
    }
    const outBytes = await merged.save();
    const requestedName = String(options.outputFileName || "merged.pdf");
    return {
      fileName: sanitizeFilename(requestedName.endsWith(".pdf") ? requestedName : `${requestedName}.pdf`, "pdf"),
      extension: "pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(outBytes),
      pageCount: merged.getPageCount(),
      summary: { mergedFiles: inputs.length, totalPages: merged.getPageCount() },
    };
  }

  // 2. SPLIT PDF
  if (toolSlug === "split-pdf") {
    await onProgress(15, "Reading source PDF");
    const srcDoc = await PDFDocument.load(first.buffer);
    const totalPages = srcDoc.getPageCount();
    const mode = String(options.mode || "ranges");

    const groups: number[][] = [];
    if (mode === "burst") {
      for (let i = 0; i < totalPages; i++) groups.push([i]);
    } else if (mode === "chunks") {
      const size = Math.max(1, Number(options.chunkSize || 2));
      for (let i = 0; i < totalPages; i += size) {
        const chunk: number[] = [];
        for (let j = i; j < Math.min(totalPages, i + size); j++) chunk.push(j);
        groups.push(chunk);
      }
    } else {
      const rawRanges = String(options.ranges || "1");
      const groupSeparator = rawRanges.includes(";") ? ";" : ",";
      for (const segment of rawRanges.split(groupSeparator)) {
        const trimmed = segment.trim();
        if (!trimmed) continue;
        groups.push(parsePageRanges(trimmed, totalPages));
      }
    }

    if (groups.length === 1) {
      const outDoc = await PDFDocument.create();
      const copied = await outDoc.copyPages(srcDoc, groups[0]!);
      for (const p of copied) outDoc.addPage(p);
      const bytes = await outDoc.save();
      return {
        fileName: sanitizeFilename(`split-${first.safeName}`, "pdf"),
        extension: "pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from(bytes),
        pageCount: outDoc.getPageCount(),
        summary: { parts: 1, pageCount: outDoc.getPageCount() },
      };
    }

    const zip = new JSZip();
    for (let idx = 0; idx < groups.length; idx++) {
      const partDoc = await PDFDocument.create();
      const copied = await partDoc.copyPages(srcDoc, groups[idx]!);
      for (const p of copied) partDoc.addPage(p);
      const partBytes = await partDoc.save();
      zip.file(`part-${String(idx + 1).padStart(3, "0")}.pdf`, partBytes);
      await onProgress(20 + Math.round(((idx + 1) / groups.length) * 65), `Created split part ${idx + 1}/${groups.length}`);
    }
    const zipBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    return {
      fileName: sanitizeFilename(`${path.parse(first.safeName).name}-split.zip`, "zip"),
      extension: "zip",
      mimeType: "application/zip",
      buffer: zipBuf,
      summary: { parts: groups.length, sourcePages: totalPages },
    };
  }

  // 3. EXTRACT PDF PAGES
  if (toolSlug === "extract-pdf-pages") {
    await onProgress(20, "Extracting selected pages");
    const srcDoc = await PDFDocument.load(first.buffer);
    const selected = parsePageRanges(String(options.pages || "1"), srcDoc.getPageCount());
    const outDoc = await PDFDocument.create();
    const copied = await outDoc.copyPages(srcDoc, selected);
    for (const p of copied) outDoc.addPage(p);
    const bytes = await outDoc.save();
    return {
      fileName: sanitizeFilename(`extracted-${first.safeName}`, "pdf"),
      extension: "pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(bytes),
      pageCount: outDoc.getPageCount(),
      summary: { extractedPages: selected.map((i) => i + 1) },
    };
  }

  // 4. DELETE PDF PAGES
  if (toolSlug === "delete-pdf-pages") {
    await onProgress(20, "Removing selected pages");
    const srcDoc = await PDFDocument.load(first.buffer);
    const total = srcDoc.getPageCount();
    const toRemove = new Set(parsePageRanges(String(options.pages || "1"), total));
    const remaining = Array.from({ length: total }, (_, i) => i).filter((i) => !toRemove.has(i));
    if (remaining.length === 0) {
      throw new ProcessingEngineError(
        "Cannot delete every page of a PDF document.",
        "CANNOT_DELETE_ALL_PAGES",
      );
    }
    const outDoc = await PDFDocument.create();
    const copied = await outDoc.copyPages(srcDoc, remaining);
    for (const p of copied) outDoc.addPage(p);
    const bytes = await outDoc.save();
    return {
      fileName: sanitizeFilename(`trimmed-${first.safeName}`, "pdf"),
      extension: "pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(bytes),
      pageCount: outDoc.getPageCount(),
      summary: { removedCount: toRemove.size, remainingPages: remaining.length },
    };
  }

  // 5. ORGANIZE PDF (Reorder, Duplicate, Insert Blank, Rotate)
  if (toolSlug === "organize-pdf") {
    await onProgress(20, "Organizing PDF page sequence");
    const srcDoc = await PDFDocument.load(first.buffer);
    const total = srcDoc.getPageCount();
    const defaultPageSize = srcDoc.getPage(0).getSize();
    const seqRaw = String(options.pageOrder || "").trim();
    const rotDeg = Number(options.rotateDegrees || 0);

    const outDoc = await PDFDocument.create();
    const tokens = seqRaw
      ? seqRaw.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean)
      : Array.from({ length: total }, (_, i) => String(i + 1));

    const appendSourcePage = async (oneBasedPage: number) => {
      const idx = oneBasedPage - 1;
      if (idx < 0 || idx >= total) {
        throw new ProcessingEngineError(
          `Page ${oneBasedPage} is out of range (1..${total}).`,
          "INVALID_PAGE",
        );
      }
      const [copied] = await outDoc.copyPages(srcDoc, [idx]);
      if (copied) {
        if (rotDeg) {
          const currentRot = copied.getRotation().angle;
          copied.setRotation(degrees((currentRot + rotDeg) % 360));
        }
        outDoc.addPage(copied);
      }
    };

    for (const tok of tokens) {
      if (tok === "blank") {
        const blankPage = outDoc.addPage([defaultPageSize.width, defaultPageSize.height]);
        if (rotDeg) blankPage.setRotation(degrees(rotDeg));
      } else if (/^\d+$/.test(tok)) {
        await appendSourcePage(Number.parseInt(tok, 10));
      } else {
        const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(tok);
        if (!rangeMatch) {
          throw new ProcessingEngineError(
            `Invalid page token "${tok}". Use page numbers, ranges (e.g. 1-3), or "blank".`,
            "INVALID_PAGE",
          );
        }
        const start = Number.parseInt(rangeMatch[1]!, 10);
        const end = Number.parseInt(rangeMatch[2]!, 10);
        if (start < 1 || start > total || end < 1 || end > total) {
          throw new ProcessingEngineError(
            `Page range "${tok}" is out of range (1..${total}).`,
            "INVALID_PAGE",
          );
        }
        const step = start <= end ? 1 : -1;
        for (let p = start; step > 0 ? p <= end : p >= end; p += step) {
          await appendSourcePage(p);
        }
      }
    }

    if (outDoc.getPageCount() === 0) {
      throw new ProcessingEngineError(
        "No valid pages resulted from the requested page order.",
        "INVALID_PAGE",
      );
    }

    const bytes = await outDoc.save();
    return {
      fileName: sanitizeFilename(`organized-${first.safeName}`, "pdf"),
      extension: "pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(bytes),
      pageCount: outDoc.getPageCount(),
      summary: { finalPageCount: outDoc.getPageCount() },
    };
  }

  // 6. ROTATE PDF
  if (toolSlug === "rotate-pdf") {
    const angle = Number(options.angle || 90);
    const pagesSpec = String(options.pages || "").trim();
    const pageRotationsRaw =
      options.pageRotations &&
      typeof options.pageRotations === "object" &&
      !Array.isArray(options.pageRotations)
        ? (options.pageRotations as Record<string, unknown>)
        : null;
    const hasPerPageRotations =
      pageRotationsRaw !== null && Object.keys(pageRotationsRaw).length > 0;

    const rotateSinglePdf = async (file: typeof first) => {
      const doc = await PDFDocument.load(file.buffer);
      const pages = doc.getPages();
      let rotatedPages = 0;

      if (hasPerPageRotations && pageRotationsRaw) {
        pages.forEach((p, idx) => {
          const delta = Number(pageRotationsRaw[String(idx + 1)] || 0);
          if (Number.isFinite(delta) && delta % 360 !== 0) {
            const current = p.getRotation().angle;
            p.setRotation(degrees((current + delta) % 360));
            rotatedPages += 1;
          }
        });
      } else {
        const targets = pagesSpec
          ? new Set(parsePageRanges(pagesSpec, doc.getPageCount()))
          : null;

        pages.forEach((p, idx) => {
          if (!targets || targets.has(idx)) {
            const current = p.getRotation().angle;
            p.setRotation(degrees((current + angle) % 360));
          }
        });
        rotatedPages = targets ? targets.size : pages.length;
      }

      const bytes = await doc.save();
      return {
        buffer: Buffer.from(bytes),
        pageCount: doc.getPageCount(),
        rotatedPages,
      };
    };

    if (inputs.length === 1) {
      await onProgress(20, "Rotating PDF pages");
      const rotated = await rotateSinglePdf(first);
      return {
        fileName: sanitizeFilename(`rotated-${first.safeName}`, "pdf"),
        extension: "pdf",
        mimeType: "application/pdf",
        buffer: rotated.buffer,
        pageCount: rotated.pageCount,
        summary: { angle, rotatedPages: rotated.rotatedPages },
      };
    }

    // Batch rotate multiple PDFs -> ZIP archive
    const zip = new JSZip();
    let totalPages = 0;
    let totalRotatedPages = 0;
    for (let i = 0; i < inputs.length; i++) {
      const item = inputs[i]!;
      const rotated = await rotateSinglePdf(item);
      const entryName = sanitizeFilename(
        `${String(i + 1).padStart(2, "0")}-rotated-${item.safeName}`,
        "pdf",
      );
      zip.file(entryName, rotated.buffer);
      totalPages += rotated.pageCount;
      totalRotatedPages += rotated.rotatedPages;
      await onProgress(
        15 + Math.round(((i + 1) / inputs.length) * 75),
        `Rotated PDF ${i + 1}/${inputs.length}`,
      );
    }
    const zipBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    return {
      fileName: sanitizeFilename("batch-rotated-pdfs.zip", "zip"),
      extension: "zip",
      mimeType: "application/zip",
      buffer: zipBuf,
      pageCount: totalPages,
      summary: { angle, batchCount: inputs.length, rotatedPages: totalRotatedPages },
    };
  }

  // 7. CROP PDF
  if (toolSlug === "crop-pdf") {
    await onProgress(20, "Cropping PDF page margins");
    const doc = await PDFDocument.load(first.buffer);
    const top = Math.max(0, Number(options.top || 0));
    const right = Math.max(0, Number(options.right || 0));
    const bottom = Math.max(0, Number(options.bottom || 0));
    const left = Math.max(0, Number(options.left || 0));

    for (const page of doc.getPages()) {
      const { width, height } = page.getSize();
      const newW = Math.max(36, width - left - right);
      const newH = Math.max(36, height - top - bottom);
      page.setCropBox(left, bottom, newW, newH);
      page.setMediaBox(left, bottom, newW, newH);
    }
    const bytes = await doc.save();
    return {
      fileName: sanitizeFilename(`cropped-${first.safeName}`, "pdf"),
      extension: "pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(bytes),
      pageCount: doc.getPageCount(),
    };
  }

  // 8. PAGE NUMBERS & HEADERS/FOOTERS
  if (toolSlug === "page-numbers-pdf" || toolSlug === "header-footer-pdf") {
    await onProgress(20, "Stamping pagination and headers");
    const doc = await PDFDocument.load(first.buffer);
    const getFont = createLazyFontResolver(doc);
    const fontFamily = normalizeEditorFontFamily(
      typeof options.fontFamily === "string" ? options.fontFamily : undefined,
    );
    const bold = Boolean(options.bold);
    const italic = Boolean(options.italic);
    const font = await getFont(fontFamily, bold, italic);
    const pages = doc.getPages();
    const total = pages.length;
    const fontSize = Math.max(6, Math.min(36, Number(options.fontSize || 10)));
    const opacity = Math.max(0.05, Math.min(1, Number(options.opacity ?? 1)));
    const defaultColorHex = toolSlug === "page-numbers-pdf" ? "#333d4d" : "#404759";
    const textRgb = parseHexRgb(
      typeof options.color === "string" ? options.color : defaultColorHex,
      defaultColorHex,
    );

    pages.forEach((page, idx) => {
      const pageNum = idx + 1;
      const { width, height } = page.getSize();

      if (toolSlug === "page-numbers-pdf") {
        const startFrom = Number(options.startFromPage || 1);
        if (pageNum < startFrom) return;
        const tpl = String(options.format || "Page {n} of {total}");
        const text = sanitizeWinAnsiText(
          tpl.replace(/\{n\}/g, String(pageNum)).replace(/\{total\}/g, String(total)),
          font,
        );
        const textWidth = font.widthOfTextAtSize(text, fontSize);
        const pos = String(options.position || "bottom-center");
        const y = pos.startsWith("top-") ? height - 28 : 20;
        const x = pos.endsWith("-left")
          ? 32
          : pos.endsWith("-right")
            ? Math.max(24, width - textWidth - 32)
            : Math.max(24, (width - textWidth) / 2);
        page.drawText(text, {
          x,
          y,
          size: fontSize,
          font,
          color: rgb(textRgb.r, textRgb.g, textRgb.b),
          opacity,
        });
      } else {
        const hdr = sanitizeWinAnsiText(
          String(options.headerText || "")
            .replace(/\{n\}/g, String(pageNum))
            .replace(/\{total\}/g, String(total)),
          font,
        );
        const ftr = sanitizeWinAnsiText(
          String(options.footerText || "")
            .replace(/\{n\}/g, String(pageNum))
            .replace(/\{total\}/g, String(total)),
          font,
        );

        if (hdr.trim()) {
          const hw = font.widthOfTextAtSize(hdr, fontSize);
          page.drawText(hdr, {
            x: Math.max(24, (width - hw) / 2),
            y: height - 28,
            size: fontSize,
            font,
            color: rgb(textRgb.r, textRgb.g, textRgb.b),
            opacity,
          });
        }
        if (ftr.trim()) {
          const fw = font.widthOfTextAtSize(ftr, fontSize);
          page.drawText(ftr, {
            x: Math.max(24, (width - fw) / 2),
            y: 20,
            size: fontSize,
            font,
            color: rgb(textRgb.r, textRgb.g, textRgb.b),
            opacity,
          });
        }
      }
    });

    const bytes = await doc.save();
    return {
      fileName: sanitizeFilename(`numbered-${first.safeName}`, "pdf"),
      extension: "pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(bytes),
      pageCount: total,
    };
  }

  // 9. WATERMARK PDF
  if (toolSlug === "watermark-pdf") {
    await onProgress(25, "Applying PDF watermark");
    const doc = await PDFDocument.load(first.buffer);
    const getFont = createLazyFontResolver(doc);
    const fontFamily = normalizeEditorFontFamily(
      typeof options.fontFamily === "string" ? options.fontFamily : undefined,
    );
    const bold = options.bold !== undefined ? Boolean(options.bold) : true;
    const italic = Boolean(options.italic);
    const font = await getFont(fontFamily, bold, italic);
    const text = sanitizeWinAnsiText(String(options.text || "CONFIDENTIAL"), font);
    const opacity = Math.max(0.05, Math.min(1, Number(options.opacity ?? 0.22)));
    const fontSize = Math.max(12, Math.min(140, Number(options.fontSize ?? 48)));
    const rotation = Number(options.rotation ?? 35);
    const { r, g, b } = parseHexRgb(String(options.color || "#dc2626"));

    for (const page of doc.getPages()) {
      const { width, height } = page.getSize();
      const tw = font.widthOfTextAtSize(text, fontSize);
      page.drawText(text, {
        x: Math.max(24, (width - tw) / 2),
        y: height / 2,
        size: fontSize,
        font,
        color: rgb(r, g, b),
        opacity,
        rotate: degrees(rotation),
      });
    }
    const bytes = await doc.save();
    return {
      fileName: sanitizeFilename(`watermarked-${first.safeName}`, "pdf"),
      extension: "pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(bytes),
      pageCount: doc.getPageCount(),
    };
  }

  // 10. EDIT PDF / SIGN PDF (Overlay actions)
  if (toolSlug === "edit-pdf" || toolSlug === "sign-pdf") {
    await onProgress(25, "Applying annotations and overlays");
    const doc = await PDFDocument.load(first.buffer);
    const rawOverlays = Array.isArray(options.overlays)
      ? (options.overlays as PdfEditorOverlayAction[])
      : [];
    await applyOverlayActionsToPdf(doc, rawOverlays);
    const bytes = await doc.save();
    return {
      fileName: sanitizeFilename(
        `${toolSlug === "sign-pdf" ? "signed" : "edited"}-${first.safeName}`,
        "pdf",
      ),
      extension: "pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(bytes),
      pageCount: doc.getPageCount(),
      summary: { appliedOverlays: rawOverlays.length },
    };
  }

  // 11. PDF FORMS (Fill existing & create new AcroForm fields + optional flatten)
  if (toolSlug === "pdf-forms") {
    await onProgress(25, "Processing AcroForm fields");
    const doc = await PDFDocument.load(first.buffer);
    const form = doc.getForm();
    const pages = doc.getPages();

    // Create new fields if requested
    const createFields = Array.isArray(options.createFields)
      ? (options.createFields as Array<{
          type: "text" | "checkbox" | "dropdown" | "radio" | "date";
          name: string;
          page?: number;
          x: number;
          y: number;
          width?: number;
          height?: number;
          options?: string[];
          defaultValue?: string | boolean;
        }>)
      : [];

    for (const def of createFields) {
      const page = pages[Math.max(0, Math.min(pages.length - 1, (def.page || 1) - 1))]!;
      const w = def.width ?? 160;
      const h = def.height ?? 22;
      if (def.type === "checkbox") {
        const cb = form.createCheckBox(def.name);
        cb.addToPage(page, { x: def.x, y: def.y, width: 18, height: 18 });
        if (def.defaultValue === true) cb.check();
      } else if (def.type === "dropdown") {
        const dd = form.createDropdown(def.name);
        const choices = def.options?.length ? def.options : ["Option 1", "Option 2"];
        dd.addOptions(choices);
        dd.addToPage(page, { x: def.x, y: def.y, width: w, height: h });
        if (typeof def.defaultValue === "string") dd.select(def.defaultValue);
      } else if (def.type === "radio") {
        const rg = form.createRadioGroup(def.name);
        const choices = def.options?.length ? def.options : ["Yes", "No"];
        choices.forEach((choice, idx) => {
          rg.addOptionToPage(choice, page, { x: def.x + idx * 70, y: def.y, width: 16, height: 16 });
        });
        if (typeof def.defaultValue === "string") rg.select(def.defaultValue);
      } else {
        const tf = form.createTextField(def.name);
        tf.addToPage(page, { x: def.x, y: def.y, width: w, height: h });
        if (typeof def.defaultValue === "string") tf.setText(def.defaultValue);
      }
    }

    // Fill existing fields from `values` object or `fieldsJson`
    let valuesMap: Record<string, unknown> = {};
    if (options.values && typeof options.values === "object") {
      valuesMap = options.values as Record<string, unknown>;
    } else if (typeof options.fieldsJson === "string" && options.fieldsJson.trim()) {
      try {
        valuesMap = JSON.parse(options.fieldsJson) as Record<string, unknown>;
      } catch {
        throw new ProcessingEngineError("Invalid JSON in fieldsJson option.", "INVALID_FORM_JSON");
      }
    }

    for (const [fieldName, rawVal] of Object.entries(valuesMap)) {
      try {
        const field = form.getFieldMaybe(fieldName);
        if (!field) continue;
        const ctorName = field.constructor.name;
        if (ctorName === "PDFCheckBox") {
          const cb = form.getCheckBox(fieldName);
          if (rawVal === true || rawVal === "true" || rawVal === "on") cb.check();
          else cb.uncheck();
        } else if (ctorName === "PDFDropdown") {
          form.getDropdown(fieldName).select(String(rawVal));
        } else if (ctorName === "PDFRadioGroup") {
          form.getRadioGroup(fieldName).select(String(rawVal));
        } else {
          form.getTextField(fieldName).setText(String(rawVal ?? ""));
        }
      } catch {
        continue;
      }
    }

    if (options.flatten === true) {
      form.flatten();
    }

    const bytes = await doc.save();
    return {
      fileName: sanitizeFilename(`form-${first.safeName}`, "pdf"),
      extension: "pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(bytes),
      pageCount: doc.getPageCount(),
      summary: {
        createdFields: createFields.length,
        filledKeys: Object.keys(valuesMap).length,
        flattened: Boolean(options.flatten),
      },
    };
  }

  // 12. PYTHON PYMUPDF / PDFPLUMBER NATIVE OPERATIONS
  return withIsolatedTempDir(async (tempDir) => {
    const inputPath = path.join(tempDir, "input.pdf");
    await fs.writeFile(inputPath, first.buffer);

    if (toolSlug === "compress-pdf") {
      const level = String(options.level || "recommended");
      if (inputs.length === 1) {
        await onProgress(25, "Optimizing PDF streams and embedded images");
        const outputPath = path.join(tempDir, "compressed.pdf");
        const res = await invokePythonEngine<{ pageCount: number; level: string }>({
          scriptName: "pdf_engine.py",
          tempDir,
          signal,
          spec: {
            operation: "compress",
            inputPath,
            outputPath,
            level,
          },
        });
        const outBuf = await fs.readFile(outputPath);
        return {
          fileName: sanitizeFilename(`compressed-${first.safeName}`, "pdf"),
          extension: "pdf",
          mimeType: "application/pdf",
          buffer: outBuf,
          pageCount: res.pageCount,
          summary: {
            originalBytes: first.buffer.byteLength,
            compressedBytes: outBuf.byteLength,
            savedPercent: Math.max(
              0,
              Math.round((1 - outBuf.byteLength / Math.max(1, first.buffer.byteLength)) * 100),
            ),
          },
        };
      }

      // Batch compress multiple PDFs -> ZIP archive
      const zip = new JSZip();
      let totalPages = 0;
      let totalOriginalBytes = 0;
      let totalCompressedBytes = 0;
      for (let i = 0; i < inputs.length; i++) {
        const item = inputs[i]!;
        const itemInPath = path.join(tempDir, `input-${i}.pdf`);
        const itemOutPath = path.join(tempDir, `compressed-${i}.pdf`);
        await fs.writeFile(itemInPath, item.buffer);
        const res = await invokePythonEngine<{ pageCount: number; level: string }>({
          scriptName: "pdf_engine.py",
          tempDir,
          signal,
          spec: {
            operation: "compress",
            inputPath: itemInPath,
            outputPath: itemOutPath,
            level,
          },
        });
        const outBuf = await fs.readFile(itemOutPath);
        const entryName = sanitizeFilename(
          `${String(i + 1).padStart(2, "0")}-compressed-${item.safeName}`,
          "pdf",
        );
        zip.file(entryName, outBuf);
        totalPages += res.pageCount;
        totalOriginalBytes += item.buffer.byteLength;
        totalCompressedBytes += outBuf.byteLength;
        await onProgress(
          15 + Math.round(((i + 1) / inputs.length) * 75),
          `Compressed PDF ${i + 1}/${inputs.length}`,
        );
      }
      const zipBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
      return {
        fileName: sanitizeFilename("batch-compressed-pdfs.zip", "zip"),
        extension: "zip",
        mimeType: "application/zip",
        buffer: zipBuf,
        pageCount: totalPages,
        summary: {
          batchCount: inputs.length,
          originalBytes: totalOriginalBytes,
          compressedBytes: totalCompressedBytes,
          savedPercent: Math.max(
            0,
            Math.round((1 - totalCompressedBytes / Math.max(1, totalOriginalBytes)) * 100),
          ),
        },
      };
    }

    if (toolSlug === "protect-pdf") {
      await onProgress(25, "Encrypting PDF with AES-256");
      const outputPath = path.join(tempDir, "protected.pdf");
      const res = await invokePythonEngine<{ pageCount: number }>({
        scriptName: "pdf_engine.py",
        tempDir,
        signal,
        spec: {
          operation: "protect",
          inputPath,
          outputPath,
          userPassword: String(options.userPassword || ""),
          ownerPassword: String(options.ownerPassword || ""),
          allowPrinting: options.allowPrinting !== false,
          allowCopying: Boolean(options.allowCopying),
          allowModifying: Boolean(options.allowModifying),
        },
      });
      const outBuf = await fs.readFile(outputPath);
      return {
        fileName: sanitizeFilename(`protected-${first.safeName}`, "pdf"),
        extension: "pdf",
        mimeType: "application/pdf",
        buffer: outBuf,
        pageCount: res.pageCount,
        summary: { encryption: "AES-256" },
      };
    }

    if (toolSlug === "unlock-pdf") {
      await onProgress(25, "Authenticating and decrypting PDF");
      const outputPath = path.join(tempDir, "unlocked.pdf");
      const res = await invokePythonEngine<{ pageCount: number }>({
        scriptName: "pdf_engine.py",
        tempDir,
        signal,
        spec: {
          operation: "unlock",
          inputPath,
          outputPath,
          password: String(options.password || ""),
        },
      });
      const outBuf = await fs.readFile(outputPath);
      return {
        fileName: sanitizeFilename(`unlocked-${first.safeName}`, "pdf"),
        extension: "pdf",
        mimeType: "application/pdf",
        buffer: outBuf,
        pageCount: res.pageCount,
      };
    }

    if (toolSlug === "redact-pdf") {
      await onProgress(25, "Permanently scrubbing underlying PDF streams");
      const outputPath = path.join(tempDir, "redacted.pdf");
      const rawTerms = String(options.searchTerms || "")
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      let boxes: unknown[] = [];
      if (Array.isArray(options.boxes)) {
        boxes = options.boxes;
      } else if (typeof options.boxesJson === "string" && options.boxesJson.trim()) {
        try {
          const parsed = JSON.parse(options.boxesJson) as unknown;
          if (!Array.isArray(parsed)) {
            throw new ProcessingEngineError(
              "boxesJson must be a JSON array of redaction boxes.",
              "INVALID_REDACT_BOXES",
            );
          }
          boxes = parsed;
        } catch (err) {
          if (err instanceof ProcessingEngineError) throw err;
          throw new ProcessingEngineError(
            "Invalid JSON in boxesJson option.",
            "INVALID_REDACT_BOXES",
          );
        }
      }
      const res = await invokePythonEngine<{ pageCount: number; redactedRegions: number }>({
        scriptName: "pdf_engine.py",
        tempDir,
        signal,
        spec: {
          operation: "redact",
          inputPath,
          outputPath,
          terms: rawTerms,
          boxes,
          fillColor: String(options.fillColor || "#000000"),
        },
      });
      const outBuf = await fs.readFile(outputPath);
      return {
        fileName: sanitizeFilename(`redacted-${first.safeName}`, "pdf"),
        extension: "pdf",
        mimeType: "application/pdf",
        buffer: outBuf,
        pageCount: res.pageCount,
        summary: { redactedRegions: res.redactedRegions },
      };
    }

    if (toolSlug === "remove-pdf-metadata") {
      await onProgress(25, "Sanitizing Info & XMP metadata");
      const outputPath = path.join(tempDir, "clean-metadata.pdf");
      const res = await invokePythonEngine<{ pageCount: number }>({
        scriptName: "pdf_engine.py",
        tempDir,
        signal,
        spec: { operation: "strip-metadata", inputPath, outputPath },
      });
      const outBuf = await fs.readFile(outputPath);
      return {
        fileName: sanitizeFilename(`clean-${first.safeName}`, "pdf"),
        extension: "pdf",
        mimeType: "application/pdf",
        buffer: outBuf,
        pageCount: res.pageCount,
      };
    }

    if (toolSlug === "flatten-pdf") {
      await onProgress(25, "Flattening interactive annotations and forms");
      const outputPath = path.join(tempDir, "flattened.pdf");
      const res = await invokePythonEngine<{ pageCount: number }>({
        scriptName: "pdf_engine.py",
        tempDir,
        signal,
        spec: { operation: "flatten", inputPath, outputPath },
      });
      const outBuf = await fs.readFile(outputPath);
      return {
        fileName: sanitizeFilename(`flattened-${first.safeName}`, "pdf"),
        extension: "pdf",
        mimeType: "application/pdf",
        buffer: outBuf,
        pageCount: res.pageCount,
      };
    }

    if (toolSlug === "repair-pdf") {
      await onProgress(25, "Reconstructing PDF cross-reference tables");
      const outputPath = path.join(tempDir, "repaired.pdf");
      const res = await invokePythonEngine<{ pageCount: number }>({
        scriptName: "pdf_engine.py",
        tempDir,
        signal,
        spec: { operation: "repair", inputPath, outputPath },
      });
      const outBuf = await fs.readFile(outputPath);
      return {
        fileName: sanitizeFilename(`repaired-${first.safeName}`, "pdf"),
        extension: "pdf",
        mimeType: "application/pdf",
        buffer: outBuf,
        pageCount: res.pageCount,
      };
    }

    if (toolSlug === "analyze-pdf" || toolSlug === "verify-pdf-signature") {
      await onProgress(30, "Inspecting PDF structure, metadata, and signature dictionaries");
      const outputPath = path.join(tempDir, "analysis.json");
      const res = await invokePythonEngine<Record<string, unknown>>({
        scriptName: "pdf_engine.py",
        tempDir,
        signal,
        spec: { operation: "analyze", inputPath, outputPath },
      });
      const outBuf = await fs.readFile(outputPath);
      return {
        fileName: sanitizeFilename(`${path.parse(first.safeName).name}-analysis.json`, "json"),
        extension: "json",
        mimeType: "application/json",
        buffer: outBuf,
        pageCount: Number(res.pageCount || 0),
        summary: res,
      };
    }

    if (toolSlug === "compare-pdf") {
      if (inputs.length < 2) {
        throw new ProcessingEngineError(
          "Compare Two PDFs requires uploading two PDF files.",
          "MIN_FILES_2",
        );
      }
      await onProgress(25, "Comparing PDF versions page-by-page");
      const inputPathB = path.join(tempDir, "input-b.pdf");
      await fs.writeFile(inputPathB, inputs[1]!.buffer);
      const outFmt = String(options.outputFormat || "html") === "json" ? "json" : "html";
      const outputPath = path.join(tempDir, `comparison.${outFmt}`);
      const res = await invokePythonEngine<Record<string, unknown>>({
        scriptName: "pdf_engine.py",
        tempDir,
        signal,
        spec: {
          operation: "compare",
          inputPathA: inputPath,
          inputPathB,
          outputPath,
          outputFormat: outFmt,
        },
      });
      const outBuf = await fs.readFile(outputPath);
      return {
        fileName: sanitizeFilename(`pdf-comparison.${outFmt}`, outFmt),
        extension: outFmt,
        mimeType: canonicalMimeForExtension(outFmt),
        buffer: outBuf,
        summary: res,
      };
    }

    if (toolSlug === "extract-pdf-text") {
      await onProgress(30, "Extracting reading-order text");
      const outputPath = path.join(tempDir, "extracted.txt");
      const res = await invokePythonEngine<{ pageCount: number; charCount: number }>({
        scriptName: "pdf_engine.py",
        tempDir,
        signal,
        spec: { operation: "extract-content", mode: "text", inputPath, outputPath },
      });
      const outBuf = await fs.readFile(outputPath);
      return {
        fileName: sanitizeFilename(`${path.parse(first.safeName).name}.txt`, "txt"),
        extension: "txt",
        mimeType: "text/plain",
        buffer: outBuf,
        pageCount: res.pageCount,
        summary: { charCount: res.charCount },
      };
    }

    if (toolSlug === "extract-pdf-images") {
      await onProgress(30, "Extracting embedded raster XObjects");
      const imgDir = path.join(tempDir, "images");
      const res = await invokePythonEngine<{ files: string[]; extractedCount: number }>({
        scriptName: "pdf_engine.py",
        tempDir,
        signal,
        spec: { operation: "extract-content", mode: "images", inputPath, outputDir: imgDir },
      });
      const zip = new JSZip();
      if (res.files.length === 0) {
        zip.file("README.txt", "No embedded raster XObject images were found in this PDF.");
      } else {
        for (const f of res.files) {
          zip.file(path.basename(f), await fs.readFile(f));
        }
      }
      const zipBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
      return {
        fileName: sanitizeFilename(`${path.parse(first.safeName).name}-images.zip`, "zip"),
        extension: "zip",
        mimeType: "application/zip",
        buffer: zipBuf,
        summary: { extractedImages: res.extractedCount },
      };
    }

    if (toolSlug === "extract-pdf-tables") {
      await onProgress(30, "Detecting and extracting tables");
      const jsonPath = path.join(tempDir, "tables.json");
      const res = await invokePythonEngine<{
        tablesCount: number;
        tables: Array<{ page: number; tableIndex: number; rows: string[][] }>;
      }>({
        scriptName: "pdf_engine.py",
        tempDir,
        signal,
        spec: { operation: "extract-content", mode: "tables", inputPath, outputPath: jsonPath },
      });

      const fmt = String(options.format || "csv").toLowerCase();
      if (fmt === "json") {
        return {
          fileName: sanitizeFilename(`${path.parse(first.safeName).name}-tables.json`, "json"),
          extension: "json",
          mimeType: "application/json",
          buffer: await fs.readFile(jsonPath),
          summary: { tablesCount: res.tablesCount },
        };
      }

      if (fmt === "xlsx") {
        const workbook = new ExcelJS.Workbook();
        if (res.tables.length === 0) {
          const sheet = workbook.addWorksheet("No Tables Found");
          sheet.addRow(["No structured tables were detected in this PDF."]);
        } else {
          for (const tbl of res.tables) {
            const sheet = workbook.addWorksheet(`P${tbl.page}_Table${tbl.tableIndex}`);
            for (const row of tbl.rows) sheet.addRow(row);
          }
        }
        const xlsxBuf = Buffer.from(await workbook.xlsx.writeBuffer());
        return {
          fileName: sanitizeFilename(`${path.parse(first.safeName).name}-tables.xlsx`, "xlsx"),
          extension: "xlsx",
          mimeType: canonicalMimeForExtension("xlsx"),
          buffer: xlsxBuf,
          summary: { tablesCount: res.tablesCount },
        };
      }

      // Default CSV
      const csvLines: string[] = [];
      for (const tbl of res.tables) {
        csvLines.push(`# Page ${tbl.page} - Table ${tbl.tableIndex}`);
        for (const row of tbl.rows) {
          csvLines.push(
            row.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(","),
          );
        }
        csvLines.push("");
      }
      const csvText = csvLines.join("\n") || "No tables detected";
      return {
        fileName: sanitizeFilename(`${path.parse(first.safeName).name}-tables.csv`, "csv"),
        extension: "csv",
        mimeType: "text/csv",
        buffer: Buffer.from(csvText, "utf-8"),
        summary: { tablesCount: res.tablesCount },
      };
    }

    throw new ProcessingEngineError(`Unsupported PDF tool: ${toolSlug}`, "UNSUPPORTED_TOOL");
  });
}
