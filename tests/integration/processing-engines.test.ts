import JSZip from "jszip";
import { PDFDocument, StandardFonts } from "pdf-lib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { Document, Packer, Paragraph, TextRun } from "docx";
import {
  ProcessingEngineError,
  executeAiBackgroundRemovalTool,
  executeConversionTool,
  executeImageTool,
  executePdfTool,
  getWarmAiWorkerPid,
  parsePageRanges,
  sanitizeWinAnsiText,
  setAiSegmentationProviderOverride,
  shutdownWarmAiWorker,
  type ProcessorContext,
  type ProcessorInputFile,
} from "@ekasaar/processing";
import type { PdfEditorOverlayAction } from "@ekasaar/shared";
import {
  BackgroundRemovalRequestSchema,
  PdfEditorOptionsSchema,
  detectBinarySignature,
} from "@ekasaar/validation";

async function makePdf(pages: number, label: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`${label} page ${i + 1} SECRET-TOKEN-${i + 1}`, { x: 72, y: 760, size: 18, font });
  }
  return Buffer.from(await doc.save());
}

function input(name: string, ext: string, buffer: Buffer, mime = "application/octet-stream"): ProcessorInputFile {
  return { id: name, originalName: name, safeName: name, extension: ext, mimeType: mime, buffer };
}

function ctx(toolSlug: string, inputs: ProcessorInputFile[], options: Record<string, unknown> = {}, signal?: AbortSignal): ProcessorContext {
  return {
    jobId: `test-${toolSlug}`,
    toolSlug,
    inputs,
    auxiliaryInputs: [],
    options,
    signal,
    onProgress: async () => undefined,
  };
}

describe("Real document processing outputs", () => {
  it("parses 1-based page ranges", () => {
    expect(parsePageRanges("1, 3-4", 5)).toEqual([0, 2, 3]);
    expect(() => parsePageRanges("9", 3)).toThrow(ProcessingEngineError);
  });

  it("merges PDFs into a valid document with combined page count", async () => {
    const out = await executePdfTool(
      ctx("merge-pdf", [input("a.pdf", "pdf", await makePdf(2, "A")), input("b.pdf", "pdf", await makePdf(3, "B"))]),
    );
    expect(detectBinarySignature(out.buffer)).toBe("pdf");
    const merged = await PDFDocument.load(out.buffer);
    expect(merged.getPageCount()).toBe(5);
  });

  it("splits a PDF by burst into a ZIP of single-page PDFs", async () => {
    const out = await executePdfTool(ctx("split-pdf", [input("s.pdf", "pdf", await makePdf(3, "S"))], { mode: "burst" }));
    expect(out.extension).toBe("zip");
    const zip = await JSZip.loadAsync(out.buffer);
    const names = Object.keys(zip.files);
    expect(names).toHaveLength(3);
    const part = await PDFDocument.load(await zip.file(names[0]!)!.async("uint8array"));
    expect(part.getPageCount()).toBe(1);
  });

  it("splits a PDF by custom ranges with removed-page gaps and semicolon group separators", async () => {
    const src = await makePdf(7, "G");
    const singleOut = await executePdfTool(
      ctx("split-pdf", [input("s.pdf", "pdf", src)], { mode: "ranges", ranges: "1-2, 4-5;" }),
    );
    expect(singleOut.extension).toBe("pdf");
    expect((await PDFDocument.load(singleOut.buffer)).getPageCount()).toBe(4);

    const multiOut = await executePdfTool(
      ctx("split-pdf", [input("s.pdf", "pdf", src)], { mode: "ranges", ranges: "1-2, 4-5; 6-7" }),
    );
    expect(multiOut.extension).toBe("zip");
    const zip = await JSZip.loadAsync(multiOut.buffer);
    const names = Object.keys(zip.files).sort();
    expect(names).toHaveLength(2);
    expect((await PDFDocument.load(await zip.file(names[0]!)!.async("uint8array"))).getPageCount()).toBe(4);
    expect((await PDFDocument.load(await zip.file(names[1]!)!.async("uint8array"))).getPageCount()).toBe(2);
  });

  it("rotates and watermarks PDFs", async () => {
    const rotated = await executePdfTool(ctx("rotate-pdf", [input("r.pdf", "pdf", await makePdf(2, "R"))], { angle: "90" }));
    const doc = await PDFDocument.load(rotated.buffer);
    expect(doc.getPage(0).getRotation().angle).toBe(90);

    const rotatedAll = await executePdfTool(
      ctx("rotate-pdf", [input("r-all.pdf", "pdf", await makePdf(3, "RA"))], { angle: "180", pages: "all" }),
    );
    const docAll = await PDFDocument.load(rotatedAll.buffer);
    expect(docAll.getPage(0).getRotation().angle).toBe(180);
    expect(docAll.getPage(1).getRotation().angle).toBe(180);
    expect(docAll.getPage(2).getRotation().angle).toBe(180);

    const rotatedPerPage = await executePdfTool(
      ctx("rotate-pdf", [input("r-pp.pdf", "pdf", await makePdf(3, "RP"))], {
        pageRotations: { "1": 90, "3": 270 },
      }),
    );
    const docPerPage = await PDFDocument.load(rotatedPerPage.buffer);
    expect(docPerPage.getPage(0).getRotation().angle).toBe(90);
    expect(docPerPage.getPage(1).getRotation().angle).toBe(0);
    expect(docPerPage.getPage(2).getRotation().angle).toBe(270);

    const wm = await executePdfTool(ctx("watermark-pdf", [input("w.pdf", "pdf", await makePdf(1, "W"))], { text: "DRAFT" }));
    expect((await PDFDocument.load(wm.buffer)).getPageCount()).toBe(1);
  });

  it("validates and applies full Acrobat-style edit-pdf overlays including text-edit, multiline styled text, Unicode sanitization, shapes, ink, and stamps", async () => {
    const srcPdf = await makePdf(2, "Invoice");
    // Verify WinAnsi sanitization maps curly quotes, dashes, ellipsis, nbsp, bullet, middle dot cleanly
    const sanitized = sanitizeWinAnsiText("“Quote” ‘Single’ — em – en • bullet · dot\u00A0nbsp… → ok");
    expect(sanitized).toContain('"Quote"');
    expect(sanitized).toContain("'Single'");
    expect(sanitized).toContain("-- em - en");
    expect(sanitized).toContain("...");
    expect(sanitized).toContain("-> ok");

    const overlays: PdfEditorOverlayAction[] = [
      {
        id: "te-1",
        type: "text-edit",
        page: 1,
        x: 70,
        y: 62,
        width: 240,
        height: 24,
        originalText: "Invoice page 1 SECRET-TOKEN-1",
        text: "UPDATED INVOICE #2026-01",
        fontFamily: "times",
        fontSize: 16,
        bold: true,
        italic: false,
        align: "left",
        color: "#111827",
        fillColor: "#ffffff",
        topOrigin: true,
      },
      {
        id: "txt-1",
        type: "text",
        page: 1,
        x: 72,
        y: 120,
        width: 220,
        text: "Line 1: “Smart” — dash…\nLine 2: Bold italic wrapped text that spans multiple lines cleanly",
        fontFamily: "helvetica",
        fontSize: 12,
        bold: true,
        italic: true,
        align: "center",
        lineHeight: 1.3,
        color: "#1e3a8a",
        fillColor: "#f8fafc",
        strokeColor: "#cbd5e1",
        strokeWidth: 1,
        topOrigin: true,
      },
      {
        id: "txt-courier",
        type: "text",
        page: 1,
        x: 72,
        y: 200,
        width: 260,
        text: "SKU•001 · Qty\u00A05 – Total €100 🚀",
        fontFamily: "courier",
        fontSize: 11,
        bold: false,
        italic: true,
        align: "right",
        color: "#111827",
        topOrigin: true,
      },
      {
        id: "wo-1",
        type: "whiteout",
        page: 1,
        x: 340,
        y: 120,
        width: 140,
        height: 28,
        fillColor: "#ffffff",
        topOrigin: true,
      },
      {
        id: "rect-1",
        type: "rect",
        page: 1,
        x: 72,
        y: 260,
        width: 120,
        height: 60,
        fillColor: "#dbeafe",
        strokeColor: "#2563eb",
        strokeWidth: 2,
        opacity: 0.85,
        topOrigin: true,
      },
      {
        id: "ell-1",
        type: "ellipse",
        page: 1,
        x: 220,
        y: 260,
        width: 100,
        height: 60,
        fillColor: "#dcfce7",
        strokeColor: "#16a34a",
        strokeWidth: 2,
        opacity: 0.9,
        topOrigin: true,
      },
      {
        id: "line-1",
        type: "line",
        page: 1,
        x: 72,
        y: 350,
        x2: 260,
        y2: 350,
        strokeColor: "#334155",
        strokeWidth: 2.5,
        topOrigin: true,
      },
      {
        id: "arrow-1",
        type: "arrow",
        page: 1,
        x: 72,
        y: 380,
        x2: 260,
        y2: 410,
        strokeColor: "#dc2626",
        strokeWidth: 2.5,
        topOrigin: true,
      },
      {
        id: "hl-1",
        type: "highlight",
        page: 1,
        x: 72,
        y: 430,
        width: 180,
        height: 18,
        color: "#fde047",
        opacity: 0.35,
        topOrigin: true,
      },
      {
        id: "ul-1",
        type: "underline",
        page: 1,
        x: 72,
        y: 460,
        width: 160,
        height: 14,
        color: "#0284c7",
        topOrigin: true,
      },
      {
        id: "st-1",
        type: "strikethrough",
        page: 1,
        x: 72,
        y: 485,
        width: 160,
        height: 14,
        color: "#dc2626",
        topOrigin: true,
      },
      {
        id: "ink-1",
        type: "freehand",
        page: 1,
        x: 72,
        y: 520,
        points: [
          { x: 72, y: 520 },
          { x: 110, y: 535 },
          { x: 155, y: 515 },
          { x: 195, y: 540 },
        ],
        color: "#0f172a",
        strokeWidth: 2.4,
        opacity: 0.95,
        topOrigin: true,
      },
      {
        id: "note-1",
        type: "comment",
        page: 2,
        x: 80,
        y: 120,
        width: 180,
        text: "Reviewed & approved for Q3 billing.",
        topOrigin: true,
      },
      {
        id: "stamp-1",
        type: "stamp",
        page: 2,
        x: 320,
        y: 120,
        text: "PAID IN FULL",
        color: "#16a34a",
        topOrigin: true,
      },
    ];

    const parsedOptions = PdfEditorOptionsSchema.parse({ overlays });
    expect(parsedOptions.overlays).toHaveLength(overlays.length);

    const out = await executePdfTool(
      ctx("edit-pdf", [input("invoice.pdf", "pdf", srcPdf)], parsedOptions),
    );
    expect(detectBinarySignature(out.buffer)).toBe("pdf");
    expect(out.pageCount).toBe(2);
    expect(out.summary?.appliedOverlays).toBe(overlays.length);

    const extracted = await executePdfTool(
      ctx("extract-pdf-text", [input("edited.pdf", "pdf", out.buffer)]),
    );
    const extractedText = extracted.buffer.toString("utf-8");
    const normalizedText = extractedText.replace(/\s+/g, " ");
    expect(normalizedText).toContain("UPDATED INVOICE #2026-01");
    expect(normalizedText).toContain('Line 1: "Smart" -- dash...');
    expect(normalizedText).toContain("Line 2: Bold italic wrapped text that spans multiple lines cleanly");
    expect(normalizedText).toContain("SKU*001 . Qty 5 - Total €100 ?");
    expect(normalizedText).toContain("PAID IN FULL");
    expect(normalizedText).toContain("Reviewed & approved for Q3 billing.");
  });

  it("preserves sign-pdf backward compatibility with signature PNG overlays and CropBox offset", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    page.setCropBox(20, 20, 560, 760);
    const srcPdf = Buffer.from(await doc.save());

    const sigPng = await sharp({
      create: { width: 120, height: 48, channels: 4, background: { r: 15, g: 23, b: 42, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const imageDataUrl = `data:image/png;base64,${sigPng.toString("base64")}`;

    const out = await executePdfTool(
      ctx("sign-pdf", [input("contract.pdf", "pdf", srcPdf)], {
        overlays: [
          {
            type: "signature",
            page: 1,
            x: 100,
            y: 620,
            width: 160,
            height: 64,
            imageDataUrl,
            topOrigin: true,
          },
        ],
      }),
    );

    expect(detectBinarySignature(out.buffer)).toBe("pdf");
    expect(out.fileName).toContain("signed-");
    expect(out.pageCount).toBe(1);
    expect(out.summary?.appliedOverlays).toBe(1);
  });

  it("validates and applies image and signature overlays with maskRect", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    page.setCropBox(15, 15, 570, 770);
    const srcPdf = Buffer.from(await doc.save());

    const imgPng = await sharp({
      create: { width: 80, height: 60, channels: 4, background: { r: 37, g: 99, b: 235, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const sigPng = await sharp({
      create: { width: 120, height: 48, channels: 4, background: { r: 15, g: 23, b: 42, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const overlays: PdfEditorOverlayAction[] = [
      {
        id: "img-move-1",
        type: "image",
        page: 1,
        x: 160,
        y: 120,
        width: 110,
        height: 80,
        imageDataUrl: `data:image/png;base64,${imgPng.toString("base64")}`,
        maskRect: {
          x: 60,
          y: 100,
          width: 90,
          height: 70,
          fillColor: "#ffffff",
        },
        topOrigin: true,
      },
      {
        id: "sig-move-1",
        type: "signature",
        page: 1,
        x: 240,
        y: 540,
        width: 160,
        height: 64,
        imageDataUrl: `data:image/png;base64,${sigPng.toString("base64")}`,
        maskRect: {
          x: 90,
          y: 500,
          width: 150,
          height: 60,
        },
        topOrigin: true,
      },
    ];

    const parsedOptions = PdfEditorOptionsSchema.parse({ overlays });
    expect(parsedOptions.overlays).toHaveLength(2);
    expect(parsedOptions.overlays[0]?.maskRect).toEqual({
      x: 60,
      y: 100,
      width: 90,
      height: 70,
      fillColor: "#ffffff",
    });
    expect(parsedOptions.overlays[1]?.maskRect).toEqual({
      x: 90,
      y: 500,
      width: 150,
      height: 60,
    });

    const out = await executePdfTool(
      ctx("edit-pdf", [input("masked-media.pdf", "pdf", srcPdf)], parsedOptions),
    );
    expect(detectBinarySignature(out.buffer)).toBe("pdf");
    expect(out.pageCount).toBe(1);
    expect(out.summary?.appliedOverlays).toBe(2);
  });

  it("compresses a PDF via the PyMuPDF engine and returns a valid PDF", async () => {
    const out = await executePdfTool(ctx("compress-pdf", [input("c.pdf", "pdf", await makePdf(4, "C"))], { level: "lossless" }));
    expect(detectBinarySignature(out.buffer)).toBe("pdf");
    expect(out.pageCount).toBe(4);
  });

  it("permanently redacts underlying text (not just covers it)", async () => {
    const out = await executePdfTool(
      ctx("redact-pdf", [input("x.pdf", "pdf", await makePdf(1, "X"))], { searchTerms: "SECRET-TOKEN-1" }),
    );
    expect(out.summary?.redactedRegions).toBeGreaterThanOrEqual(1);
    const text = await executePdfTool(ctx("extract-pdf-text", [input("y.pdf", "pdf", out.buffer)]));
    expect(text.buffer.toString("utf-8")).not.toContain("SECRET-TOKEN-1");
  });

  it("converts CSV to JSON and YAML with real structured content", async () => {
    const csv = Buffer.from("name,age\nAlice,30\nBob,25\n", "utf-8");
    const json = await executeConversionTool(ctx("universal-converter", [input("p.csv", "csv", csv)], { targetFormat: "json" }));
    const parsed = JSON.parse(json.buffer.toString("utf-8"));
    expect(parsed).toHaveLength(2);
    expect(parsed[0].name).toBe("Alice");

    const yml = await executeConversionTool(ctx("universal-converter", [input("p.csv", "csv", csv)], { targetFormat: "yaml" }));
    expect(yml.buffer.toString("utf-8")).toContain("Bob");
  });

  it("converts DOCX to PDF and back-extracts the text", async () => {
    const docx = Buffer.from(
      await Packer.toBuffer(
        new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun("Hello EKASAAR conversion")] })] }] }),
      ),
    );
    const pdf = await executeConversionTool(ctx("word-to-pdf", [input("d.docx", "docx", docx)]));
    expect(detectBinarySignature(pdf.buffer)).toBe("pdf");
    const text = await executePdfTool(ctx("extract-pdf-text", [input("d.pdf", "pdf", pdf.buffer)]));
    expect(text.buffer.toString("utf-8")).toContain("Hello EKASAAR conversion");
  });

  it("rejects unsupported conversion pairs", async () => {
    await expect(
      executeConversionTool(ctx("universal-converter", [input("a.zip", "zip", Buffer.from("PK"))], { targetFormat: "docx" })),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_CONVERSION_PAIR" });
  });

  it("resizes, converts, and edits images with verified output dimensions/format", async () => {
    const png = await sharp({ create: { width: 400, height: 200, channels: 4, background: "#ff0000" } }).png().toBuffer();
    const resized = await executeImageTool(ctx("resize-image", [input("i.png", "png", png)], { width: 100, height: 0, fit: "inside" }));
    const meta = await sharp(resized.buffer).metadata();
    expect(meta.width).toBe(100);
    expect(meta.height).toBe(50);

    const webp = await executeImageTool(ctx("convert-image", [input("i.png", "png", png)], { format: "webp" }));
    expect(detectBinarySignature(webp.buffer)).toBe("webp");

    const edited = await executeImageTool(ctx("edit-image", [input("i.png", "png", png)], { grayscale: true, borderRadius: 20 }));
    expect(detectBinarySignature(edited.buffer)).toBe("png");
  });

  it("produces an image-to-PDF document", async () => {
    const jpg = await sharp({ create: { width: 300, height: 300, channels: 3, background: "#00ff00" } }).jpeg().toBuffer();
    const out = await executeConversionTool(ctx("image-to-pdf", [input("a.jpg", "jpg", jpg), input("b.jpg", "jpg", jpg)]));
    expect((await PDFDocument.load(out.buffer)).getPageCount()).toBe(2);
  });

  it("honors cancellation for Python-engine jobs", async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(
      executePdfTool(ctx("compress-pdf", [input("c.pdf", "pdf", await makePdf(1, "C"))], {}, ac.signal)),
    ).rejects.toMatchObject({ code: "JOB_CANCELLED" });
  });

  it("never fakes AI background removal: either a real RGBA cutout or an explicit engine error", async () => {
    const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#3366ff" } }).png().toBuffer();
    try {
      const out = await executeAiBackgroundRemovalTool(ctx("remove-background", [input("p.png", "png", png)]));
      const meta = await sharp(out.buffer).metadata();
      expect(meta.hasAlpha).toBe(true);
    } catch (err) {
      expect(err).toBeInstanceOf(ProcessingEngineError);
      expect(["AI_ENGINE_UNAVAILABLE", "AI_INFERENCE_FAILED", "AI_PROVIDER_UNCONFIGURED", "AI_PROVIDER_DISABLED"]).toContain(
        (err as ProcessingEngineError).code,
      );
    }
  }, 240_000);

  it("preserves alpha spatial alignment without scanline corruption when edgeFeather > 0", async () => {
    const width = 120;
    const height = 120;
    const rawCutout = Buffer.alloc(width * height * 4, 0);
    for (let y = 30; y < 90; y++) {
      for (let x = 30; x < 90; x++) {
        const idx = (y * width + x) * 4;
        rawCutout[idx] = 220;
        rawCutout[idx + 1] = 60;
        rawCutout[idx + 2] = 40;
        rawCutout[idx + 3] = 255;
      }
    }
    const deterministicCutoutPng = await sharp(rawCutout, {
      raw: { width, height, channels: 4 },
    })
      .png()
      .toBuffer();

    const sourcePng = await sharp({
      create: { width, height, channels: 3, background: "#3366ff" },
    })
      .png()
      .toBuffer();

    setAiSegmentationProviderOverride({
      name: "test-deterministic-mask",
      segmentForegroundPng: async () => deterministicCutoutPng,
    });

    try {
      const out = await executeAiBackgroundRemovalTool(
        ctx("remove-background", [input("mask.png", "png", sourcePng)], {
          backgroundMode: "transparent",
          edgeFeather: 0.8,
        }),
      );

      const { data, info } = await sharp(out.buffer)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

      expect(info.width).toBe(width);
      expect(info.height).toBe(height);
      expect(info.channels).toBe(4);

      const alphaAt = (x: number, y: number) => data[(y * width + x) * 4 + 3]!;

      // Interior of centered 60x60 square must remain fully opaque (no 3-row scanline gaps)
      for (const [x, y] of [
        [60, 60],
        [45, 45],
        [75, 45],
        [45, 75],
        [75, 75],
        [60, 40],
        [60, 80],
      ] as const) {
        expect(alphaAt(x, y)).toBe(255);
      }

      // Corners and exterior regions must remain fully transparent
      for (const [x, y] of [
        [2, 2],
        [117, 2],
        [2, 117],
        [117, 117],
        [60, 10],
        [60, 110],
        [10, 60],
        [110, 60],
      ] as const) {
        expect(alphaAt(x, y)).toBe(0);
      }

      // Inward-only feathering: pixels immediately outside the mask stay transparent (no outward halo)
      expect(alphaAt(29, 60)).toBe(0);
      expect(alphaAt(90, 60)).toBe(0);
      expect(alphaAt(60, 29)).toBe(0);
      expect(alphaAt(60, 90)).toBe(0);
    } finally {
      setAiSegmentationProviderOverride(null);
    }
  });

  it("handles Unicode text cleanly in watermark-pdf, header-footer-pdf, and page-numbers-pdf", async () => {
    const srcPdf = await makePdf(2, "Unicode");
    const unicodeStr = "EKASAAR — “Confidential” • Page {n} of {total}…";

    const wm = await executePdfTool(
      ctx("watermark-pdf", [input("u.pdf", "pdf", srcPdf)], { text: "DRAFT — “Confidential” • €100" }),
    );
    expect(detectBinarySignature(wm.buffer)).toBe("pdf");
    expect((await PDFDocument.load(wm.buffer)).getPageCount()).toBe(2);

    const hf = await executePdfTool(
      ctx("header-footer-pdf", [input("u.pdf", "pdf", srcPdf)], {
        headerText: unicodeStr,
        footerText: "‘Footer’ – {n}/{total} → ok",
      }),
    );
    expect(detectBinarySignature(hf.buffer)).toBe("pdf");
    expect((await PDFDocument.load(hf.buffer)).getPageCount()).toBe(2);

    const pn = await executePdfTool(
      ctx("page-numbers-pdf", [input("u.pdf", "pdf", srcPdf)], {
        format: "Page {n} — of {total} •",
      }),
    );
    expect(detectBinarySignature(pn.buffer)).toBe("pdf");
    expect((await PDFDocument.load(pn.buffer)).getPageCount()).toBe(2);
  });

  it("applies expanded fonts, text styles, and colors in edit-pdf, watermark-pdf, header-footer-pdf, and page-numbers-pdf", async () => {
    const srcPdf = await makePdf(1, "Styled");

    const edited = await executePdfTool(
      ctx("edit-pdf", [input("styled.pdf", "pdf", srcPdf)], {
        overlays: [
          {
            type: "text-edit",
            page: 1,
            x: 40,
            y: 40,
            width: 200,
            height: 24,
            text: "Contact Person",
            fontFamily: "inter",
            fontSize: 11,
            bold: true,
            uppercase: true,
            letterSpacing: 1,
            underline: true,
            color: "#6b7280",
            fillColor: "#f3f4f6",
            opacity: 0.95,
          },
          {
            type: "text",
            page: 1,
            x: 40,
            y: 90,
            width: 220,
            height: 28,
            text: "Georgia Strikethrough",
            fontFamily: "georgia",
            fontSize: 14,
            italic: true,
            strikethrough: true,
            color: "#1e3a8a",
          },
        ],
      }),
    );
    expect(detectBinarySignature(edited.buffer)).toBe("pdf");
    expect((await PDFDocument.load(edited.buffer)).getPageCount()).toBe(1);

    const wm = await executePdfTool(
      ctx("watermark-pdf", [input("wm.pdf", "pdf", srcPdf)], {
        text: "APPROVED",
        fontFamily: "georgia",
        bold: true,
        italic: true,
        color: "#0d9488",
        opacity: 0.3,
      }),
    );
    expect(detectBinarySignature(wm.buffer)).toBe("pdf");

    const hf = await executePdfTool(
      ctx("header-footer-pdf", [input("hf.pdf", "pdf", srcPdf)], {
        headerText: "Quotation #104",
        footerText: "Page {n} of {total}",
        fontFamily: "roboto",
        bold: true,
        color: "#4b5563",
        opacity: 0.85,
      }),
    );
    expect(detectBinarySignature(hf.buffer)).toBe("pdf");

    const pn = await executePdfTool(
      ctx("page-numbers-pdf", [input("pn.pdf", "pdf", srcPdf)], {
        format: "{n}/{total}",
        fontFamily: "courier",
        italic: true,
        color: "#1d4ed8",
        opacity: 0.9,
      }),
    );
    expect(detectBinarySignature(pn.buffer)).toBe("pdf");
  });

  it("bundles multi-file rotate-pdf, compress-pdf, and universal-converter outputs into ZIP archives", async () => {
    const pdfA = await makePdf(2, "BatchA");
    const pdfB = await makePdf(1, "BatchB");

    const rotatedZip = await executePdfTool(
      ctx("rotate-pdf", [input("a.pdf", "pdf", pdfA), input("b.pdf", "pdf", pdfB)], { angle: "90" }),
    );
    expect(rotatedZip.extension).toBe("zip");
    const rZip = await JSZip.loadAsync(rotatedZip.buffer);
    const rNames = Object.keys(rZip.files);
    expect(rNames).toHaveLength(2);
    const rDoc0 = await PDFDocument.load(await rZip.file(rNames[0]!)!.async("uint8array"));
    expect(rDoc0.getPage(0).getRotation().angle).toBe(90);

    const compressedZip = await executePdfTool(
      ctx("compress-pdf", [input("a.pdf", "pdf", pdfA), input("b.pdf", "pdf", pdfB)], { level: "lossless" }),
    );
    expect(compressedZip.extension).toBe("zip");
    const cZip = await JSZip.loadAsync(compressedZip.buffer);
    expect(Object.keys(cZip.files)).toHaveLength(2);

    const csvA = Buffer.from("name,val\nAlpha,1\n", "utf-8");
    const csvB = Buffer.from("name,val\nBeta,2\n", "utf-8");
    const convZip = await executeConversionTool(
      ctx(
        "universal-converter",
        [input("one.csv", "csv", csvA), input("two.csv", "csv", csvB)],
        { targetFormat: "json" },
      ),
    );
    expect(convZip.extension).toBe("zip");
    const uZip = await JSZip.loadAsync(convZip.buffer);
    expect(Object.keys(uZip.files)).toHaveLength(2);
  });

  it("supports ranges and rejects invalid tokens in organize-pdf", async () => {
    const srcPdf = await makePdf(4, "Org");
    const organized = await executePdfTool(
      ctx("organize-pdf", [input("o.pdf", "pdf", srcPdf)], { pageOrder: "1-3, blank, 4" }),
    );
    expect((await PDFDocument.load(organized.buffer)).getPageCount()).toBe(5);

    await expect(
      executePdfTool(ctx("organize-pdf", [input("o.pdf", "pdf", srcPdf)], { pageOrder: "abc" })),
    ).rejects.toMatchObject({ code: "INVALID_PAGE" });

    await expect(
      executePdfTool(ctx("organize-pdf", [input("o.pdf", "pdf", srcPdf)], { pageOrder: "1-9" })),
    ).rejects.toMatchObject({ code: "INVALID_PAGE" });
  });

  it("throws a clear validation error on malformed boxesJson in redact-pdf", async () => {
    const srcPdf = await makePdf(1, "Redact");
    await expect(
      executePdfTool(
        ctx("redact-pdf", [input("r.pdf", "pdf", srcPdf)], { boxesJson: "{not-valid-json" }),
      ),
    ).rejects.toMatchObject({ code: "INVALID_REDACT_BOXES" });
  });

  it("preserves GIF format on rotate-flip-image and adds alpha for rounded corners on opaque JPG in edit-image", async () => {
    const gifBuf = await sharp({
      create: { width: 40, height: 30, channels: 4, background: { r: 20, g: 120, b: 220, alpha: 1 } },
    })
      .gif()
      .toBuffer();
    const rotatedGif = await executeImageTool(
      ctx("rotate-flip-image", [input("anim.gif", "gif", gifBuf)], { angle: 90 }),
    );
    expect(rotatedGif.extension).toBe("gif");
    expect(detectBinarySignature(rotatedGif.buffer)).toBe("gif");

    const opaqueJpg = await sharp({
      create: { width: 120, height: 120, channels: 3, background: { r: 240, g: 60, b: 60 } },
    })
      .jpeg()
      .toBuffer();
    const rounded = await executeImageTool(
      ctx("edit-image", [input("photo.jpg", "jpg", opaqueJpg)], { borderRadius: 30 }),
    );
    expect(rounded.extension).toBe("png");
    const roundedMeta = await sharp(rounded.buffer).metadata();
    expect(roundedMeta.hasAlpha).toBe(true);
    // Top-left corner pixel (0,0) should be transparent (alpha = 0), not opaque black
    const { data: cornerRgba } = await sharp(rounded.buffer)
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(cornerRgba[3]).toBe(0);
  });

  it("applies EXIF-6 rotation to custom backdrops before resizing in remove-background", async () => {
    // Build a 120x80 raw RGB image: left half RED (255,0,0), right half BLUE (0,0,255).
    // With EXIF orientation 6 (90 deg CW), the oriented image is 80x120 with TOP half RED, BOTTOM half BLUE.
    const bgRaw = Buffer.alloc(120 * 80 * 3);
    for (let y = 0; y < 80; y++) {
      for (let x = 0; x < 120; x++) {
        const idx = (y * 120 + x) * 3;
        if (x < 60) {
          bgRaw[idx] = 255;
          bgRaw[idx + 1] = 0;
          bgRaw[idx + 2] = 0;
        } else {
          bgRaw[idx] = 0;
          bgRaw[idx + 1] = 0;
          bgRaw[idx + 2] = 255;
        }
      }
    }
    const exif6BgJpg = await sharp(bgRaw, { raw: { width: 120, height: 80, channels: 3 } })
      .withMetadata({ orientation: 6 })
      .jpeg({ quality: 95 })
      .toBuffer();

    const fgPng = await sharp({
      create: { width: 80, height: 120, channels: 3, background: "#22aa22" },
    })
      .png()
      .toBuffer();

    // Cutout with small opaque center square so top & bottom expose the custom backdrop
    const cutoutRaw = Buffer.alloc(80 * 120 * 4, 0);
    for (let y = 50; y < 70; y++) {
      for (let x = 30; x < 50; x++) {
        const idx = (y * 80 + x) * 4;
        cutoutRaw[idx] = 34;
        cutoutRaw[idx + 1] = 170;
        cutoutRaw[idx + 2] = 34;
        cutoutRaw[idx + 3] = 255;
      }
    }
    const cutoutPng = await sharp(cutoutRaw, { raw: { width: 80, height: 120, channels: 4 } })
      .png()
      .toBuffer();

    setAiSegmentationProviderOverride({
      name: "test-exif6-backdrop",
      segmentForegroundPng: async () => cutoutPng,
    });

    try {
      const customCtx: ProcessorContext = {
        ...ctx("remove-background", [input("fg.png", "png", fgPng, "image/png")], {
          backgroundMode: "custom",
          edgeFeather: 0,
        }),
        auxiliaryInputs: [input("bg-exif6.jpg", "jpg", exif6BgJpg, "image/jpeg")],
      };

      const out = await executeAiBackgroundRemovalTool(customCtx);
      const { data, info } = await sharp(out.buffer)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

      expect(info.width).toBe(80);
      expect(info.height).toBe(120);

      const pixelAt = (x: number, y: number) => {
        const i = (y * info.width + x) * 4;
        return { r: data[i]!, g: data[i + 1]!, b: data[i + 2]!, a: data[i + 3]! };
      };

      // Top center must be RED after 90° CW EXIF-6 rotation
      const top = pixelAt(40, 15);
      expect(top.r).toBeGreaterThan(200);
      expect(top.b).toBeLessThan(50);

      // Bottom center must be BLUE after 90° CW EXIF-6 rotation
      const bottom = pixelAt(40, 105);
      expect(bottom.b).toBeGreaterThan(200);
      expect(bottom.r).toBeLessThan(50);
    } finally {
      setAiSegmentationProviderOverride(null);
    }
  });

  it("validates remove-background options and handles NaN blurSigma, invalid backgroundColor, and missing custom backdrop cleanly", async () => {
    const srcPng = await sharp({
      create: { width: 64, height: 64, channels: 3, background: "#3366ff" },
    })
      .png()
      .toBuffer();
    const cutoutPng = await sharp({
      create: { width: 64, height: 64, channels: 4, background: { r: 200, g: 50, b: 50, alpha: 1 } },
    })
      .png()
      .toBuffer();

    setAiSegmentationProviderOverride({
      name: "test-options-validation",
      segmentForegroundPng: async () => cutoutPng,
    });

    try {
      // Invalid backgroundColor throws clean ProcessingEngineError instead of raw Sharp crash
      await expect(
        executeAiBackgroundRemovalTool(
          ctx("remove-background", [input("s.png", "png", srcPng)], {
            backgroundMode: "solid",
            backgroundColor: "not-a-color",
          }),
        ),
      ).rejects.toMatchObject({ code: "INVALID_BACKGROUND_COLOR" });

      // Missing custom backdrop throws clean ProcessingEngineError instead of silent transparent fallback
      await expect(
        executeAiBackgroundRemovalTool(
          ctx("remove-background", [input("s.png", "png", srcPng)], {
            backgroundMode: "custom",
          }),
        ),
      ).rejects.toMatchObject({ code: "MISSING_CUSTOM_BACKDROP" });

      // NaN / non-finite blurSigma falls back cleanly to default sigma (14) without crashing Sharp
      const blurFromNaN = await executeAiBackgroundRemovalTool(
        ctx("remove-background", [input("s.png", "png", srcPng)], {
          backgroundMode: "blur",
          blurSigma: "not-a-number",
          edgeFeather: 0.2,
        }),
      );
      const blurMeta = await sharp(blurFromNaN.buffer).metadata();
      expect(blurMeta.width).toBe(64);
      expect(blurMeta.height).toBe(64);
    } finally {
      setAiSegmentationProviderOverride(null);
    }

    // Zod schema validation for POST /api/background-removal
    expect(
      BackgroundRemovalRequestSchema.safeParse({
        inputFileIds: ["file-1"],
        options: { backgroundMode: "solid", backgroundColor: "not-a-color" },
      }).success,
    ).toBe(false);

    expect(
      BackgroundRemovalRequestSchema.safeParse({
        inputFileIds: ["file-1"],
        options: { backgroundMode: "blur", blurSigma: "abc" },
      }).success,
    ).toBe(false);

    expect(
      BackgroundRemovalRequestSchema.safeParse({
        inputFileIds: ["file-1"],
        options: { backgroundMode: "custom" },
      }).success,
    ).toBe(false);

    expect(
      BackgroundRemovalRequestSchema.safeParse({
        inputFileIds: ["file-1"],
        auxiliaryFileIds: ["bg-1"],
        options: { backgroundMode: "custom", blurSigma: 20, edgeFeather: 0.2 },
      }).success,
    ).toBe(true);
  });

  it("caps inference input to <=1024px on oversized images while preserving full-res RGB and upscaled alpha", async () => {
    const origW = 1600;
    const origH = 1200;
    // Build a 1600x1200 RGB image with a 1px alternating high-frequency pattern in the center
    // so any RGB downscale+upscale would destroy exact pixel values.
    const rawRgb = Buffer.alloc(origW * origH * 3);
    for (let y = 0; y < origH; y++) {
      for (let x = 0; x < origW; x++) {
        const idx = (y * origW + x) * 3;
        const isEven = (x + y) % 2 === 0;
        rawRgb[idx] = isEven ? 240 : 20;
        rawRgb[idx + 1] = isEven ? 30 : 210;
        rawRgb[idx + 2] = isEven ? 180 : 60;
      }
    }
    const oversizedPng = await sharp(rawRgb, {
      raw: { width: origW, height: origH, channels: 3 },
    })
      .png()
      .toBuffer();

    let seenWidth = 0;
    let seenHeight = 0;

    setAiSegmentationProviderOverride({
      name: "test-oversized-cap",
      segmentForegroundPng: async (inputPng) => {
        const meta = await sharp(inputPng).metadata();
        seenWidth = meta.width ?? 0;
        seenHeight = meta.height ?? 0;

        // Return a cutout at the downscaled inference size with an opaque center box (25%..75%)
        // and completely different RGB values to prove final RGB comes from untouched original.
        const cutRaw = Buffer.alloc(seenWidth * seenHeight * 4, 0);
        const x0 = Math.floor(seenWidth * 0.25);
        const x1 = Math.floor(seenWidth * 0.75);
        const y0 = Math.floor(seenHeight * 0.25);
        const y1 = Math.floor(seenHeight * 0.75);
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const idx = (y * seenWidth + x) * 4;
            cutRaw[idx] = 1;
            cutRaw[idx + 1] = 2;
            cutRaw[idx + 2] = 3;
            cutRaw[idx + 3] = 255;
          }
        }
        return sharp(cutRaw, {
          raw: { width: seenWidth, height: seenHeight, channels: 4 },
        })
          .png()
          .toBuffer();
      },
    });

    try {
      const out = await executeAiBackgroundRemovalTool(
        ctx("remove-background", [input("oversized.png", "png", oversizedPng)], {
          backgroundMode: "transparent",
          edgeFeather: 0,
        }),
      );

      // Inference input must be capped to <=1024px (1600x1200 -> 1024x768)
      expect(Math.max(seenWidth, seenHeight)).toBeLessThanOrEqual(1024);
      expect(seenWidth).toBe(1024);
      expect(seenHeight).toBe(768);

      // Output must remain full original resolution (1600x1200)
      const { data, info } = await sharp(out.buffer)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect(info.width).toBe(origW);
      expect(info.height).toBe(origH);

      const pixelAt = (x: number, y: number) => {
        const i = (y * origW + x) * 4;
        return { r: data[i]!, g: data[i + 1]!, b: data[i + 2]!, a: data[i + 3]! };
      };

      // Interior pixels must have opaque alpha AND exact untouched 1px checkerboard RGB
      const pEven = pixelAt(800, 600);
      expect(pEven).toEqual({ r: 240, g: 30, b: 180, a: 255 });
      const pOdd = pixelAt(801, 600);
      expect(pOdd).toEqual({ r: 20, g: 210, b: 60, a: 255 });

      // Exterior corner must be transparent
      expect(pixelAt(10, 10).a).toBe(0);
      expect(pixelAt(1580, 1180).a).toBe(0);
    } finally {
      setAiSegmentationProviderOverride(null);
    }
  });

  it("reuses a single warm Python AI worker across consecutive requests", async () => {
    const pngA = await sharp({
      create: { width: 64, height: 64, channels: 3, background: "#3366ff" },
    })
      .png()
      .toBuffer();
    const pngB = await sharp({
      create: { width: 64, height: 64, channels: 3, background: "#cc4422" },
    })
      .png()
      .toBuffer();

    try {
      const outA = await executeAiBackgroundRemovalTool(
        ctx("remove-background", [input("warm-a.png", "png", pngA)], {
          backgroundMode: "transparent",
        }),
      );
      expect((await sharp(outA.buffer).metadata()).hasAlpha).toBe(true);
      const pidAfterFirst = getWarmAiWorkerPid();
      expect(pidAfterFirst).not.toBeNull();

      const outB = await executeAiBackgroundRemovalTool(
        ctx("remove-background", [input("warm-b.png", "png", pngB)], {
          backgroundMode: "transparent",
        }),
      );
      expect((await sharp(outB.buffer).metadata()).hasAlpha).toBe(true);
      const pidAfterSecond = getWarmAiWorkerPid();
      expect(pidAfterSecond).toBe(pidAfterFirst);
    } catch (err) {
      expect(err).toBeInstanceOf(ProcessingEngineError);
      expect([
        "AI_ENGINE_UNAVAILABLE",
        "AI_INFERENCE_FAILED",
        "AI_PROVIDER_UNCONFIGURED",
        "AI_PROVIDER_DISABLED",
      ]).toContain((err as ProcessingEngineError).code);
    } finally {
      shutdownWarmAiWorker();
      expect(getWarmAiWorkerPid()).toBeNull();
    }
  }, 240_000);
});
