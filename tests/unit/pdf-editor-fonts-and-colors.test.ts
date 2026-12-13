import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { executePdfTool } from "@ekasaar/processing";
import {
  PDF_EDITOR_FONT_CATEGORIES,
  PDF_EDITOR_FONT_FAMILIES,
  PDF_EDITOR_FONT_OPTIONS,
} from "@ekasaar/shared";
import { PdfEditorOptionsSchema } from "@ekasaar/validation";
import {
  inferFontStyle,
  sampleTextBlockColorsFromPixels,
} from "../../apps/web/components/tools/pdf-editor/text-extraction";
import { fontFamilyToCss } from "../../apps/web/components/tools/pdf-editor/types";

function makeSolidImage(
  width: number,
  height: number,
  bg: [number, number, number],
  fgRect?: { x: number; y: number; w: number; h: number; color: [number, number, number] },
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      let r = bg[0];
      let g = bg[1];
      let b = bg[2];
      if (
        fgRect &&
        x >= fgRect.x &&
        x < fgRect.x + fgRect.w &&
        y >= fgRect.y &&
        y < fgRect.y + fgRect.h
      ) {
        r = fgRect.color[0];
        g = fgRect.color[1];
        b = fgRect.color[2];
      }
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  return data;
}

describe("PDF editor font inference, CSS mapping, and color sampling", () => {
  it("maps all curated font families and categories to CSS stacks and passes Zod validation", () => {
    expect(PDF_EDITOR_FONT_FAMILIES).toHaveLength(25);
    expect(PDF_EDITOR_FONT_OPTIONS).toHaveLength(25);
    expect(PDF_EDITOR_FONT_CATEGORIES.map((c) => c.id)).toEqual([
      "sans-serif",
      "serif",
      "display",
      "monospace",
      "khmer",
    ]);

    const categoryIds = new Set(PDF_EDITOR_FONT_CATEGORIES.map((c) => c.id));
    for (const opt of PDF_EDITOR_FONT_OPTIONS) {
      expect(categoryIds.has(opt.category)).toBe(true);
      expect(fontFamilyToCss(opt.value).length).toBeGreaterThan(5);
      expect(["helvetica", "times", "courier"]).toContain(opt.pdfFallback);
    }

    const parsed = PdfEditorOptionsSchema.parse({
      overlays: PDF_EDITOR_FONT_FAMILIES.map((fontFamily, idx) => ({
        type: "text",
        page: 1,
        x: 36,
        y: 36 + idx * 14,
        text: `Sample ${fontFamily}`,
        fontFamily,
      })),
    });
    expect(parsed.overlays).toHaveLength(25);
  });

  it("exports a PDF cleanly using every curated font family", async () => {
    const srcDoc = await PDFDocument.create();
    const stdFont = await srcDoc.embedFont(StandardFonts.Helvetica);
    const page = srcDoc.addPage([595, 842]);
    page.drawText("Font export test", { x: 48, y: 780, size: 14, font: stdFont });
    const srcBuf = Buffer.from(await srcDoc.save());

    const out = await executePdfTool({
      jobId: "test-all-fonts",
      toolSlug: "edit-pdf",
      inputs: [
        {
          id: "sample.pdf",
          originalName: "sample.pdf",
          safeName: "sample.pdf",
          extension: "pdf",
          mimeType: "application/pdf",
          buffer: srcBuf,
        },
      ],
      auxiliaryInputs: [],
      options: {
        overlays: PDF_EDITOR_FONT_FAMILIES.map((fontFamily, idx) => ({
          type: "text",
          page: 1,
          x: 40,
          y: 40 + idx * 24,
          text: `Hello ${fontFamily}`,
          fontFamily,
          fontSize: 12,
          bold: idx % 2 === 1,
          italic: idx % 3 === 1,
        })),
      },
      onProgress: async () => undefined,
    });

    expect(out.extension).toBe("pdf");
    const exported = await PDFDocument.load(out.buffer);
    expect(exported.getPageCount()).toBe(1);
  });

  it("infers font family, bold, and italic from PDF font names and styles", () => {
    expect(inferFontStyle("Inter-Bold", "sans-serif")).toEqual({
      fontFamily: "inter",
      bold: true,
      italic: false,
    });
    expect(inferFontStyle("Roboto-MediumItalic", "sans-serif")).toEqual({
      fontFamily: "roboto",
      bold: false,
      italic: true,
    });
    expect(inferFontStyle("OpenSans-SemiBold", "sans-serif")).toEqual({
      fontFamily: "open-sans",
      bold: true,
      italic: false,
    });
    expect(inferFontStyle("PlayfairDisplay-Italic", "serif")).toEqual({
      fontFamily: "playfair-display",
      bold: false,
      italic: true,
    });
    expect(inferFontStyle("JetBrainsMono-Bold", "monospace")).toEqual({
      fontFamily: "jetbrains-mono",
      bold: true,
      italic: false,
    });
    expect(inferFontStyle("NotoSansKhmer-Regular", "sans-serif")).toEqual({
      fontFamily: "noto-sans-khmer",
      bold: false,
      italic: false,
    });
    expect(inferFontStyle("KantumruyPro-Bold", "sans-serif")).toEqual({
      fontFamily: "kantumruy-pro",
      bold: true,
      italic: false,
    });
    expect(inferFontStyle("Battambang-Regular", "serif")).toEqual({
      fontFamily: "battambang",
      bold: false,
      italic: false,
    });
    expect(inferFontStyle("Georgia-BoldItalic", "serif")).toEqual({
      fontFamily: "georgia",
      bold: true,
      italic: true,
    });
    expect(inferFontStyle("TimesNewRomanPS-BoldMT", "serif")).toEqual({
      fontFamily: "times",
      bold: true,
      italic: false,
    });
    expect(inferFontStyle("CourierNewPS-ItalicMT", "monospace")).toEqual({
      fontFamily: "courier",
      bold: false,
      italic: true,
    });
    expect(inferFontStyle("HelveticaNeue-Bold", "sans-serif")).toEqual({
      fontFamily: "helvetica",
      bold: true,
      italic: false,
    });
  });

  it("preserves gray text color and #f3f4f6 card background when sampling pixels", () => {
    // Card background #f3f4f6 (243, 244, 246), gray text #6b7280 (107, 114, 128)
    const width = 80;
    const height = 40;
    const pixels = makeSolidImage(width, height, [243, 244, 246], {
      x: 16,
      y: 12,
      w: 44,
      h: 12,
      color: [107, 114, 128],
    });

    const sampled = sampleTextBlockColorsFromPixels(pixels, width, height, {
      x: 14,
      y: 10,
      width: 48,
      height: 16,
    });

    expect(sampled.fillColor).toBe("#f3f4f6");
    expect(sampled.color).toBe("#6b7280");
  });

  it("preserves white text on dark navy header background", () => {
    const width = 80;
    const height = 40;
    const pixels = makeSolidImage(width, height, [30, 58, 138], {
      x: 18,
      y: 14,
      w: 36,
      h: 10,
      color: [255, 255, 255],
    });

    const sampled = sampleTextBlockColorsFromPixels(pixels, width, height, {
      x: 14,
      y: 10,
      width: 44,
      height: 18,
    });

    expect(sampled.fillColor).toBe("#1e3a8a");
    expect(sampled.color).toBe("#ffffff");
  });
});
