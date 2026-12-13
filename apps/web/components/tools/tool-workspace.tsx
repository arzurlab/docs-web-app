"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  SlidersHorizontal,
} from "lucide-react";
import { toast } from "sonner";
import type { ToolDefinition } from "@ekasaar/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label, Switch, Textarea } from "@/components/ui/primitives";
import { DynamicToolIcon } from "@/components/ui/tool-icon";
import { BgRemoverStudio } from "@/components/tools/bg-remover-studio";
import { FileDropzone, type StagedLocalFile } from "@/components/tools/file-dropzone";
import { JobProgressPanel } from "@/components/tools/job-progress-panel";
import { PdfEditorStudio } from "@/components/tools/pdf-editor-studio";
import {
  PdfCropRedactCanvas,
  type CropRedactTool,
} from "@/components/tools/pdf-crop-redact-canvas";
import {
  PdfVisualPageGrid,
  type VisualPageGridTool,
} from "@/components/tools/pdf-visual-page-grid";
import { SignatureStudio } from "@/components/tools/signature-studio";
import { SplitPdfPageGrid } from "@/components/tools/split-pdf-page-grid";
import { ToolCard, getCategoryStyle } from "@/components/tools/tool-card";
import { useSessionStore } from "@/hooks/use-session-store";
import { cn, formatBytes } from "@/lib/utils";

export interface ToolWorkspaceProps {
  tool: ToolDefinition;
  relatedTools: ToolDefinition[];
  effectiveAccessLevel: "PUBLIC_GUEST" | "AUTHENTICATED" | "ADMIN_ONLY";
  effectiveGuestEnabled: boolean;
  effectiveMaxFileSizeBytes: number;
  effectiveMaxFilesCount: number;
  isToolEnabled: boolean;
}

const VISUAL_PAGE_GRID_TOOLS = new Set<string>([
  "extract-pdf-pages",
  "delete-pdf-pages",
  "rotate-pdf",
  "organize-pdf",
]);

const CROP_REDACT_TOOLS = new Set<string>(["crop-pdf", "redact-pdf"]);

function parsePresetLabel(rawLabel: string): {
  title: string;
  subtitle: string | null;
  isRecommended: boolean;
} {
  const match = rawLabel.match(/^(.+?)\s*\((.+)\)\s*$/);
  const title = match ? match[1]!.trim() : rawLabel.trim();
  const subtitle = match ? match[2]!.trim() : null;
  const isRecommended = rawLabel.toLowerCase().includes("recommended");
  return { title, subtitle, isRecommended };
}

function SourceFileQueryLoader({
  allowedFormats,
  maxFileSizeBytes,
  onLoadingChange,
  onStageFile,
}: {
  allowedFormats: string[];
  maxFileSizeBytes: number;
  onLoadingChange: (loading: boolean) => void;
  onStageFile: (file: File) => void;
}) {
  const searchParams = useSearchParams();
  const sourceFileId = searchParams.get("sourceFileId");
  const loadedIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!sourceFileId || loadedIdRef.current === sourceFileId) return;
    loadedIdRef.current = sourceFileId;
    let cancelled = false;

    async function loadSourceFile() {
      onLoadingChange(true);
      try {
        const metaRes = await fetch(`/api/files/${encodeURIComponent(sourceFileId!)}`);
        const metaJson = await metaRes.json();
        if (!metaRes.ok || !metaJson?.ok || !metaJson?.data) {
          throw new Error(metaJson?.error?.message ?? "Could not load chained file metadata.");
        }
        const meta = metaJson.data as {
          id: string;
          name: string;
          extension: string;
          mimeType: string;
          sizeBytes: number;
          downloadUrl: string;
        };

        const ext = (meta.extension || meta.name.split(".").pop() || "").toLowerCase();
        const normalizedAllowed = allowedFormats.map((f) => f.toLowerCase().replace(/^\./, ""));
        if (normalizedAllowed.length > 0 && !normalizedAllowed.includes(ext)) {
          throw new Error(`File "${meta.name}" (.${ext}) is not supported by this tool.`);
        }
        if (meta.sizeBytes > maxFileSizeBytes) {
          throw new Error(
            `"${meta.name}" (${formatBytes(meta.sizeBytes)}) exceeds the ${formatBytes(maxFileSizeBytes)} limit.`,
          );
        }

        const fileRes = await fetch(meta.downloadUrl || `/api/files/${encodeURIComponent(meta.id)}/download`);
        if (!fileRes.ok) {
          throw new Error("Failed to download chained file.");
        }
        const blob = await fileRes.blob();
        if (cancelled) return;

        const file = new File([blob], meta.name, {
          type: meta.mimeType || blob.type || "application/octet-stream",
        });
        onStageFile(file);
        toast.success(`Loaded "${meta.name}" from previous tool.`);
      } catch (err) {
        if (!cancelled) {
          toast.error(err instanceof Error ? err.message : "Failed to load chained file.");
        }
      } finally {
        if (!cancelled) {
          onLoadingChange(false);
        }
      }
    }

    loadSourceFile();

    return () => {
      cancelled = true;
    };
  }, [sourceFileId, allowedFormats, maxFileSizeBytes, onLoadingChange, onStageFile]);

  return null;
}

/**
 * Wrapper keyed by `tool.slug` so all staged files, activeJobId, and options
 * reset cleanly whenever navigating between tools (P0 #1).
 */
export function ToolWorkspace(props: ToolWorkspaceProps) {
  return <ToolWorkspaceInner key={props.tool.slug} {...props} />;
}

function ToolWorkspaceInner({
  tool,
  relatedTools,
  effectiveAccessLevel,
  effectiveGuestEnabled,
  effectiveMaxFileSizeBytes,
  effectiveMaxFilesCount,
  isToolEnabled,
}: ToolWorkspaceProps) {
  const { isAuthenticated, user } = useSessionStore();
  const catStyle = getCategoryStyle(tool.categorySlug);
  const [staged, setStaged] = useState<StagedLocalFile[]>([]);
  const [loadingSourceFile, setLoadingSourceFile] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const workspaceRef = useRef<HTMLDivElement | null>(null);

  const handleStageSourceFile = useCallback((file: File) => {
    setStaged([
      {
        uid: `chained-${file.name}-${file.size}-${Date.now()}`,
        file,
      },
    ]);
  }, []);

  const beforePreviewUrl = useMemo(() => {
    const first = staged[0]?.file;
    if (!first) return null;
    const ext = first.name.split(".").pop()?.toLowerCase() ?? "";
    if (!["png", "jpg", "jpeg", "webp"].includes(ext)) return null;
    return URL.createObjectURL(first);
  }, [staged]);

  useEffect(() => {
    return () => {
      if (beforePreviewUrl) URL.revokeObjectURL(beforePreviewUrl);
    };
  }, [beforePreviewUrl]);

  useEffect(() => {
    function onFsChange() {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  function toggleWorkspaceFullscreen() {
    if (!workspaceRef.current) return;
    if (!document.fullscreenElement) {
      workspaceRef.current
        .requestFullscreen()
        .then(() => setIsFullscreen(true))
        .catch(() => undefined);
    } else {
      document
        .exitFullscreen()
        .then(() => setIsFullscreen(false))
        .catch(() => undefined);
    }
  }

  const initialOptions = useMemo(() => {
    const defaults: Record<string, unknown> = {};
    for (const opt of tool.optionsSchema) {
      if (opt.defaultValue !== undefined) {
        defaults[opt.name] = opt.defaultValue;
      }
    }
    return defaults;
  }, [tool.optionsSchema]);

  const [options, setOptions] = useState<Record<string, unknown>>(initialOptions);

  const handleSplitSyncOptions = useCallback(
    (next: { mode: "ranges"; ranges: string }) => {
      setOptions((prev) => ({ ...prev, mode: next.mode, ranges: next.ranges }));
    },
    [],
  );

  const handleSplitInitPages = useCallback((totalPages: number) => {
    setOptions((prev) => {
      const currentRanges = String(prev.ranges ?? "").trim();
      if (currentRanges === "" || currentRanges === "1") {
        return {
          ...prev,
          ranges: totalPages > 1 ? `1-${totalPages}` : "1",
        };
      }
      return prev;
    });
  }, []);

  const handleClearSplitFile = useCallback(() => {
    setStaged([]);
    setOptions(initialOptions);
  }, [initialOptions]);

  const handleSyncVisualOptions = useCallback((patch: Record<string, unknown>) => {
    setOptions((prev) => ({ ...prev, ...patch }));
  }, []);

  const isSplitRangesEmpty =
    tool.slug === "split-pdf" &&
    String(options.mode ?? "ranges") === "ranges" &&
    String(options.ranges ?? "").trim() === "";

  const totalStagedBytes = useMemo(
    () => staged.reduce((sum, s) => sum + s.file.size, 0),
    [staged],
  );

  const requiresLogin =
    (effectiveAccessLevel !== "PUBLIC_GUEST" || !effectiveGuestEnabled) && !isAuthenticated;
  const requiresAdmin =
    effectiveAccessLevel === "ADMIN_ONLY" &&
    user?.applicationRole !== "ADMIN" &&
    user?.applicationRole !== "SUPER_ADMIN";

  async function handleStartProcessing(e: React.FormEvent) {
    e.preventDefault();
    if (staged.length === 0) {
      toast.error("Please add at least one file to process.");
      return;
    }
    if (isSplitRangesEmpty) {
      toast.error("Please keep at least one page to split.");
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      for (const s of staged) {
        fd.append("files", s.file);
      }
      const uploadRes = await fetch("/api/files", {
        method: "POST",
        body: fd,
      });
      const uploadJson = await uploadRes.json();
      if (!uploadRes.ok || !uploadJson.ok) {
        throw new Error(uploadJson?.error?.message ?? "File upload validation failed.");
      }

      const inputFileIds = (uploadJson.data.files as Array<{ id: string }>).map((f) => f.id);
      const jobRes = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toolSlug: tool.slug,
          inputFileIds,
          options,
        }),
      });
      const jobJson = await jobRes.json();
      if (!jobRes.ok || !jobJson.ok) {
        throw new Error(jobJson?.error?.message ?? "Failed to queue processing job.");
      }

      setActiveJobId(jobJson.data.jobId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Processing request failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex w-full flex-col">
      <Suspense fallback={null}>
        <SourceFileQueryLoader
          allowedFormats={tool.inputFormats}
          maxFileSizeBytes={effectiveMaxFileSizeBytes}
          onLoadingChange={setLoadingSourceFile}
          onStageFile={handleStageSourceFile}
        />
      </Suspense>
      {/* Full-Screen Feature Workspace */}
      <div
        ref={workspaceRef}
        className={cn(
          "flex w-full flex-col bg-background",
          isFullscreen ? "h-screen overflow-hidden" : "min-h-[calc(100vh-4rem)]",
        )}
      >
        {/* Tool Header: Compact bar in Fullscreen, airy contained page header otherwise */}
        {isFullscreen ? (
          <div className="shrink-0 border-b border-border/80 bg-card/90 px-4 py-2.5 backdrop-blur-md sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-current/15 shadow-xs",
                    catStyle.iconBg,
                  )}
                >
                  <DynamicToolIcon name={tool.icon} className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h1 className="truncate text-base font-bold tracking-tight">{tool.name}</h1>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="rounded-full bg-secondary/50 px-2.5 py-0.5 text-[11px] font-medium">
                  Max {formatBytes(effectiveMaxFileSizeBytes)}
                </Badge>
                <Badge variant="outline" className="rounded-full bg-secondary/50 px-2.5 py-0.5 text-[11px] font-medium">
                  Up to {effectiveMaxFilesCount} file{effectiveMaxFilesCount > 1 ? "s" : ""}
                </Badge>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={toggleWorkspaceFullscreen}
                  title="Exit Fullscreen (Esc)"
                  className="h-7 gap-1.5 rounded-full px-3 text-xs"
                >
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Exit Fullscreen</span>
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <header className="mx-auto w-full max-w-6xl shrink-0 px-4 pt-6 pb-3 sm:px-6">
            <div className="mb-3 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Link href="/tools" className="transition-colors hover:text-foreground">
                All Tools
              </Link>
              <span>/</span>
              <span className="truncate font-medium text-foreground">{tool.name}</span>
            </div>

            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="flex min-w-0 items-start gap-3.5 sm:items-center">
                <div
                  className={cn(
                    "flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-current/15 shadow-xs",
                    catStyle.iconBg,
                  )}
                >
                  <DynamicToolIcon name={tool.icon} className="h-5 w-5" />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{tool.name}</h1>
                  <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
                    {tool.description}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Badge
                  variant="outline"
                  className="rounded-full bg-card/70 px-2.5 py-0.5 text-[11px] font-medium"
                >
                  Max {formatBytes(effectiveMaxFileSizeBytes)}
                </Badge>
                <Badge
                  variant="outline"
                  className="rounded-full bg-card/70 px-2.5 py-0.5 text-[11px] font-medium"
                >
                  Up to {effectiveMaxFilesCount} file{effectiveMaxFilesCount > 1 ? "s" : ""}
                </Badge>
                {!(effectiveAccessLevel === "PUBLIC_GUEST" && effectiveGuestEnabled) && (
                  <Badge variant="warning" className="gap-1 rounded-full px-2.5 py-0.5 text-[11px]">
                    <Lock className="h-3 w-3" />
                    Account Required
                  </Badge>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={toggleWorkspaceFullscreen}
                  title="Enter Fullscreen"
                  className="h-7 gap-1.5 rounded-full bg-card/70 px-3 text-xs"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Fullscreen</span>
                </Button>
              </div>
            </div>
          </header>
        )}

        {/* Full-Screen Feature Stage */}
        <div className="flex flex-1 min-h-0 flex-col w-full">
          {/* Disabled or Auth Gate Banner */}
          {!isToolEnabled ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <Card className="w-full max-w-lg p-8 text-center space-y-3">
                <h2 className="text-lg font-semibold">Tool Temporarily Disabled</h2>
                <p className="text-sm text-muted-foreground">
                  An administrator has temporarily paused <strong>{tool.name}</strong>.
                </p>
                <Button variant="outline" asChild>
                  <Link href="/tools">Browse Available Tools</Link>
                </Button>
              </Card>
            </div>
          ) : requiresLogin ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <Card className="w-full max-w-lg p-8 text-center space-y-4">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <Lock className="h-6 w-6" />
                </div>
                <h2 className="text-xl font-semibold">
                  Sign in with AngkorGate IAM to use {tool.name}
                </h2>
                <p className="mx-auto max-w-md text-sm text-muted-foreground">
                  This feature requires an authenticated EKASAAR workspace account. Ordinary PDF,
                  conversion, and image utilities remain free to use in Guest Mode without an
                  account.
                </p>
                <div className="flex justify-center gap-3">
                  <Button asChild>
                    <a
                      href={`/api/auth/login?redirect=${encodeURIComponent(`/tools/${tool.slug}`)}`}
                    >
                      Sign In with AngkorGate
                    </a>
                  </Button>
                  <Button variant="outline" asChild>
                    <Link href="/tools">Explore Guest Tools</Link>
                  </Button>
                </div>
              </Card>
            </div>
          ) : requiresAdmin ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <Card className="w-full max-w-lg p-8 text-center space-y-3">
                <h2 className="text-lg font-semibold">Administrator Access Required</h2>
                <p className="text-sm text-muted-foreground">
                  Your AngkorGate account does not have administrator permissions for this tool.
                </p>
              </Card>
            </div>
          ) : tool.customWorkspace === "pdf-editor" ? (
            <PdfEditorStudio maxFileSizeBytes={effectiveMaxFileSizeBytes} />
          ) : tool.customWorkspace === "signature-studio" ? (
            <SignatureStudio maxFileSizeBytes={effectiveMaxFileSizeBytes} />
          ) : tool.customWorkspace === "bg-remover" ? (
            <BgRemoverStudio
              maxFileSizeBytes={effectiveMaxFileSizeBytes}
              effectiveMaxFilesCount={effectiveMaxFilesCount}
            />
          ) : activeJobId ? (
            <div className="flex flex-1 flex-col p-4 sm:p-6">
              <JobProgressPanel
                jobId={activeJobId}
                beforePreviewUrl={beforePreviewUrl}
                toolName={tool.name}
                toolSlug={tool.slug}
                toolIcon={tool.icon}
                inputSizeBytes={totalStagedBytes}
                relatedTools={relatedTools}
                accentButtonClass={catStyle.pillActive}
                iconBgClass={catStyle.iconBg}
                onReset={() => {
                  setActiveJobId(null);
                  setStaged([]);
                }}
              />
            </div>
          ) : loadingSourceFile ? (
            <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center px-4 py-16 text-center">
              <Card className="w-full max-w-md rounded-3xl border-border/80 bg-card/90 p-8 shadow-sm space-y-3">
                <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />
                <h2 className="text-base font-semibold">Loading file from previous tool...</h2>
                <p className="text-xs text-muted-foreground">
                  Staging your output file automatically so you can continue without re-uploading.
                </p>
              </Card>
            </div>
          ) : staged.length === 0 ? (
            /* iLovePDF Focused Empty Stage: Centered, distraction-free dropzone */
            <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center px-4 py-8 sm:px-6 sm:py-12">
              <div className="mb-6 text-center space-y-2">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/80 px-3 py-1 text-[11px] font-medium text-muted-foreground shadow-2xs">
                  <span className={cn("h-1.5 w-1.5 rounded-full", catStyle.dotBg)} />
                  <span className="uppercase tracking-wider">{tool.categorySlug.replace("-", " ")}</span>
                </div>
                <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{tool.name}</h2>
                <p className="mx-auto max-w-xl text-sm text-muted-foreground">
                  {tool.shortDescription}
                </p>
              </div>
              <div className="w-full">
                <FileDropzone
                  files={staged}
                  onChange={setStaged}
                  allowedFormats={tool.inputFormats}
                  maxFileSizeBytes={effectiveMaxFileSizeBytes}
                  maxFilesCount={effectiveMaxFilesCount}
                  disabled={submitting}
                  fullHeight
                  accentButtonClass={catStyle.pillActive}
                />
              </div>
            </div>
          ) : (
            /* iLovePDF Active Stage: 2-Column Split (Visual File Canvas + 370px Sticky Options Sidebar) */
            <form
              onSubmit={handleStartProcessing}
              className="flex flex-1 min-h-0 flex-col lg:grid lg:grid-cols-[1fr_370px]"
            >
              {/* Left Column: Visual File Thumbnail Canvas */}
              <div className="flex flex-1 min-h-0 flex-col bg-secondary/15 dark:bg-background/40 p-4 sm:p-6 overflow-y-auto">
                {tool.slug === "split-pdf" && staged[0] ? (
                  <SplitPdfPageGrid
                    file={staged[0].file}
                    mode={String(options.mode ?? "ranges")}
                    disabled={submitting}
                    onSyncOptions={handleSplitSyncOptions}
                    onInitTotalPages={handleSplitInitPages}
                    onChangeFile={handleClearSplitFile}
                  />
                ) : VISUAL_PAGE_GRID_TOOLS.has(tool.slug) && staged[0] ? (
                  <PdfVisualPageGrid
                    file={staged[0].file}
                    toolSlug={tool.slug as VisualPageGridTool}
                    options={options}
                    disabled={submitting}
                    onSyncOptions={handleSyncVisualOptions}
                    onChangeFile={handleClearSplitFile}
                  />
                ) : CROP_REDACT_TOOLS.has(tool.slug) && staged[0] ? (
                  <PdfCropRedactCanvas
                    file={staged[0].file}
                    toolSlug={tool.slug as CropRedactTool}
                    options={options}
                    disabled={submitting}
                    onSyncOptions={handleSyncVisualOptions}
                    onChangeFile={handleClearSplitFile}
                  />
                ) : (
                  <FileDropzone
                    files={staged}
                    onChange={setStaged}
                    allowedFormats={tool.inputFormats}
                    maxFileSizeBytes={effectiveMaxFileSizeBytes}
                    maxFilesCount={effectiveMaxFilesCount}
                    disabled={submitting}
                    fullHeight
                    accentButtonClass={catStyle.pillActive}
                  />
                )}
              </div>

              {/* Right Column: Sticky 370px Options Sidebar + Sticky Primary CTA */}
              <aside className="flex flex-col border-t lg:border-t-0 lg:border-l border-border/80 bg-card/90 backdrop-blur-md lg:sticky lg:top-0 lg:h-[calc(100vh-8.25rem)]">
                {/* Sidebar Header */}
                <div className="shrink-0 border-b border-border/80 px-5 py-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          "flex h-7 w-7 items-center justify-center rounded-lg",
                          catStyle.iconBg,
                        )}
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                      </span>
                      <h2 className="text-sm font-semibold">{tool.name}</h2>
                    </div>
                    <Badge variant="secondary" className="rounded-full px-2.5 py-0.5 text-[11px] font-medium">
                      {staged.length} {staged.length === 1 ? "file" : "files"}
                    </Badge>
                  </div>
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    Total input: <span className="font-medium text-foreground tabular-nums">{formatBytes(totalStagedBytes)}</span> &bull;{" "}
                    <code className="rounded bg-secondary/80 px-1.5 py-0.5 font-mono text-[10px]">
                      {tool.processingEngine}
                    </code>
                  </p>
                </div>

                {/* Scrollable Options Body */}
                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
                  {tool.optionsSchema.length === 0 ? (
                    <div className="rounded-2xl border border-border/80 bg-secondary/35 p-4 space-y-3">
                      <div className="flex items-start gap-2.5">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                        <div className="space-y-1">
                          <p className="text-xs font-semibold text-foreground">
                            Ready to process
                          </p>
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            {tool.shortDescription}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-3">
                        <span className="text-[11px] text-muted-foreground">Output:</span>
                        {tool.outputFormats.map((fmt) => (
                          <Badge key={fmt} variant="secondary" className="rounded-full uppercase text-[10px]">
                            .{fmt}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  ) : (
                    tool.optionsSchema.map((field) => {
                      const val = options[field.name];
                      const usePresetCards =
                        field.type === "select" &&
                        Array.isArray(field.options) &&
                        field.options.length >= 2 &&
                        field.options.length <= 4;
                      const useSegmentedPills =
                        usePresetCards &&
                        field.options &&
                        field.options.length <= 3 &&
                        field.options.every((o) => {
                          const parsed = parsePresetLabel(o.label);
                          return !parsed.subtitle && !parsed.isRecommended && o.label.length <= 20;
                        });

                      return (
                        <div key={field.name} className="space-y-2">
                          {field.type === "boolean" ? (
                            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-secondary/30 px-3.5 py-2.5">
                              <Label className="text-xs font-semibold text-foreground">
                                {field.label}
                              </Label>
                              <Switch
                                checked={Boolean(val)}
                                onCheckedChange={(checked) =>
                                  setOptions((prev) => ({ ...prev, [field.name]: checked }))
                                }
                              />
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-2">
                              <Label className="text-xs font-semibold text-foreground">
                                {field.label}
                              </Label>
                            </div>
                          )}

                          {/* 2-3 short choice select => Sleek Segmented Pill Control */}
                          {useSegmentedPills && field.options && (
                            <div
                              role="radiogroup"
                              aria-label={field.label}
                              className="grid gap-1 rounded-xl border border-border/70 bg-secondary/60 p-1"
                              style={{
                                gridTemplateColumns: `repeat(${field.options.length}, minmax(0, 1fr))`,
                              }}
                            >
                              {field.options.map((opt) => {
                                const isSelected = String(val ?? "") === opt.value;
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    role="radio"
                                    aria-checked={isSelected}
                                    onClick={() =>
                                      setOptions((prev) => ({ ...prev, [field.name]: opt.value }))
                                    }
                                    className={cn(
                                      "rounded-lg px-2.5 py-2 text-center text-xs font-semibold transition-all cursor-pointer truncate",
                                      isSelected
                                        ? "bg-card text-foreground shadow-xs ring-1 ring-border/70"
                                        : "text-muted-foreground hover:text-foreground",
                                    )}
                                  >
                                    {opt.label}
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {/* 2-4 choice select with descriptions => Modern Visual Preset Radio Cards */}
                          {usePresetCards && !useSegmentedPills && field.options && (
                            <div
                              role="radiogroup"
                              aria-label={field.label}
                              className="grid gap-2"
                            >
                              {field.options.map((opt) => {
                                const isSelected = String(val ?? "") === opt.value;
                                const { title, subtitle, isRecommended } = parsePresetLabel(
                                  opt.label,
                                );
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    role="radio"
                                    aria-checked={isSelected}
                                    onClick={() =>
                                      setOptions((prev) => ({ ...prev, [field.name]: opt.value }))
                                    }
                                    className={cn(
                                      "flex w-full items-start justify-between gap-3 rounded-xl border p-3 text-left transition-all cursor-pointer",
                                      isSelected
                                        ? "border-primary bg-primary/5 ring-2 ring-primary/20 shadow-xs"
                                        : "border-border/80 bg-card hover:border-primary/40 hover:bg-secondary/40",
                                    )}
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-xs font-semibold text-foreground">
                                          {title}
                                        </span>
                                        {isRecommended && (
                                          <Badge
                                            variant="success"
                                            className="rounded-full px-1.5 py-0 text-[10px] font-semibold"
                                          >
                                            Best
                                          </Badge>
                                        )}
                                      </div>
                                      {subtitle && (
                                        <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                                          {subtitle}
                                        </p>
                                      )}
                                    </div>
                                    <span
                                      className={cn(
                                        "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors",
                                        isSelected
                                          ? "border-primary bg-primary text-primary-foreground"
                                          : "border-muted-foreground/40 bg-background",
                                      )}
                                    >
                                      {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {/* 5+ choice select => Styled Select Dropdown */}
                          {field.type === "select" && !usePresetCards && (
                            <select
                              value={String(val ?? "")}
                              onChange={(e) =>
                                setOptions((prev) => ({ ...prev, [field.name]: e.target.value }))
                              }
                              className="flex h-10 w-full rounded-xl border border-input bg-background/80 px-3 py-2 text-sm shadow-2xs transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              {field.options?.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          )}

                          {field.type === "text" && (
                            <Input
                              value={String(val ?? "")}
                              placeholder={field.placeholder}
                              onChange={(e) =>
                                setOptions((prev) => ({ ...prev, [field.name]: e.target.value }))
                              }
                              className="rounded-xl bg-background/80"
                            />
                          )}

                          {field.type === "number" && (
                            <Input
                              type="number"
                              min={field.min}
                              max={field.max}
                              step={field.step ?? 1}
                              value={String(val ?? 0)}
                              onChange={(e) =>
                                setOptions((prev) => ({
                                  ...prev,
                                  [field.name]: Number(e.target.value),
                                }))
                              }
                              className="rounded-xl bg-background/80 tabular-nums"
                            />
                          )}

                          {field.type === "color" && (
                            <div className="flex items-center gap-2 rounded-xl border border-input bg-background/80 p-1.5 shadow-2xs">
                              <Input
                                type="color"
                                value={String(val ?? "#000000")}
                                onChange={(e) =>
                                  setOptions((prev) => ({ ...prev, [field.name]: e.target.value }))
                                }
                                className="h-8 w-12 cursor-pointer rounded-lg border-0 p-0.5"
                              />
                              <Input
                                value={String(val ?? "#000000")}
                                onChange={(e) =>
                                  setOptions((prev) => ({ ...prev, [field.name]: e.target.value }))
                                }
                                className="h-8 border-0 bg-transparent font-mono text-xs shadow-none focus-visible:ring-0"
                              />
                            </div>
                          )}

                          {field.type === "textarea" && (
                            <Textarea
                              value={String(val ?? "")}
                              placeholder={field.placeholder}
                              onChange={(e) =>
                                setOptions((prev) => ({ ...prev, [field.name]: e.target.value }))
                              }
                              className="rounded-xl bg-background/80"
                            />
                          )}

                          {field.description && (
                            <p className="text-[11px] leading-relaxed text-muted-foreground">
                              {field.description}
                            </p>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Sticky Bottom Primary Action Button */}
                <div className="shrink-0 border-t border-border/80 bg-card/95 p-4 backdrop-blur-md">
                  <Button
                    type="submit"
                    size="lg"
                    className={cn(
                      "h-12 w-full rounded-2xl text-base font-semibold shadow-md transition-all hover:shadow-lg active:scale-[0.99]",
                      catStyle.pillActive,
                    )}
                    disabled={staged.length === 0 || submitting || isSplitRangesEmpty}
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Uploading &amp; Queuing...
                      </>
                    ) : (
                      <>
                        <span>{tool.name}</span>
                        {staged.length > 1 && (
                          <span className="rounded-full bg-white/20 px-2 py-0.5 text-xs font-semibold">
                            {staged.length}
                          </span>
                        )}
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </Button>
                </div>
              </aside>
            </form>
          )}
        </div>
      </div>

      {/* Below-the-Fold Details: Supported Formats & Related Tools */}
      <div className="w-full border-t border-border/80 bg-secondary/20 px-4 py-8 sm:px-6 space-y-8">
        {/* Supported Formats Summary */}
        <Card className="rounded-2xl border-border/80 bg-card/90 p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Accepted Input Formats
            </p>
            <div className="flex flex-wrap gap-1.5">
              {tool.inputFormats.map((f) => (
                <Badge key={f} variant="secondary" className="rounded-full uppercase text-[10px]">
                  .{f}
                </Badge>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Generated Output Formats
            </p>
            <div className="flex flex-wrap gap-1.5">
              {tool.outputFormats.map((f) => (
                <Badge key={f} variant="default" className={cn("rounded-full uppercase text-[10px]", catStyle.pillActive)}>
                  .{f}
                </Badge>
              ))}
            </div>
          </div>
        </Card>

        {/* Related Tools */}
        {relatedTools.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-lg font-semibold">Related Productivity Tools</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {relatedTools.map((rel) => (
                <ToolCard key={rel.slug} tool={rel} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
