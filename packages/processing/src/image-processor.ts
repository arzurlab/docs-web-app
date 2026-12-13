import path from "node:path";
import JSZip from "jszip";
import sharp, { type OverlayOptions, type Sharp } from "sharp";
import { canonicalMimeForExtension, sanitizeFilename } from "@ekasaar/validation";
import { ProcessingEngineError } from "./python-bridge";
import type { ProcessorContext, ProcessorInputFile, ProcessorOutputArtifact } from "./types";

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Encodes raw RGBA pixels into a standards-compliant 32-bit BGRA BMP buffer.
 */
function encodeRgbaToBmp(rgba: Buffer, width: number, height: number): Buffer {
  const pixelDataSize = width * height * 4;
  const headerSize = 14 + 40;
  const fileSize = headerSize + pixelDataSize;
  const bmp = Buffer.alloc(fileSize);

  // BITMAPFILEHEADER (14 bytes)
  bmp.write("BM", 0, 2, "ascii");
  bmp.writeUInt32LE(fileSize, 2);
  bmp.writeUInt32LE(0, 6);
  bmp.writeUInt32LE(headerSize, 10);

  // BITMAPINFOHEADER (40 bytes)
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(width, 18);
  bmp.writeInt32LE(-height, 22); // negative = top-down row order
  bmp.writeUInt16LE(1, 26); // planes
  bmp.writeUInt16LE(32, 28); // 32 bpp BGRA
  bmp.writeUInt32LE(0, 30); // BI_RGB
  bmp.writeUInt32LE(pixelDataSize, 34);
  bmp.writeInt32LE(2835, 38);
  bmp.writeInt32LE(2835, 42);
  bmp.writeUInt32LE(0, 46);
  bmp.writeUInt32LE(0, 50);

  let dstOffset = headerSize;
  for (let i = 0; i < rgba.length; i += 4) {
    bmp[dstOffset] = rgba[i + 2]!; // B
    bmp[dstOffset + 1] = rgba[i + 1]!; // G
    bmp[dstOffset + 2] = rgba[i]!; // R
    bmp[dstOffset + 3] = rgba[i + 3]!; // A
    dstOffset += 4;
  }
  return bmp;
}

/**
 * Wraps a 64x64 PNG frame inside a valid Windows/Web `.ico` container.
 */
async function encodeToIco(sourceBuffer: Buffer): Promise<Buffer> {
  const png64 = await sharp(sourceBuffer)
    .resize(64, 64, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

  const header = Buffer.alloc(6 + 16);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(1, 4); // 1 image

  header.writeUInt8(64, 6); // width
  header.writeUInt8(64, 7); // height
  header.writeUInt8(0, 8); // palette
  header.writeUInt8(0, 9); // reserved
  header.writeUInt16LE(1, 10); // color planes
  header.writeUInt16LE(32, 12); // bpp
  header.writeUInt32LE(png64.byteLength, 14); // size
  header.writeUInt32LE(22, 18); // offset

  return Buffer.concat([header, png64]);
}

/**
 * Decodes simple 24/32-bit BMP or ICO buffers into PNG when Sharp lacks native BMP/ICO decoder on Windows.
 */
export async function normalizeImageInputForSharp(file: ProcessorInputFile): Promise<Buffer> {
  const ext = file.extension.toLowerCase();
  if (ext === "ico" && file.buffer.length > 22) {
    const imgSize = file.buffer.readUInt32LE(14);
    const imgOffset = file.buffer.readUInt32LE(18);
    if (imgOffset + imgSize <= file.buffer.length) {
      const slice = file.buffer.subarray(imgOffset, imgOffset + imgSize);
      // PNG-encoded ICO entry starts with 0x89 50 4E 47
      if (slice[0] === 0x89 && slice[1] === 0x50) {
        return Buffer.from(slice);
      }
    }
  }
  if (ext === "bmp" && file.buffer.length > 54 && file.buffer.toString("ascii", 0, 2) === "BM") {
    const pixelOffset = file.buffer.readUInt32LE(10);
    const width = file.buffer.readInt32LE(18);
    const rawHeight = file.buffer.readInt32LE(22);
    const bpp = file.buffer.readUInt16LE(28);
    const topDown = rawHeight < 0;
    const height = Math.abs(rawHeight);

    if ((bpp === 24 || bpp === 32) && width > 0 && height > 0 && width <= 8192 && height <= 8192) {
      const bytesPerPixel = bpp / 8;
      const rowStride = Math.ceil((width * bytesPerPixel) / 4) * 4;
      const rgba = Buffer.alloc(width * height * 4);

      for (let y = 0; y < height; y++) {
        const srcRow = topDown ? y : height - 1 - y;
        const rowStart = pixelOffset + srcRow * rowStride;
        for (let x = 0; x < width; x++) {
          const s = rowStart + x * bytesPerPixel;
          const d = (y * width + x) * 4;
          rgba[d] = file.buffer[s + 2] ?? 0;
          rgba[d + 1] = file.buffer[s + 1] ?? 0;
          rgba[d + 2] = file.buffer[s] ?? 0;
          rgba[d + 3] = bpp === 32 ? (file.buffer[s + 3] ?? 255) : 255;
        }
      }

      return sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
    }
  }
  return file.buffer;
}

export async function encodeSharpPipelineToFormat(
  pipeline: Sharp,
  targetFormat: string,
  quality = 85,
  stripMetadata = true,
): Promise<{ buffer: Buffer; ext: string; width?: number; height?: number }> {
  const fmt = targetFormat.toLowerCase() === "jpeg" ? "jpg" : targetFormat.toLowerCase();
  const working = stripMetadata ? pipeline : pipeline.withMetadata();

  if (fmt === "ico") {
    const pngBuf = await working.png().toBuffer();
    const icoBuf = await encodeToIco(pngBuf);
    return { buffer: icoBuf, ext: "ico", width: 64, height: 64 };
  }

  if (fmt === "bmp") {
    const { data, info } = await working
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const bmpBuf = encodeRgbaToBmp(data, info.width, info.height);
    return { buffer: bmpBuf, ext: "bmp", width: info.width, height: info.height };
  }

  let formatted: Sharp;
  if (fmt === "jpg") {
    formatted = working.flatten({ background: "#ffffff" }).jpeg({ quality, mozjpeg: true });
  } else if (fmt === "webp") {
    formatted = working.webp({ quality });
  } else if (fmt === "avif") {
    formatted = working.avif({ quality });
  } else if (fmt === "tiff") {
    formatted = working.tiff({ quality });
  } else if (fmt === "gif") {
    formatted = working.gif();
  } else {
    formatted = working.png({ compressionLevel: 9, palette: quality < 90 });
  }

  const { data, info } = await formatted.toBuffer({ resolveWithObject: true });
  return {
    buffer: data,
    ext: fmt === "jpg" || fmt === "webp" || fmt === "avif" || fmt === "tiff" || fmt === "gif" ? fmt : "png",
    width: info.width,
    height: info.height,
  };
}

async function processSingleImage(
  toolSlug: string,
  input: ProcessorInputFile,
  options: Record<string, unknown>,
): Promise<{ buffer: Buffer; ext: string; width?: number; height?: number }> {
  const normalizedBuf = await normalizeImageInputForSharp(input);
  const animated = input.extension.toLowerCase() === "gif";
  let img = sharp(normalizedBuf, { animated });
  const meta = await img.metadata();
  const srcExt = input.extension.toLowerCase() === "jpeg" ? "jpg" : input.extension.toLowerCase();
  const defaultOutExt = ["png", "jpg", "webp", "avif", "tiff", "gif"].includes(srcExt)
    ? srcExt
    : "png";

  if (toolSlug === "resize-image") {
    const width = Number(options.width || 1200);
    const height = Number(options.height || 0);
    const fit = (options.fit as "inside" | "cover" | "contain" | "fill") || "inside";
    img = img.resize({
      width: width > 0 ? width : undefined,
      height: height > 0 ? height : undefined,
      fit,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    });
    return encodeSharpPipelineToFormat(img, String(options.format || defaultOutExt), 86, false);
  }

  if (toolSlug === "crop-image") {
    const imgW = meta.width ?? 800;
    const imgH = meta.height ?? 600;
    const left = Math.max(0, Math.min(imgW - 1, Number(options.left || 0)));
    const top = Math.max(0, Math.min(imgH - 1, Number(options.top || 0)));
    const width = Math.max(1, Math.min(imgW - left, Number(options.width || Math.floor(imgW / 2))));
    const height = Math.max(1, Math.min(imgH - top, Number(options.height || Math.floor(imgH / 2))));
    img = img.extract({ left, top, width, height });
    return encodeSharpPipelineToFormat(img, String(options.format || defaultOutExt), 88, false);
  }

  if (toolSlug === "rotate-flip-image") {
    const angle = Number(options.angle ?? 90);
    if (angle !== 0) {
      img = img.rotate(angle, { background: { r: 0, g: 0, b: 0, alpha: 0 } });
    }
    if (options.flipVertical === true) img = img.flip();
    if (options.flipHorizontal === true) img = img.flop();
    return encodeSharpPipelineToFormat(img, String(options.format || defaultOutExt), 88, false);
  }

  if (toolSlug === "compress-image") {
    const quality = Math.max(10, Math.min(100, Number(options.quality ?? 78)));
    const strip = options.stripMetadata !== false;
    return encodeSharpPipelineToFormat(img, defaultOutExt, quality, strip);
  }

  if (toolSlug === "convert-image") {
    const targetFormat = String(options.format || "webp").toLowerCase();
    const quality = Math.max(10, Math.min(100, Number(options.quality ?? 85)));
    return encodeSharpPipelineToFormat(img, targetFormat, quality, false);
  }

  if (toolSlug === "edit-image") {
    const brightness = Number(options.brightness ?? 1);
    const saturation = Number(options.saturation ?? 1);
    const contrast = Number(options.contrast ?? 1);
    const blurSigma = Number(options.blur ?? 0);
    const sharpen = Boolean(options.sharpen);
    const grayscale = Boolean(options.grayscale);
    const sepia = Boolean(options.sepia);
    const borderRadius = Math.max(0, Number(options.borderRadius ?? 0));
    const borderWidth = Math.max(0, Number(options.borderWidth ?? 0));
    const borderColor = String(options.borderColor || "#ffffff");
    const watermarkText = String(options.watermarkText || "").trim();
    const stripMetadata = options.stripMetadata !== false;

    if (brightness !== 1 || saturation !== 1) {
      img = img.modulate({ brightness, saturation });
    }
    if (contrast !== 1) {
      img = img.linear(contrast, -(128 * contrast) + 128);
    }
    if (grayscale) {
      img = img.grayscale();
    }
    if (sepia) {
      img = img.recomb([
        [0.393, 0.769, 0.189],
        [0.349, 0.686, 0.168],
        [0.272, 0.534, 0.131],
      ]);
    }
    if (sharpen) {
      img = img.sharpen();
    }
    if (blurSigma >= 0.3) {
      img = img.blur(Math.min(50, blurSigma));
    }

    // Materialize intermediate buffer when applying SVG compositing masks or watermarks
    if (borderRadius > 0 || watermarkText || borderWidth > 0) {
      const intermediate = await img.ensureAlpha().png().toBuffer({ resolveWithObject: true });
      const w = intermediate.info.width;
      const h = intermediate.info.height;
      const composites: OverlayOptions[] = [];

      if (borderRadius > 0) {
        const maskSvg = Buffer.from(
          `<svg width="${w}" height="${h}"><rect x="0" y="0" width="${w}" height="${h}" rx="${borderRadius}" ry="${borderRadius}" fill="#fff"/></svg>`,
        );
        composites.push({ input: maskSvg, blend: "dest-in" });
      }

      if (watermarkText) {
        const fontSize = Math.max(16, Math.round(Math.min(w, h) * 0.055));
        const textSvg = Buffer.from(
          `<svg width="${w}" height="${h}">
            <text x="${w - 24}" y="${h - 24}" text-anchor="end" font-family="sans-serif" font-weight="bold" font-size="${fontSize}" fill="rgba(255,255,255,0.78)" stroke="rgba(0,0,0,0.45)" stroke-width="1.2">${escapeXml(watermarkText)}</text>
          </svg>`,
        );
        composites.push({ input: textSvg, blend: "over" });
      }

      let finalSharp = sharp(intermediate.data).ensureAlpha();
      if (composites.length > 0) {
        finalSharp = finalSharp.composite(composites);
      }
      if (borderWidth > 0) {
        finalSharp = finalSharp.extend({
          top: borderWidth,
          bottom: borderWidth,
          left: borderWidth,
          right: borderWidth,
          background: borderColor,
        });
      }

      const targetExt = borderRadius > 0 ? "png" : String(options.format || defaultOutExt);
      return encodeSharpPipelineToFormat(finalSharp, targetExt, 88, stripMetadata);
    }

    return encodeSharpPipelineToFormat(
      img,
      String(options.format || defaultOutExt),
      88,
      stripMetadata,
    );
  }

  throw new ProcessingEngineError(`Unsupported image tool: ${toolSlug}`, "UNSUPPORTED_IMAGE_TOOL");
}

export async function inspectImageDimensions(
  buffer: Buffer,
): Promise<{ width: number | null; height: number | null }> {
  const meta = await sharp(buffer).metadata();
  return {
    width: meta.width ?? null,
    height: meta.height ?? null,
  };
}

export async function executeImageTool(ctx: ProcessorContext): Promise<ProcessorOutputArtifact> {
  const { toolSlug, inputs, options, onProgress } = ctx;
  if (inputs.length === 0) {
    throw new ProcessingEngineError("At least one image input is required.", "MISSING_INPUT");
  }

  if (inputs.length === 1) {
    await onProgress(25, "Processing image via Sharp/libvips");
    const single = inputs[0]!;
    const out = await processSingleImage(toolSlug, single, options);
    const stem = path.parse(single.safeName).name;
    return {
      fileName: sanitizeFilename(`${stem}-${toolSlug.replace("-image", "")}.${out.ext}`, out.ext),
      extension: out.ext,
      mimeType: canonicalMimeForExtension(out.ext),
      buffer: out.buffer,
      width: out.width,
      height: out.height,
      summary: {
        originalBytes: single.buffer.byteLength,
        outputBytes: out.buffer.byteLength,
        width: out.width,
        height: out.height,
      },
    };
  }

  // Batch processing -> ZIP archive
  const zip = new JSZip();
  let totalOutBytes = 0;
  for (let i = 0; i < inputs.length; i++) {
    const item = inputs[i]!;
    const out = await processSingleImage(toolSlug, item, options);
    const stem = path.parse(item.safeName).name;
    zip.file(`${String(i + 1).padStart(2, "0")}-${stem}.${out.ext}`, out.buffer);
    totalOutBytes += out.buffer.byteLength;
    await onProgress(
      15 + Math.round(((i + 1) / inputs.length) * 75),
      `Processed image ${i + 1}/${inputs.length}`,
    );
  }
  const zipBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  return {
    fileName: sanitizeFilename(`batch-${toolSlug}.zip`, "zip"),
    extension: "zip",
    mimeType: "application/zip",
    buffer: zipBuf,
    summary: { batchCount: inputs.length, totalOutputBytes: totalOutBytes },
  };
}
