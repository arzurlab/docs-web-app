import type { DetectedTextBlock, PdfEditorFontFamily } from "./types";

interface PdfJsTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  fontName?: string;
  hasEOL?: boolean;
}

interface PdfJsTextStyle {
  fontFamily?: string;
}

interface PdfJsTextContent {
  items: Array<PdfJsTextItem | Record<string, unknown>>;
  styles?: Record<string, PdfJsTextStyle>;
}

export interface PdfJsViewport {
  width: number;
  height: number;
  transform: number[];
  convertToViewportRectangle?: (rect: number[]) => number[];
}

export interface PdfJsOperatorList {
  fnArray: number[];
  argsArray: unknown[];
}

export interface PdfJsPageLike {
  getViewport: (params: { scale: number }) => PdfJsViewport;
  getTextContent: () => Promise<PdfJsTextContent>;
  getOperatorList?: () => Promise<PdfJsOperatorList>;
  render: (params: {
    canvasContext: CanvasRenderingContext2D;
    viewport: PdfJsViewport;
    canvas?: HTMLCanvasElement;
  }) => { promise: Promise<void>; cancel?: () => void };
}

interface RawRun {
  x: number;
  y: number;
  baselineY: number;
  width: number;
  height: number;
  fontSize: number;
  text: string;
  fontFamily: PdfEditorFontFamily;
  bold: boolean;
  italic: boolean;
}

function multiplyTransform(m1: number[], m2: number[]): number[] {
  return [
    m1[0]! * m2[0]! + m1[2]! * m2[1]!,
    m1[1]! * m2[0]! + m1[3]! * m2[1]!,
    m1[0]! * m2[2]! + m1[2]! * m2[3]!,
    m1[1]! * m2[2]! + m1[3]! * m2[3]!,
    m1[0]! * m2[4]! + m1[2]! * m2[5]! + m1[4]!,
    m1[1]! * m2[4]! + m1[3]! * m2[5]! + m1[5]!,
  ];
}

export function inferFontStyle(
  fontName?: string,
  styleFamily?: string,
): { fontFamily: PdfEditorFontFamily; bold: boolean; italic: boolean } {
  const combined = `${fontName ?? ""} ${styleFamily ?? ""}`.toLowerCase();

  let fontFamily: PdfEditorFontFamily = "helvetica";
  if (combined.includes("jetbrains")) {
    fontFamily = "jetbrains-mono";
  } else if (combined.includes("fira code") || combined.includes("firacode")) {
    fontFamily = "fira-code";
  } else if (
    combined.includes("courier") ||
    combined.includes("mono") ||
    combined.includes("consolas") ||
    combined.includes("menlo") ||
    combined.includes("monaco")
  ) {
    fontFamily = "courier";
  } else if (combined.includes("kantumruy")) {
    fontFamily = "kantumruy-pro";
  } else if (combined.includes("battambang")) {
    fontFamily = "battambang";
  } else if (combined.includes("khmer")) {
    fontFamily = "noto-sans-khmer";
  } else if (combined.includes("dancing script") || combined.includes("dancingscript")) {
    fontFamily = "dancing-script";
  } else if (combined.includes("pacifico")) {
    fontFamily = "pacifico";
  } else if (combined.includes("oswald")) {
    fontFamily = "oswald";
  } else if (combined.includes("inter")) {
    fontFamily = "inter";
  } else if (combined.includes("roboto")) {
    fontFamily = "roboto";
  } else if (combined.includes("open sans") || combined.includes("opensans")) {
    fontFamily = "open-sans";
  } else if (combined.includes("lato")) {
    fontFamily = "lato";
  } else if (combined.includes("poppins")) {
    fontFamily = "poppins";
  } else if (combined.includes("montserrat")) {
    fontFamily = "montserrat";
  } else if (combined.includes("jakarta")) {
    fontFamily = "plus-jakarta-sans";
  } else if (combined.includes("nunito")) {
    fontFamily = "nunito";
  } else if (combined.includes("source sans") || combined.includes("sourcesans")) {
    fontFamily = "source-sans-3";
  } else if (combined.includes("merriweather")) {
    fontFamily = "merriweather";
  } else if (combined.includes("playfair")) {
    fontFamily = "playfair-display";
  } else if (combined.includes("lora")) {
    fontFamily = "lora";
  } else if (combined.includes("pt serif") || combined.includes("ptserif")) {
    fontFamily = "pt-serif";
  } else if (
    combined.includes("georgia") ||
    combined.includes("cambria") ||
    combined.includes("garamond") ||
    combined.includes("palatino")
  ) {
    fontFamily = "georgia";
  } else if (
    combined.includes("times") ||
    (combined.includes("serif") && !combined.includes("sans"))
  ) {
    fontFamily = "times";
  }

  const bold =
    combined.includes("bold") ||
    combined.includes("black") ||
    combined.includes("heavy") ||
    combined.includes("demi") ||
    combined.includes("semibold") ||
    combined.includes("700") ||
    combined.includes("800") ||
    combined.includes("900") ||
    /(?:^|[-_,+])bd?(?:$|[-_,+])/.test(combined);

  const italic =
    combined.includes("italic") ||
    combined.includes("oblique") ||
    combined.includes("slant") ||
    /(?:^|[-_,+])it(?:$|[-_,+])/.test(combined);

  return { fontFamily, bold, italic };
}

function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${clampByte(r).toString(16).padStart(2, "0")}${clampByte(g)
    .toString(16)
    .padStart(2, "0")}${clampByte(b).toString(16).padStart(2, "0")}`;
}

export interface SampledBlockColors {
  color: string;
  fillColor: string;
}

/**
 * Samples the actual background fill color (from a ring just outside the text box)
 * and the actual text color (from the highest-contrast glyph pixels inside the box)
 * from an RGBA pixel buffer.
 */
export function sampleTextBlockColorsFromPixels(
  data: Uint8ClampedArray,
  imgWidth: number,
  imgHeight: number,
  boxPx: { x: number; y: number; width: number; height: number },
): SampledBlockColors {
  const x0 = Math.max(0, Math.floor(boxPx.x));
  const y0 = Math.max(0, Math.floor(boxPx.y));
  const x1 = Math.min(imgWidth, Math.ceil(boxPx.x + boxPx.width));
  const y1 = Math.min(imgHeight, Math.ceil(boxPx.y + boxPx.height));

  // 1. Sample surrounding border ring (2-4px outside the text box) for background color
  const pad = Math.max(2, Math.min(6, Math.round(Math.min(boxPx.width, boxPx.height) * 0.25)));
  const rx0 = Math.max(0, x0 - pad);
  const ry0 = Math.max(0, y0 - pad);
  const rx1 = Math.min(imgWidth, x1 + pad);
  const ry1 = Math.min(imgHeight, y1 + pad);

  const buckets = new Map<string, { count: number; sumR: number; sumG: number; sumB: number }>();
  const step = Math.max(1, Math.floor(Math.max(rx1 - rx0, ry1 - ry0) / 80));

  for (let py = ry0; py < ry1; py += step) {
    for (let px = rx0; px < rx1; px += step) {
      // Skip interior of the text box
      if (px >= x0 && px < x1 && py >= y0 && py < y1) continue;
      const idx = (py * imgWidth + px) * 4;
      const a = data[idx + 3] ?? 0;
      if (a < 32) continue;
      const r = data[idx] ?? 255;
      const g = data[idx + 1] ?? 255;
      const b = data[idx + 2] ?? 255;
      const key = `${r >> 2},${g >> 2},${b >> 2}`;
      const entry = buckets.get(key);
      if (entry) {
        entry.count += 1;
        entry.sumR += r;
        entry.sumG += g;
        entry.sumB += b;
      } else {
        buckets.set(key, { count: 1, sumR: r, sumG: g, sumB: b });
      }
    }
  }

  let bgR = 255;
  let bgG = 255;
  let bgB = 255;
  let bestCount = 0;
  for (const bucket of buckets.values()) {
    if (bucket.count > bestCount) {
      bestCount = bucket.count;
      bgR = bucket.sumR / bucket.count;
      bgG = bucket.sumG / bucket.count;
      bgB = bucket.sumB / bucket.count;
    }
  }

  const fillColor = rgbToHex(bgR, bgG, bgB);

  // 2. Sample foreground glyph pixels inside the box by strongest contrast against background
  const candidates: Array<{ r: number; g: number; b: number; dist: number }> = [];
  const innerStep = Math.max(1, Math.floor(Math.max(x1 - x0, y1 - y0) / 120));

  for (let py = y0; py < y1; py += innerStep) {
    for (let px = x0; px < x1; px += innerStep) {
      const idx = (py * imgWidth + px) * 4;
      const a = data[idx + 3] ?? 0;
      if (a < 32) continue;
      const r = data[idx] ?? 0;
      const g = data[idx + 1] ?? 0;
      const b = data[idx + 2] ?? 0;
      const dist = Math.hypot(r - bgR, g - bgG, b - bgB);
      if (dist >= 22) {
        candidates.push({ r, g, b, dist });
      }
    }
  }

  if (candidates.length === 0) {
    const bgLuma = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
    return {
      color: bgLuma < 90 ? "#ffffff" : "#111827",
      fillColor,
    };
  }

  candidates.sort((a, b) => b.dist - a.dist);
  const topCount = Math.max(1, Math.ceil(candidates.length * 0.3));
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (let i = 0; i < topCount; i++) {
    sumR += candidates[i]!.r;
    sumG += candidates[i]!.g;
    sumB += candidates[i]!.b;
  }

  return {
    color: rgbToHex(sumR / topCount, sumG / topCount, sumB / topCount),
    fillColor,
  };
}

/**
 * Samples text & background colors for a detected PDF text block from the rendered HiDPI canvas.
 */
export function sampleTextBlockColorsFromCanvas(
  canvas: HTMLCanvasElement | null,
  pageSizePt: { width: number; height: number },
  block: { x: number; y: number; width: number; height: number },
): SampledBlockColors {
  if (!canvas || pageSizePt.width <= 0 || pageSizePt.height <= 0 || canvas.width <= 0 || canvas.height <= 0) {
    return { color: "#111827", fillColor: "#ffffff" };
  }
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return { color: "#111827", fillColor: "#ffffff" };
  }

  const scaleX = canvas.width / pageSizePt.width;
  const scaleY = canvas.height / pageSizePt.height;
  const boxPx = {
    x: block.x * scaleX,
    y: block.y * scaleY,
    width: Math.max(1, block.width * scaleX),
    height: Math.max(1, block.height * scaleY),
  };
  const pad = Math.max(4, Math.ceil(Math.min(boxPx.width, boxPx.height) * 0.35));
  const rx = Math.max(0, Math.floor(boxPx.x - pad));
  const ry = Math.max(0, Math.floor(boxPx.y - pad));
  const rw = Math.min(canvas.width - rx, Math.ceil(boxPx.width + pad * 2));
  const rh = Math.min(canvas.height - ry, Math.ceil(boxPx.height + pad * 2));

  if (rw <= 0 || rh <= 0) {
    return { color: "#111827", fillColor: "#ffffff" };
  }

  try {
    const imgData = ctx.getImageData(rx, ry, rw, rh);
    return sampleTextBlockColorsFromPixels(imgData.data, rw, rh, {
      x: boxPx.x - rx,
      y: boxPx.y - ry,
      width: boxPx.width,
      height: boxPx.height,
    });
  } catch {
    return { color: "#111827", fillColor: "#ffffff" };
  }
}

/**
 * Extracts clickable text blocks from a pdfjs-dist page in exact top-left PDF point coordinates
 * relative to the page's visible CropBox (matching scale=1 viewport).
 * Adjacent runs on the same baseline with small gaps are merged, while separate table columns stay distinct.
 */
export async function extractDetectedTextBlocks(
  page: PdfJsPageLike,
  pageNumber: number,
): Promise<DetectedTextBlock[]> {
  const viewport = page.getViewport({ scale: 1 });
  const textContent = await page.getTextContent();
  const styles = textContent.styles ?? {};

  const runs: RawRun[] = [];

  for (const raw of textContent.items) {
    if (!("str" in raw) || typeof raw.str !== "string") continue;
    const item = raw as PdfJsTextItem;
    const str = item.str;
    if (!str || !str.trim()) continue;
    if (!Array.isArray(item.transform) || item.transform.length < 6) continue;

    const tx = multiplyTransform(viewport.transform, item.transform);
    const fontHeight = Math.hypot(tx[2]!, tx[3]!) || Math.hypot(tx[0]!, tx[1]!) || item.height || 11;
    const fontSize = Math.max(6, Math.min(72, Math.round(fontHeight * 10) / 10));
    const x = tx[4]!;
    const baselineY = tx[5]!;

    // Position box top slightly above the cap height so mask covers ascenders & descenders cleanly
    const y = Math.max(0, baselineY - fontSize * 0.88);
    const width = Math.max(
      item.width > 0 ? item.width : str.length * fontSize * 0.52,
      fontSize * 0.6,
    );
    const height = Math.max(fontSize * 1.22, item.height || fontSize * 1.22);

    // Clamp to visible page bounds
    if (x + width < 0 || y + height < 0 || x > viewport.width || y > viewport.height) {
      continue;
    }

    const style = item.fontName ? styles[item.fontName] : undefined;
    const { fontFamily, bold, italic } = inferFontStyle(item.fontName, style?.fontFamily);

    runs.push({
      x,
      y,
      baselineY,
      width,
      height,
      fontSize,
      text: str,
      fontFamily,
      bold,
      italic,
    });
  }

  if (runs.length === 0) return [];

  // Sort top-to-bottom (bucketed by baseline tolerance), then left-to-right
  runs.sort((a, b) => {
    const dy = a.baselineY - b.baselineY;
    const tol = Math.min(a.fontSize, b.fontSize) * 0.35;
    if (Math.abs(dy) > tol) return dy;
    return a.x - b.x;
  });

  const merged: RawRun[] = [];
  for (const run of runs) {
    const prev = merged[merged.length - 1];
    if (!prev) {
      merged.push({ ...run });
      continue;
    }

    const avgFont = (prev.fontSize + run.fontSize) / 2;
    const sameLine = Math.abs(prev.baselineY - run.baselineY) <= avgFont * 0.38;
    const similarSize = Math.abs(prev.fontSize - run.fontSize) <= Math.max(2.5, avgFont * 0.22);
    const gap = run.x - (prev.x + prev.width);

    // Keep table columns separate (gap > ~1.6em splits into a new clickable block)
    const canMerge = sameLine && similarSize && gap >= -avgFont * 0.5 && gap <= avgFont * 1.6;

    if (canMerge) {
      const needsSpace =
        gap > avgFont * 0.16 &&
        !prev.text.endsWith(" ") &&
        !run.text.startsWith(" ");
      prev.text = `${prev.text}${needsSpace ? " " : ""}${run.text}`;
      const rightEdge = Math.max(prev.x + prev.width, run.x + run.width);
      const topEdge = Math.min(prev.y, run.y);
      const bottomEdge = Math.max(prev.y + prev.height, run.y + run.height);
      prev.x = Math.min(prev.x, run.x);
      prev.y = topEdge;
      prev.width = rightEdge - prev.x;
      prev.height = bottomEdge - topEdge;
    } else {
      merged.push({ ...run });
    }
  }

  return merged.map((block, index) => ({
    id: `txt-p${pageNumber}-${index}`,
    page: pageNumber,
    x: Math.round(block.x * 10) / 10,
    y: Math.round(block.y * 10) / 10,
    width: Math.round(block.width * 10) / 10,
    height: Math.round(block.height * 10) / 10,
    text: block.text.trim(),
    fontSize: Math.round(block.fontSize * 10) / 10,
    fontFamily: block.fontFamily,
    bold: block.bold,
    italic: block.italic,
  }));
}
