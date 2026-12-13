import fs from "node:fs/promises";
import path from "node:path";
import { Document, Packer, Paragraph, TextRun } from "docx";
import sharp from "sharp";
import { createWorker } from "tesseract.js";
import { getAppConfig } from "@ekasaar/config";
import { canonicalMimeForExtension, sanitizeFilename } from "@ekasaar/validation";
import { normalizeImageInputForSharp } from "./image-processor";
import {
  ProcessingEngineError,
  invokePythonEngine,
  withIsolatedTempDir,
} from "./python-bridge";
import type { ProcessorContext, ProcessorOutputArtifact } from "./types";

interface OcrPageResult {
  page: number;
  imagePath: string;
  dpi: number;
  text: string;
  confidence: number;
  words: Array<{ text: string; x0: number; y0: number; x1: number; y1: number }>;
}

export async function executeOcrTool(ctx: ProcessorContext): Promise<ProcessorOutputArtifact> {
  const cfg = getAppConfig();
  if (!cfg.ocr.enabled) {
    throw new ProcessingEngineError("OCR processing is disabled.", "OCR_DISABLED");
  }

  const { inputs, options, onProgress, signal } = ctx;
  if (inputs.length === 0) {
    throw new ProcessingEngineError("At least one PDF or image is required for OCR.", "MISSING_INPUT");
  }

  const language = String(options.language || cfg.ocr.languages[0] || "eng");
  const outputFormat = String(options.outputFormat || "searchable-pdf").toLowerCase();

  return withIsolatedTempDir(async (tempDir) => {
    const pageImages: Array<{ imagePath: string; dpi: number }> = [];
    await onProgress(12, "Preparing pages for OCR recognition");

    for (let idx = 0; idx < inputs.length; idx++) {
      const inp = inputs[idx]!;
      if (inp.extension.toLowerCase() === "pdf") {
        const pdfPath = path.join(tempDir, `input-${idx}.pdf`);
        const renderDir = path.join(tempDir, `pages-${idx}`);
        await fs.writeFile(pdfPath, inp.buffer);
        const rendered = await invokePythonEngine<{ files: string[]; pageCount: number }>({
          scriptName: "pdf_engine.py",
          tempDir,
          signal,
          spec: {
            operation: "render-pages",
            inputPath: pdfPath,
            outputDir: renderDir,
            format: "png",
            dpi: 150,
          },
        });
        for (const f of rendered.files) {
          pageImages.push({ imagePath: f, dpi: 150 });
        }
      } else {
        const norm = await normalizeImageInputForSharp(inp);
        const pngBuf = await sharp(norm).rotate().png().toBuffer();
        const imgPath = path.join(tempDir, `img-${idx}.png`);
        await fs.writeFile(imgPath, pngBuf);
        pageImages.push({ imagePath: imgPath, dpi: 150 });
      }
    }

    if (pageImages.length === 0) {
      throw new ProcessingEngineError("No pages could be prepared for OCR.", "OCR_EMPTY");
    }

    await onProgress(25, `Initializing Tesseract (${language}) engine`);
    const worker = await createWorker(language);
    const pageResults: OcrPageResult[] = [];

    try {
      for (let i = 0; i < pageImages.length; i++) {
        if (signal?.aborted) {
          throw new ProcessingEngineError("OCR job was cancelled.", "JOB_CANCELLED");
        }
        const item = pageImages[i]!;
        const recognition = await worker.recognize(item.imagePath);
        const data = recognition.data as unknown as {
          text?: string;
          confidence?: number;
          words?: Array<{
            text: string;
            bbox?: { x0: number; y0: number; x1: number; y1: number };
          }>;
        };

        const words = (data.words ?? [])
          .filter((w) => w.text?.trim() && w.bbox)
          .map((w) => ({
            text: w.text.trim(),
            x0: w.bbox!.x0,
            y0: w.bbox!.y0,
            x1: w.bbox!.x1,
            y1: w.bbox!.y1,
          }));

        pageResults.push({
          page: i + 1,
          imagePath: item.imagePath,
          dpi: item.dpi,
          text: (data.text ?? "").trim(),
          confidence: Math.round(data.confidence ?? 0),
          words,
        });

        await onProgress(
          25 + Math.round(((i + 1) / pageImages.length) * 55),
          `Recognized page ${i + 1}/${pageImages.length}`,
        );
      }
    } finally {
      await worker.terminate();
    }

    const stem = path.parse(inputs[0]!.safeName).name;
    const fullText = pageResults
      .map((p) =>
        pageResults.length > 1 ? `--- Page ${p.page} ---\n${p.text}` : p.text,
      )
      .join("\n\n");
    const avgConfidence =
      Math.round(
        pageResults.reduce((acc, p) => acc + p.confidence, 0) / Math.max(1, pageResults.length),
      ) || 0;

    if (outputFormat === "txt") {
      return {
        fileName: sanitizeFilename(`${stem}-ocr.txt`, "txt"),
        extension: "txt",
        mimeType: "text/plain",
        buffer: Buffer.from(fullText, "utf-8"),
        pageCount: pageResults.length,
        summary: {
          pageCount: pageResults.length,
          averageConfidence: avgConfidence,
          textPreview: fullText.slice(0, 4000),
        },
      };
    }

    if (outputFormat === "docx") {
      const paragraphs = fullText
        .split(/\r?\n/)
        .map(
          (line) =>
            new Paragraph({
              children: [new TextRun({ text: line, size: 22 })],
              spacing: { after: 100 },
            }),
        );
      const doc = new Document({ sections: [{ children: paragraphs }] });
      const docxBuf = Buffer.from(await Packer.toBuffer(doc));
      return {
        fileName: sanitizeFilename(`${stem}-ocr.docx`, "docx"),
        extension: "docx",
        mimeType: canonicalMimeForExtension("docx"),
        buffer: docxBuf,
        pageCount: pageResults.length,
        summary: {
          pageCount: pageResults.length,
          averageConfidence: avgConfidence,
          textPreview: fullText.slice(0, 4000),
        },
      };
    }

    if (outputFormat === "json") {
      // Document Intelligence Extraction (emails, dates, amounts, headings, per-page OCR)
      const emails = Array.from(
        new Set(fullText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? []),
      );
      const dates = Array.from(
        new Set(
          fullText.match(
            /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4})\b/gi,
          ) ?? [],
        ),
      );
      const amounts = Array.from(
        new Set(fullText.match(/(?:\$|EUR|USD|£)\s?\d[\d,]*(?:\.\d{2})?/g) ?? []),
      );
      const payload = {
        documentName: inputs[0]!.originalName,
        language,
        pageCount: pageResults.length,
        averageConfidence: avgConfidence,
        extractedEntities: {
          emails,
          dates,
          monetaryAmounts: amounts,
          wordCount: fullText.split(/\s+/).filter(Boolean).length,
        },
        pages: pageResults.map((p) => ({
          page: p.page,
          confidence: p.confidence,
          text: p.text,
        })),
      };
      return {
        fileName: sanitizeFilename(`${stem}-intelligence.json`, "json"),
        extension: "json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(payload, null, 2), "utf-8"),
        pageCount: pageResults.length,
        summary: {
          pageCount: pageResults.length,
          averageConfidence: avgConfidence,
          extractedEntities: payload.extractedEntities,
          textPreview: fullText.slice(0, 4000),
        },
      };
    }

    // Default: Searchable PDF with embedded invisible selectable text layer
    await onProgress(86, "Embedding selectable OCR text layer into searchable PDF");
    const searchablePdfPath = path.join(tempDir, "searchable.pdf");
    await invokePythonEngine({
      scriptName: "pdf_engine.py",
      tempDir,
      signal,
      spec: {
        operation: "build-searchable-pdf",
        outputPath: searchablePdfPath,
        pages: pageResults.map((p) => ({
          imagePath: p.imagePath,
          dpi: p.dpi,
          text: p.text,
          words: p.words,
        })),
      },
    });
    const pdfBuf = await fs.readFile(searchablePdfPath);
    return {
      fileName: sanitizeFilename(`${stem}-searchable.pdf`, "pdf"),
      extension: "pdf",
      mimeType: "application/pdf",
      buffer: pdfBuf,
      pageCount: pageResults.length,
      summary: {
        pageCount: pageResults.length,
        averageConfidence: avgConfidence,
        searchablePdf: true,
        textPreview: fullText.slice(0, 4000),
      },
    };
  });
}
