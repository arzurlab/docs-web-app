import fs from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import sharp from "sharp";
import { getAppConfig } from "@ekasaar/config";
import { assertSafeExternalUrl, isValidCssColor, sanitizeFilename } from "@ekasaar/validation";
import { normalizeImageInputForSharp } from "./image-processor";
import {
  ProcessingEngineError,
  invokeWarmAiWorker,
  withIsolatedTempDir,
} from "./python-bridge";
import type { ProcessorContext, ProcessorInputFile, ProcessorOutputArtifact } from "./types";

export interface AiSegmentationProvider {
  readonly name: string;
  segmentForegroundPng(inputPng: Buffer, signal?: AbortSignal): Promise<Buffer>;
}

export class PythonRembgSegmentationProvider implements AiSegmentationProvider {
  readonly name = "python-rembg";
  private readonly modelName: string;

  constructor(modelName?: string) {
    this.modelName = modelName || getAppConfig().ai.modelName;
  }

  async segmentForegroundPng(inputPng: Buffer, signal?: AbortSignal): Promise<Buffer> {
    return withIsolatedTempDir(async (tempDir) => {
      const inputPath = path.join(tempDir, "input.png");
      const outputPath = path.join(tempDir, "cutout.png");
      await fs.writeFile(inputPath, inputPng);

      await invokeWarmAiWorker({
        timeoutMs: 180_000,
        signal,
        spec: {
          inputPath,
          outputPath,
          modelName: this.modelName,
          alphaMatting: false,
        },
      });

      return fs.readFile(outputPath);
    });
  }
}

export class HttpInferenceSegmentationProvider implements AiSegmentationProvider {
  readonly name = "http-inference";
  private readonly endpointUrl: string;
  private readonly apiKey: string;

  constructor(endpointUrl?: string, apiKey?: string) {
    const cfg = getAppConfig();
    const url = endpointUrl ?? cfg.ai.inferenceUrl;
    const key = apiKey ?? cfg.ai.apiKey;
    if (!url || !key) {
      throw new ProcessingEngineError(
        "HTTP AI inference provider requires AI_INFERENCE_URL and AI_API_KEY.",
        "AI_PROVIDER_UNCONFIGURED",
      );
    }
    assertSafeExternalUrl(url);
    this.endpointUrl = url;
    this.apiKey = key;
  }

  async segmentForegroundPng(inputPng: Buffer, signal?: AbortSignal): Promise<Buffer> {
    const res = await fetch(this.endpointUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "image/png",
        Accept: "image/png",
      },
      body: new Uint8Array(inputPng),
      signal,
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new ProcessingEngineError(
        `AI inference service returned HTTP ${res.status}: ${detail.slice(0, 240)}`,
        "AI_UPSTREAM_ERROR",
      );
    }

    return Buffer.from(await res.arrayBuffer());
  }
}

let customAiProviderOverride: AiSegmentationProvider | null = null;

/**
 * Allows injecting a verified AI segmentation provider instance (e.g., in integration tests
 * or custom inference plugins) without ever simulating results in production.
 */
export function setAiSegmentationProviderOverride(provider: AiSegmentationProvider | null): void {
  customAiProviderOverride = provider;
}

export function resolveAiSegmentationProvider(): AiSegmentationProvider {
  if (customAiProviderOverride) return customAiProviderOverride;
  const cfg = getAppConfig();
  if (cfg.ai.provider === "disabled") {
    throw new ProcessingEngineError(
      "AI Background Removal is disabled in server configuration.",
      "AI_PROVIDER_DISABLED",
    );
  }
  if (cfg.ai.provider === "http-inference") {
    return new HttpInferenceSegmentationProvider();
  }
  return new PythonRembgSegmentationProvider();
}

const VALID_BACKGROUND_MODES = new Set(["transparent", "solid", "blur", "custom"]);

function sanitizeBlurSigma(value: unknown, defaultValue = 14): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return defaultValue;
  return Math.max(2, Math.min(50, num));
}

function sanitizeEdgeFeather(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(5, num));
}

function validateBackgroundColor(value: string): string {
  const trimmed = value.trim();
  if (!isValidCssColor(trimmed)) {
    throw new ProcessingEngineError(
      `Invalid backgroundColor "${value}". Provide a valid CSS hex color (e.g. #ffffff) or standard CSS color name.`,
      "INVALID_BACKGROUND_COLOR",
    );
  }
  return trimmed;
}

async function compositeCutoutBackdrop(params: {
  originalPng: Buffer;
  cutoutPng: Buffer;
  backgroundMode: string;
  backgroundColor: string;
  blurSigma: number;
  edgeFeather: number;
  customBackground?: ProcessorInputFile;
}): Promise<{ buffer: Buffer; width: number; height: number }> {
  let refinedCutout = params.cutoutPng;
  const meta = await sharp(params.cutoutPng).metadata();
  const width = meta.width ?? 800;
  const height = meta.height ?? 800;

  const safeEdgeFeather = sanitizeEdgeFeather(params.edgeFeather);

  // Optional subtle alpha channel feathering for clean anti-aliased edges
  if (safeEdgeFeather > 0) {
    const featherSigma = Math.max(0.3, Math.min(5, safeEdgeFeather));
    const { data, info } = await sharp(params.cutoutPng)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const pixelCount = info.width * info.height;
    const alphaPlane = Buffer.alloc(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      alphaPlane[i] = data[i * 4 + 3]!;
    }
    const { data: blurredAlpha, info: blurredInfo } = await sharp(alphaPlane, {
      raw: { width: info.width, height: info.height, channels: 1 },
    })
      .blur(featherSigma)
      .toColourspace("b-w")
      .raw()
      .toBuffer({ resolveWithObject: true });

    // Clamp feathered alpha to the original mask (inward-only feathering) so
    // blurring never expands alpha outward into transparent background pixels.
    const stride = blurredInfo.channels;
    for (let i = 0; i < pixelCount; i++) {
      const originalAlpha = alphaPlane[i]!;
      const featheredAlpha = blurredAlpha[i * stride]!;
      data[i * 4 + 3] = Math.min(originalAlpha, featheredAlpha);
    }
    refinedCutout = await sharp(data, {
      raw: { width: info.width, height: info.height, channels: 4 },
    })
      .png()
      .toBuffer();
  }

  if (params.backgroundMode === "solid") {
    const safeColor = validateBackgroundColor(params.backgroundColor || "#ffffff");
    const out = await sharp({
      create: {
        width,
        height,
        channels: 4,
        background: safeColor,
      },
    })
      .composite([{ input: refinedCutout, blend: "over" }])
      .png()
      .toBuffer();
    return { buffer: out, width, height };
  }

  if (params.backgroundMode === "blur") {
    const safeBlurSigma = sanitizeBlurSigma(params.blurSigma, 14);
    const blurredBg = await sharp(params.originalPng)
      .resize(width, height, { fit: "cover" })
      .blur(safeBlurSigma)
      .png()
      .toBuffer();
    const out = await sharp(blurredBg)
      .composite([{ input: refinedCutout, blend: "over" }])
      .png()
      .toBuffer();
    return { buffer: out, width, height };
  }

  if (params.backgroundMode === "custom") {
    if (!params.customBackground) {
      throw new ProcessingEngineError(
        'A custom backdrop image is required when backgroundMode is "custom".',
        "MISSING_CUSTOM_BACKDROP",
      );
    }
    const normBg = await normalizeImageInputForSharp(params.customBackground);
    const resizedBg = await sharp(normBg)
      .rotate()
      .resize(width, height, { fit: "cover" })
      .png()
      .toBuffer();
    const out = await sharp(resizedBg)
      .composite([{ input: refinedCutout, blend: "over" }])
      .png()
      .toBuffer();
    return { buffer: out, width, height };
  }

  return { buffer: refinedCutout, width, height };
}

/**
 * Caps segmentation inference input to the neural model's native resolution (<= 1024px)
 * so oversized photos never waste CPU/RAM, while smoothly upscaling ONLY the 1-channel
 * alpha mask (Lanczos3) and applying it to the untouched full-resolution original RGB image.
 */
async function segmentForegroundPreservingFullRes(
  normalizedPng: Buffer,
  provider: AiSegmentationProvider,
  signal?: AbortSignal,
): Promise<Buffer> {
  const maxInferenceDim = getAppConfig().ai.maxInferenceDimension;
  const origMeta = await sharp(normalizedPng).metadata();
  const origWidth = origMeta.width ?? 0;
  const origHeight = origMeta.height ?? 0;

  if (origWidth <= 0 || origHeight <= 0 || Math.max(origWidth, origHeight) <= maxInferenceDim) {
    return provider.segmentForegroundPng(normalizedPng, signal);
  }

  const inferenceInputPng = await sharp(normalizedPng)
    .resize({
      width: maxInferenceDim,
      height: maxInferenceDim,
      fit: "inside",
      withoutEnlargement: true,
      kernel: sharp.kernel.lanczos3,
    })
    .png()
    .toBuffer();

  const smallCutoutPng = await provider.segmentForegroundPng(inferenceInputPng, signal);

  // Upscale ONLY the 1-channel alpha mask back to full original dimensions with Lanczos3
  const { data: alphaData, info: alphaInfo } = await sharp(smallCutoutPng)
    .ensureAlpha()
    .extractChannel("alpha")
    .resize(origWidth, origHeight, {
      fit: "fill",
      kernel: sharp.kernel.lanczos3,
    })
    .toColourspace("b-w")
    .raw()
    .toBuffer({ resolveWithObject: true });

  // Apply the upscaled alpha mask onto the untouched original full-res RGB pixels
  const { data: origRgba, info: origInfo } = await sharp(normalizedPng)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixelCount = origInfo.width * origInfo.height;
  const alphaStride = alphaInfo.channels;
  for (let i = 0; i < pixelCount; i++) {
    origRgba[i * 4 + 3] = alphaData[i * alphaStride]!;
  }

  return sharp(origRgba, {
    raw: { width: origInfo.width, height: origInfo.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

export async function executeAiBackgroundRemovalTool(
  ctx: ProcessorContext,
): Promise<ProcessorOutputArtifact> {
  const { inputs, auxiliaryInputs, options, onProgress, signal } = ctx;
  if (inputs.length === 0) {
    throw new ProcessingEngineError("At least one image is required.", "MISSING_INPUT");
  }

  const backgroundMode = String(options.backgroundMode || "transparent");
  if (!VALID_BACKGROUND_MODES.has(backgroundMode)) {
    throw new ProcessingEngineError(
      `Unsupported backgroundMode "${backgroundMode}". Expected transparent, solid, blur, or custom.`,
      "INVALID_BACKGROUND_MODE",
    );
  }

  const rawBackgroundColor = String(options.backgroundColor || "#ffffff");
  const backgroundColor =
    backgroundMode === "solid" ? validateBackgroundColor(rawBackgroundColor) : rawBackgroundColor;
  const blurSigma =
    options.blurSigma === undefined ? 18 : sanitizeBlurSigma(options.blurSigma, 14);
  const edgeFeather =
    options.edgeFeather === undefined ? 0.8 : sanitizeEdgeFeather(options.edgeFeather);
  const customBg = auxiliaryInputs[0];

  if (backgroundMode === "custom" && !customBg) {
    throw new ProcessingEngineError(
      'A custom backdrop image is required when backgroundMode is "custom".',
      "MISSING_CUSTOM_BACKDROP",
    );
  }

  const provider = resolveAiSegmentationProvider();

  if (inputs.length === 1) {
    const first = inputs[0]!;
    await onProgress(15, `Preparing image for ${provider.name} neural segmentation`);
    const normalizedPng = await sharp(await normalizeImageInputForSharp(first))
      .rotate()
      .png()
      .toBuffer();

    await onProgress(35, "Running foreground subject segmentation");
    const cutoutPng = await segmentForegroundPreservingFullRes(normalizedPng, provider, signal);

    await onProgress(80, "Refining edges and compositing background");
    const finalImg = await compositeCutoutBackdrop({
      originalPng: normalizedPng,
      cutoutPng,
      backgroundMode,
      backgroundColor,
      blurSigma,
      edgeFeather,
      customBackground: customBg,
    });

    const stem = path.parse(first.safeName).name;
    return {
      fileName: sanitizeFilename(`${stem}-nobg.png`, "png"),
      extension: "png",
      mimeType: "image/png",
      buffer: finalImg.buffer,
      width: finalImg.width,
      height: finalImg.height,
      summary: {
        aiProvider: provider.name,
        backgroundMode,
        width: finalImg.width,
        height: finalImg.height,
      },
    };
  }

  // Batch AI Background Removal -> ZIP
  const zip = new JSZip();
  for (let i = 0; i < inputs.length; i++) {
    const item = inputs[i]!;
    await onProgress(
      10 + Math.round((i / inputs.length) * 80),
      `Segmenting image ${i + 1}/${inputs.length} via ${provider.name}`,
    );
    const normalizedPng = await sharp(await normalizeImageInputForSharp(item))
      .rotate()
      .png()
      .toBuffer();
    const cutoutPng = await segmentForegroundPreservingFullRes(normalizedPng, provider, signal);
    const composited = await compositeCutoutBackdrop({
      originalPng: normalizedPng,
      cutoutPng,
      backgroundMode,
      backgroundColor,
      blurSigma,
      edgeFeather,
      customBackground: customBg,
    });
    const stem = path.parse(item.safeName).name;
    zip.file(`${String(i + 1).padStart(2, "0")}-${stem}-nobg.png`, composited.buffer);
  }

  const zipBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  return {
    fileName: sanitizeFilename("batch-background-removed.zip", "zip"),
    extension: "zip",
    mimeType: "application/zip",
    buffer: zipBuf,
    summary: { aiProvider: provider.name, batchCount: inputs.length, backgroundMode },
  };
}
