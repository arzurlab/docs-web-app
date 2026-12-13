"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  FileArchive,
  Loader2,
  RefreshCcw,
  RotateCcw,
  Sparkles,
  TrendingDown,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { getToolBySlug, type ToolDefinition } from "@ekasaar/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/primitives";
import { DynamicToolIcon } from "@/components/ui/tool-icon";
import { formatBytes } from "@/lib/utils";
import { SmartSummaryCard } from "@/components/tools/smart-summary-card";

export interface OutputFileInfo {
  id: string;
  name: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  downloadUrl: string;
  previewUrl: string;
}

export interface LiveJobSnapshot {
  id: string;
  status: "PENDING" | "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED" | "CANCELLED" | "EXPIRED";
  progress: number;
  stage: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  durationMs: number | null;
  resultSummary: Record<string, unknown> | null;
  outputFile: OutputFileInfo | null;
  outputFiles?: OutputFileInfo[];
}

const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED", "EXPIRED"]);

// Lightweight client-side STORE-mode ZIP builder for multi-file batch downloads
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i]!;
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBlob(entries: Array<{ name: string; data: Uint8Array }>): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const blobParts: BlobPart[] = [...localParts, ...centralParts, eocd].map(
    (part) => part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) as ArrayBuffer,
  );
  return new Blob(blobParts, { type: "application/zip" });
}

function getRecommendedChainTools(
  extension: string,
  relatedTools: ToolDefinition[] | undefined,
  currentToolSlug?: string,
): ToolDefinition[] {
  const ext = extension.toLowerCase();
  const preferredSlugs =
    ext === "pdf"
      ? ["compress-pdf", "protect-pdf", "sign-pdf", "edit-pdf", "watermark-pdf", "split-pdf"]
      : ["png", "jpg", "jpeg", "webp", "gif", "avif"].includes(ext)
        ? ["compress-image", "resize-image", "convert-image", "remove-background", "watermark-image"]
        : ["universal-converter", "pdf-to-word", "compress-pdf"];

  const seen = new Set<string>();
  const result: ToolDefinition[] = [];

  for (const slug of preferredSlugs) {
    if (slug === currentToolSlug || seen.has(slug)) continue;
    const t = getToolBySlug(slug);
    if (t && t.inputFormats.includes(ext)) {
      seen.add(slug);
      result.push(t);
    }
  }

  for (const rel of relatedTools ?? []) {
    if (rel.slug === currentToolSlug || seen.has(rel.slug)) continue;
    if (rel.inputFormats.includes(ext) || result.length < 3) {
      seen.add(rel.slug);
      result.push(rel);
    }
  }

  return result.slice(0, 6);
}

export function JobProgressPanel({
  jobId,
  beforePreviewUrl,
  onReset,
  onCompleted,
  toolName,
  toolSlug,
  toolIcon,
  inputSizeBytes,
  relatedTools,
  accentButtonClass,
  iconBgClass,
}: {
  jobId: string;
  beforePreviewUrl?: string | null;
  onReset: () => void;
  onCompleted?: (snapshot: LiveJobSnapshot) => void;
  toolName?: string;
  toolSlug?: string;
  toolIcon?: string;
  inputSizeBytes?: number;
  relatedTools?: ToolDefinition[];
  accentButtonClass?: string;
  iconBgClass?: string;
}) {
  const [snapshot, setSnapshot] = useState<LiveJobSnapshot | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [sliderPct, setSliderPct] = useState(50);
  const [retryTick, setRetryTick] = useState(0);
  const [zippingAll, setZippingAll] = useState(false);

  // Store onCompleted in a ref so unstable inline callbacks never restart EventSource (P0 #3)
  const onCompletedRef = useRef(onCompleted);
  useEffect(() => {
    onCompletedRef.current = onCompleted;
  }, [onCompleted]);

  useEffect(() => {
    let active = true;
    let completedNotified = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const applyUpdate = (data: LiveJobSnapshot) => {
      if (!active) return;
      setSnapshot(data);
      if (data.status === "COMPLETED" && !completedNotified) {
        completedNotified = true;
        onCompletedRef.current?.(data);
      }
    };

    const es = new EventSource(`/api/jobs/${jobId}/events`);
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as LiveJobSnapshot;
        applyUpdate(parsed);
        if (TERMINAL.has(parsed.status)) {
          es.close();
        }
      } catch {
        // Ignore malformed frame
      }
    };
    es.onerror = () => {
      es.close();
      // Fallback polling if SSE connection drops
      if (!pollTimer) {
        pollTimer = setInterval(async () => {
          try {
            const res = await fetch(`/api/jobs/${jobId}`);
            const json = await res.json();
            if (json?.ok && json.data) {
              applyUpdate(json.data);
              if (TERMINAL.has(json.data.status) && pollTimer) {
                clearInterval(pollTimer);
                pollTimer = null;
              }
            }
          } catch {
            // Ignore transient poll error
          }
        }, 1200);
      }
    };

    return () => {
      active = false;
      es.close();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [jobId, retryTick]);

  // Load inline text/json preview if output is small text or json
  useEffect(() => {
    const out = snapshot?.outputFile;
    if (!out || snapshot?.status !== "COMPLETED") {
      return;
    }
    let active = true;
    if (
      ["txt", "json", "csv", "tsv", "yaml", "xml", "md", "html"].includes(out.extension) &&
      out.sizeBytes < 200_000
    ) {
      fetch(out.downloadUrl)
        .then((r) => r.text())
        .then((t) => {
          if (active) setTextPreview(t.slice(0, 6000));
        })
        .catch(() => {
          if (active) setTextPreview(null);
        });
    }
    return () => {
      active = false;
    };
  }, [snapshot?.outputFile, snapshot?.status]);

  async function handleCancel() {
    try {
      const res = await fetch(`/api/jobs/${jobId}/cancel`, { method: "POST" });
      const json = await res.json();
      if (json?.ok) {
        toast.info("Job cancelled.");
      }
    } catch {
      toast.error("Failed to cancel job.");
    }
  }

  async function handleRetry() {
    try {
      const res = await fetch(`/api/jobs/${jobId}/retry`, { method: "POST" });
      const json = await res.json();
      if (json?.ok) {
        toast.success("Job re-queued.");
        setTextPreview(null);
        setSnapshot((prev) =>
          prev
            ? { ...prev, status: "QUEUED", progress: 5, stage: "Re-queued", errorMessage: null }
            : null,
        );
        // Trigger SSE/polling reconnect (P0 #2)
        setRetryTick((t) => t + 1);
      } else {
        toast.error(json?.error?.message ?? "Failed to retry job.");
      }
    } catch {
      toast.error("Failed to retry job.");
    }
  }

  const isRunning = !snapshot || !TERMINAL.has(snapshot.status);
  const out = snapshot?.outputFile;
  const summarySavedPct =
    typeof snapshot?.resultSummary?.savedPercent === "number"
      ? snapshot.resultSummary.savedPercent
      : null;

  const hasSizeReduction =
    Boolean(out && inputSizeBytes && inputSizeBytes > 0 && out.sizeBytes < inputSizeBytes);
  const computedSavedPct =
    hasSizeReduction && out && inputSizeBytes
      ? summarySavedPct ?? Math.round(((inputSizeBytes - out.sizeBytes) / inputSizeBytes) * 100)
      : summarySavedPct;

  const progressValue = Math.max(0, Math.min(100, snapshot?.progress ?? 0));

  /* ======================== PROCESSING STATE ======================== */
  if (isRunning) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center py-8 sm:py-12 animate-fade-in">
        <Card className="w-full max-w-xl rounded-3xl border-border/80 bg-card/95 p-8 sm:p-10 text-center shadow-lg backdrop-blur-md">
          <div className="relative mx-auto mb-6 flex h-20 w-20 items-center justify-center">
            <span className="absolute inset-0 rounded-full bg-primary/15 animate-ping [animation-duration:2.2s]" />
            <span className="absolute -inset-2 rounded-full bg-primary/5 animate-pulse" />
            <span
              className={`relative flex h-16 w-16 items-center justify-center rounded-2xl shadow-md ${
                iconBgClass ? `${iconBgClass} border border-current/20` : "bg-primary text-primary-foreground"
              }`}
            >
              {toolIcon ? (
                <DynamicToolIcon name={toolIcon} className="h-7 w-7 animate-pulse" />
              ) : (
                <Sparkles className="h-7 w-7 animate-pulse" />
              )}
            </span>
          </div>

          <h3 className="text-xl font-bold tracking-tight text-foreground">
            {toolName ? `Running ${toolName}...` : "Processing your files..."}
          </h3>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {snapshot?.stage ?? "Connecting to background worker..."}
          </p>

          <div className="mt-7 space-y-2.5 text-left">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary/80 px-2.5 py-0.5 font-medium text-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                {snapshot?.status === "PROCESSING" ? "Processing" : "Queued"}
              </span>
              <span className="font-bold tabular-nums text-foreground">{progressValue}%</span>
            </div>
            <div className="relative overflow-hidden rounded-full">
              <Progress value={Math.max(4, progressValue)} className="h-2.5 animate-shimmer" />
            </div>
          </div>

          <div className="mt-6 flex items-center justify-center">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleCancel}
              className="rounded-full text-xs text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            >
              Cancel Processing
            </Button>
          </div>

          <p className="mt-6 border-t border-border/60 pt-4 text-[11px] text-muted-foreground/70">
            Job ID: <code className="font-mono">{jobId}</code>
          </p>
        </Card>
      </div>
    );
  }

  /* ======================== FAILED / CANCELLED / EXPIRED STATE ======================== */
  if (snapshot.status !== "COMPLETED" || !out) {
    const isCancelled = snapshot.status === "CANCELLED";
    return (
      <div className="flex flex-1 flex-col items-center justify-center py-8 sm:py-12 animate-fade-in">
        <Card className="w-full max-w-xl rounded-3xl border-border/80 bg-card/95 p-8 sm:p-10 text-center shadow-lg backdrop-blur-md">
          <div
            className={`mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl ring-8 ${
              isCancelled
                ? "bg-amber-500/12 text-amber-500 ring-amber-500/10"
                : "bg-destructive/12 text-destructive ring-destructive/10"
            }`}
          >
            {isCancelled ? (
              <XCircle className="h-8 w-8" />
            ) : (
              <AlertCircle className="h-8 w-8" />
            )}
          </div>

          <h3 className="text-xl font-bold tracking-tight text-foreground">
            {isCancelled
              ? "Processing Cancelled"
              : snapshot.status === "EXPIRED"
                ? "Job Expired"
                : "Processing Failed"}
          </h3>

          <p className="mt-2 text-sm text-muted-foreground">
            {isCancelled
              ? "This job was stopped before completion. You can retry it anytime."
              : (snapshot.errorMessage ?? "The processing worker reported an unexpected error.")}
          </p>

          {snapshot.errorCode && (
            <div className="mt-3">
              <Badge variant="outline" className="rounded-full font-mono text-[11px]">
                {snapshot.errorCode}
              </Badge>
            </div>
          )}

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            {(snapshot.status === "FAILED" || snapshot.status === "CANCELLED") && (
              <Button size="lg" onClick={handleRetry} className={`rounded-xl shadow-sm ${accentButtonClass ?? ""}`}>
                <RefreshCcw className="h-4 w-4" />
                Try Again
              </Button>
            )}
            <Button variant="outline" size="lg" onClick={onReset} className="rounded-xl">
              <RotateCcw className="h-4 w-4" />
              Choose Different File
            </Button>
          </div>

          <p className="mt-7 border-t border-border/60 pt-4 text-[11px] text-muted-foreground/70">
            Job ID: <code className="font-mono">{jobId}</code>
          </p>
        </Card>
      </div>
    );
  }

  /* ======================== COMPLETED STATE ======================== */
  const canOpenInTab = ["pdf", "png", "jpg", "jpeg", "webp", "gif", "txt"].includes(out.extension);
  const outputFilesList =
    snapshot.outputFiles && snapshot.outputFiles.length > 0 ? snapshot.outputFiles : [out];
  const hasMultipleOutputs = outputFilesList.length > 1;
  const chainTools = getRecommendedChainTools(out.extension, relatedTools, toolSlug);

  async function handleDownloadAllZip() {
    setZippingAll(true);
    try {
      const entries = await Promise.all(
        outputFilesList.map(async (f) => {
          const res = await fetch(f.downloadUrl);
          if (!res.ok) throw new Error(`Failed to fetch ${f.name}`);
          const buf = await res.arrayBuffer();
          return { name: f.name, data: new Uint8Array(buf) };
        }),
      );
      const zipBlob = buildZipBlob(entries);
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(toolName ?? "output").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-files.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Downloaded all files as ZIP.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create ZIP archive.");
    } finally {
      setZippingAll(false);
    }
  }

  return (
    <div className="flex flex-1 flex-col gap-5 animate-fade-in">
      {/* Celebratory Result Header Card */}
      <Card className="overflow-hidden rounded-3xl border-emerald-500/30 bg-card shadow-lg">
        <div className="h-1.5 w-full bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-500" />
        <div className="p-6 sm:p-8">
          <div className="flex flex-col items-center text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-8 ring-emerald-500/10">
              <CheckCircle2 className="h-7 w-7" />
            </div>

            <h3 className="text-xl font-bold tracking-tight sm:text-2xl">
              {toolName ? `${toolName} Complete!` : "Your file is ready!"}
            </h3>

            <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
              <span
                className="max-w-md truncate rounded-full border border-border/70 bg-secondary/60 px-3 py-1 font-medium text-foreground"
                title={out.name}
              >
                {out.name}
              </span>
              <span className="rounded-full border border-border/70 bg-secondary/60 px-2.5 py-1 tabular-nums">
                {formatBytes(out.sizeBytes)}
              </span>
              <span className="rounded-full border border-border/70 bg-secondary/60 px-2.5 py-1 uppercase font-semibold">
                {out.extension}
              </span>
              {snapshot.durationMs ? (
                <span className="rounded-full border border-border/70 bg-secondary/60 px-2.5 py-1 tabular-nums">
                  {(snapshot.durationMs / 1000).toFixed(2)}s
                </span>
              ) : null}
            </div>

            {/* Explicit File Size Savings / Before-After Callout */}
            {hasSizeReduction && inputSizeBytes && computedSavedPct !== null && computedSavedPct > 0 ? (
              <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-4 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                <TrendingDown className="h-3.5 w-3.5" />
                <span>
                  {formatBytes(inputSizeBytes)} &rarr; {formatBytes(out.sizeBytes)}
                </span>
                <span>&bull;</span>
                <span>Saved {computedSavedPct}%</span>
              </div>
            ) : computedSavedPct !== null && computedSavedPct > 0 ? (
              <div className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-4 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                <TrendingDown className="h-3.5 w-3.5" />
                <span>Reduced by {computedSavedPct}%</span>
              </div>
            ) : inputSizeBytes && inputSizeBytes > 0 ? (
              <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-border/70 bg-secondary/50 px-4 py-1.5 text-xs font-medium text-muted-foreground">
                <span>Input: {formatBytes(inputSizeBytes)}</span>
                <span>&rarr;</span>
                <span className="font-semibold text-foreground">Output: {formatBytes(out.sizeBytes)}</span>
              </div>
            ) : null}

            {/* Primary & Secondary Action CTAs */}
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              {hasMultipleOutputs ? (
                <Button
                  size="lg"
                  disabled={zippingAll}
                  onClick={handleDownloadAllZip}
                  className={`h-12 rounded-2xl px-8 text-base font-semibold shadow-md transition-all hover:shadow-lg ${accentButtonClass ?? ""}`}
                >
                  {zippingAll ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <FileArchive className="h-5 w-5" />
                  )}
                  Download All as ZIP ({outputFilesList.length})
                </Button>
              ) : (
                <Button
                  size="lg"
                  asChild
                  className={`h-12 rounded-2xl px-8 text-base font-semibold shadow-md transition-all hover:shadow-lg ${accentButtonClass ?? ""}`}
                >
                  <a href={out.downloadUrl} download={out.name}>
                    <Download className="h-5 w-5" />
                    Download {out.extension.toUpperCase()}
                  </a>
                </Button>
              )}

              {!hasMultipleOutputs && canOpenInTab && (
                <Button variant="outline" size="lg" asChild className="h-12 rounded-2xl">
                  <a href={out.previewUrl} target="_blank" rel="noreferrer">
                    <ExternalLink className="h-4 w-4" />
                    Open in New Tab
                  </a>
                </Button>
              )}

              <Button variant="secondary" size="lg" onClick={onReset} className="h-12 rounded-2xl">
                <RotateCcw className="h-4 w-4" />
                Process Another
              </Button>
            </div>
          </div>

          {/* Multi-file Output List */}
          {hasMultipleOutputs && (
            <div className="mt-6 space-y-2 border-t border-border pt-5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Generated Files ({outputFilesList.length})
                </p>
              </div>
              <div className="divide-y divide-border/70 rounded-2xl border border-border/80 bg-secondary/20">
                {outputFilesList.map((fileItem) => (
                  <div
                    key={fileItem.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-foreground" title={fileItem.name}>
                        {fileItem.name}
                      </p>
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        {formatBytes(fileItem.sizeBytes)} &bull; {fileItem.extension.toUpperCase()}
                      </p>
                    </div>
                    <Button variant="outline" size="sm" asChild className="h-8 rounded-xl text-xs">
                      <a href={fileItem.downloadUrl} download={fileItem.name}>
                        <Download className="h-3.5 w-3.5" />
                        Download
                      </a>
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

        {/* Inline Previews (Before/After, Image, PDF, Text) */}
        <div className="mt-6 space-y-4">
          {beforePreviewUrl && ["png", "jpg", "jpeg", "webp"].includes(out.extension) ? (
            <div className="space-y-2 border-t border-border pt-6">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>Before / After Comparison</span>
                <span>Slide to inspect edges ({sliderPct}%)</span>
              </div>
              <div className="relative mx-auto max-h-[65vh] overflow-hidden rounded-xl border border-border checkerboard-bg select-none">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={out.previewUrl}
                  alt="Processed output"
                  className="mx-auto max-h-[62vh] w-auto object-contain"
                />
                <div
                  className="pointer-events-none absolute inset-0 overflow-hidden"
                  style={{ clipPath: `inset(0 ${100 - sliderPct}% 0 0)` }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={beforePreviewUrl}
                    alt="Original input"
                    className="mx-auto max-h-[62vh] w-auto object-contain bg-card"
                  />
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={sliderPct}
                onChange={(e) => setSliderPct(Number(e.target.value))}
                className="w-full accent-primary cursor-pointer"
              />
            </div>
          ) : ["png", "jpg", "jpeg", "webp", "gif", "avif"].includes(out.extension) ? (
            <div className="border-t border-border pt-6">
              <div className="flex items-center justify-center overflow-hidden rounded-xl border border-border checkerboard-bg p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={out.previewUrl}
                  alt={out.name}
                  className="mx-auto max-h-[60vh] rounded-lg object-contain"
                />
              </div>
            </div>
          ) : out.extension === "pdf" ? (
            <div className="border-t border-border pt-6">
              <iframe
                src={out.previewUrl}
                title="PDF Output Preview"
                className="min-h-[62vh] w-full rounded-xl border border-border bg-secondary"
              />
            </div>
          ) : null}

          {textPreview && (
            <div className="space-y-1.5 border-t border-border pt-6">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Output Content Preview
              </p>
              <pre className="max-h-[50vh] overflow-auto rounded-xl border border-border bg-secondary/50 p-4 font-mono text-xs leading-relaxed">
                {textPreview}
              </pre>
            </div>
          )}
        </div>

        {/* Smart Document Summary & Rename */}
        {!hasMultipleOutputs && (
          <SmartSummaryCard
            fileId={out.id}
            extension={out.extension}
            downloadUrl={out.downloadUrl}
          />
        )}

        {/* Tool Chaining: "Continue with another tool" Quick-Handoff Strip */}
        {chainTools.length > 0 && (
          <div className="mt-6 border-t border-border pt-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Continue with another tool
              </p>
              <span className="text-[11px] text-muted-foreground">
                Passes <strong className="font-medium text-foreground">{out.name}</strong> without re-uploading
              </span>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {chainTools.map((rel) => (
                <Link
                  key={rel.slug}
                  href={`/tools/${rel.slug}?sourceFileId=${encodeURIComponent(out.id)}`}
                  className="group flex items-center justify-between gap-3 rounded-xl border border-border bg-secondary/35 px-3.5 py-2.5 transition-all hover:border-primary/50 hover:bg-primary/5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <DynamicToolIcon name={rel.icon} className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-foreground">{rel.name}</p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {rel.shortDescription}
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                </Link>
              ))}
            </div>
          </div>
        )}

        {/* Muted Job ID Footer */}
        <div className="mt-6 flex items-center justify-between border-t border-border/60 pt-3 text-[11px] text-muted-foreground/70">
          <span>
            Job ID: <code className="font-mono">{jobId}</code>
          </span>
          <span>Files auto-expire for privacy</span>
        </div>
        </div>
      </Card>
    </div>
  );
}
