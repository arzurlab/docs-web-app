import { QUEUE_NAMES, type ConversionPairDefinition } from "./types";

const MB = 1024 * 1024;

function buildPairs(): ConversionPairDefinition[] {
  const pairs: ConversionPairDefinition[] = [];
  const add = (pair: Omit<ConversionPairDefinition, "pairKey">) => {
    pairs.push({
      ...pair,
      pairKey: `${pair.sourceFormat}:${pair.targetFormat}`,
    });
  };

  // 1. Data Conversions: CSV, TSV, JSON, XML, YAML
  const dataFormats = ["csv", "tsv", "json", "xml", "yaml"] as const;
  for (const src of dataFormats) {
    for (const dst of dataFormats) {
      if (src === dst) continue;
      add({
        sourceFormat: src,
        targetFormat: dst,
        category: "data",
        processingEngine: "structured-data-engine (xlsx + js-yaml + fast-xml-parser)",
        workerQueue: QUEUE_NAMES.CONVERSION,
        isLossy: (src === "json" || src === "xml" || src === "yaml") && (dst === "csv" || dst === "tsv"),
        requiresOcr: false,
        maxFileSizeBytes: 25 * MB,
        supportedFeatures: ["UTF-8 encoding", "Automatic tabular/object normalization", "Schema validation"],
        limitations:
          dst === "csv" || dst === "tsv"
            ? ["Deeply nested objects are flattened using dot-notation keys"]
            : ["Preserves hierarchical structure"],
      });
    }
    // Data -> XLSX and Data -> PDF / HTML / MD
    add({
      sourceFormat: src,
      targetFormat: "xlsx",
      category: "data",
      processingEngine: "xlsx + exceljs",
      workerQueue: QUEUE_NAMES.CONVERSION,
      isLossy: false,
      requiresOcr: false,
      maxFileSizeBytes: 25 * MB,
      supportedFeatures: ["Header row formatting", "Typed numeric/string cells"],
      limitations: ["Nested JSON/YAML objects flatten to tabular columns"],
    });
    add({
      sourceFormat: src,
      targetFormat: "pdf",
      category: "data",
      processingEngine: "pymupdf-story",
      workerQueue: QUEUE_NAMES.CONVERSION,
      isLossy: true,
      requiresOcr: false,
      maxFileSizeBytes: 25 * MB,
      supportedFeatures: ["Paginated grid rendering", "UTF-8 typography"],
      limitations: ["Very wide tables wrap cell values to fit printable width"],
    });
  }

  // 2. Image Conversions
  const rasterInputs = ["jpg", "jpeg", "png", "webp", "avif", "tiff", "gif", "bmp", "svg", "ico"];
  const rasterOutputs = ["png", "jpg", "webp", "avif", "tiff", "gif", "bmp", "ico", "pdf"];
  for (const src of rasterInputs) {
    for (const dst of rasterOutputs) {
      if (src === dst || (src === "jpeg" && dst === "jpg")) continue;
      const lossyTargets = new Set(["jpg", "webp", "avif", "gif", "ico"]);
      add({
        sourceFormat: src,
        targetFormat: dst,
        category: "image",
        processingEngine: dst === "pdf" ? "sharp + pdf-lib" : "sharp",
        workerQueue: QUEUE_NAMES.IMAGE,
        isLossy: lossyTargets.has(dst),
        requiresOcr: false,
        maxFileSizeBytes: 35 * MB,
        supportedFeatures: [
          "Color space normalization to sRGB",
          dst === "png" || dst === "webp" || dst === "avif" || dst === "ico"
            ? "Alpha transparency preserved"
            : "Transparent pixels composited over white backdrop",
        ],
        limitations:
          dst === "ico"
            ? ["Resized to standard 256x256 / 64x64 / 32x32 / 16x16 icon frames"]
            : dst === "jpg" || dst === "bmp"
              ? ["Does not support alpha transparency or animation"]
              : ["SVG inputs are rasterized at high DPI after XSS sanitization"],
      });
    }
  }

  // 3. Document & Office Conversions
  const textDocs = ["txt", "md", "html", "docx", "rtf", "odt"];
  for (const src of textDocs) {
    for (const dst of ["pdf", "docx", "html", "md", "txt", "epub"]) {
      if (src === dst) continue;
      add({
        sourceFormat: src,
        targetFormat: dst,
        category: src === "docx" || src === "rtf" || src === "odt" ? "office" : "document",
        processingEngine: "mammoth + marked + docx + pymupdf-story",
        workerQueue: QUEUE_NAMES.CONVERSION,
        isLossy: dst === "txt" || dst === "md",
        requiresOcr: false,
        maxFileSizeBytes: 35 * MB,
        supportedFeatures: ["Paragraphs, headings, lists, and basic tables", "UTF-8 text preservation"],
        limitations: [
          "Complex floating Word macros, SmartArt, or proprietary fonts render using standard sans-serif fallback unless LibreOffice headless is active in container",
        ],
      });
    }
  }

  // EPUB & CBZ -> PDF / TXT / HTML / ZIP
  add({
    sourceFormat: "epub",
    targetFormat: "pdf",
    category: "document",
    processingEngine: "jszip + pymupdf-story",
    workerQueue: QUEUE_NAMES.CONVERSION,
    isLossy: true,
    requiresOcr: false,
    maxFileSizeBytes: 40 * MB,
    supportedFeatures: ["XHTML spine extraction", "Paginated A4 chapter rendering"],
    limitations: ["DRM-encrypted EPUB files cannot be converted"],
  });
  add({
    sourceFormat: "epub",
    targetFormat: "txt",
    category: "document",
    processingEngine: "jszip + html-text-extractor",
    workerQueue: QUEUE_NAMES.CONVERSION,
    isLossy: true,
    requiresOcr: false,
    maxFileSizeBytes: 40 * MB,
    supportedFeatures: ["Full chapter plain-text extraction"],
    limitations: ["Strips images and CSS styling"],
  });
  add({
    sourceFormat: "cbz",
    targetFormat: "pdf",
    category: "document",
    processingEngine: "jszip + sharp + pdf-lib",
    workerQueue: QUEUE_NAMES.CONVERSION,
    isLossy: false,
    requiresOcr: false,
    maxFileSizeBytes: 50 * MB,
    supportedFeatures: ["Natural page order sorting", "Full-bleed image pages"],
    limitations: ["Only raster comic pages (JPG/PNG/WebP) inside CBZ are embedded"],
  });

  // Spreadsheets: XLSX, XLS, ODS -> CSV, TSV, JSON, HTML, PDF, XLSX
  for (const src of ["xlsx", "xls", "ods"]) {
    for (const dst of ["pdf", "csv", "tsv", "json", "html", "xlsx"]) {
      if (src === dst) continue;
      add({
        sourceFormat: src,
        targetFormat: dst,
        category: "office",
        processingEngine: dst === "pdf" ? "xlsx + pymupdf-story" : "xlsx",
        workerQueue: QUEUE_NAMES.CONVERSION,
        isLossy: dst === "csv" || dst === "tsv" || dst === "pdf",
        requiresOcr: false,
        maxFileSizeBytes: 35 * MB,
        supportedFeatures: ["Calculated cell values", "Multi-row tabular structure"],
        limitations:
          dst === "csv" || dst === "tsv"
            ? ["Exports first worksheet only; formulas become static values"]
            : ["Charts and VBA macros are not executed"],
      });
    }
  }

  // PDF -> DOCX, XLSX, PPTX, TXT, HTML, MD, CSV, PNG, JPG, WEBP, TIFF, SVG
  for (const dst of ["docx", "xlsx", "pptx", "txt", "html", "md", "csv", "png", "jpg", "webp", "tiff", "svg"]) {
    add({
      sourceFormat: "pdf",
      targetFormat: dst,
      category: "document",
      processingEngine:
        dst === "docx"
          ? "pymupdf + docx"
          : dst === "xlsx" || dst === "csv"
            ? "pdfplumber + exceljs"
            : dst === "pptx"
              ? "pymupdf + pptxgenjs"
              : "pymupdf + sharp",
      workerQueue: QUEUE_NAMES.CONVERSION,
      isLossy: true,
      requiresOcr: dst === "docx" || dst === "txt" || dst === "md",
      maxFileSizeBytes: 50 * MB,
      supportedFeatures: [
        "Multi-page document support",
        dst === "png" || dst === "jpg" || dst === "webp" || dst === "tiff" || dst === "svg"
          ? "ZIP bundle output for multi-page PDFs"
          : "Structured content extraction",
      ],
      limitations: [
        "Scanned image-only PDFs require OCR for editable text/table extraction",
        "Complex multi-column magazine layouts may linearize into sequential blocks",
      ],
    });
  }

  // Archives: ZIP <-> TAR <-> GZ
  const archiveFormats = ["zip", "tar", "gz"];
  for (const src of archiveFormats) {
    for (const dst of archiveFormats) {
      if (src === dst) continue;
      add({
        sourceFormat: src,
        targetFormat: dst,
        category: "archive",
        processingEngine: "jszip + tar + node:zlib",
        workerQueue: QUEUE_NAMES.CONVERSION,
        isLossy: false,
        requiresOcr: false,
        maxFileSizeBytes: 50 * MB,
        supportedFeatures: ["ZIP bomb compression-ratio & path-traversal protection", "Preserves relative paths"],
        limitations: ["Password-encrypted archives and symlinks are rejected for security"],
      });
    }
  }

  return pairs;
}

export const CONVERSION_REGISTRY: ConversionPairDefinition[] = buildPairs();

export function findConversionPair(
  sourceFormat: string,
  targetFormat: string,
): ConversionPairDefinition | undefined {
  const src = sourceFormat.toLowerCase().replace(/^\./, "");
  const dst = targetFormat.toLowerCase().replace(/^\./, "");
  const normalizedSrc = src === "yml" ? "yaml" : src;
  const normalizedDst = dst === "yml" ? "yaml" : dst === "jpeg" ? "jpg" : dst;
  return CONVERSION_REGISTRY.find(
    (item) => item.sourceFormat === normalizedSrc && item.targetFormat === normalizedDst,
  );
}

export function getSupportedTargetsForSource(sourceFormat: string): ConversionPairDefinition[] {
  const src = sourceFormat.toLowerCase().replace(/^\./, "");
  const normalizedSrc = src === "yml" ? "yaml" : src;
  return CONVERSION_REGISTRY.filter((item) => item.sourceFormat === normalizedSrc);
}
