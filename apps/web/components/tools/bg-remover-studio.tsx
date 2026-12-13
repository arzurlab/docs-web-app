"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Droplets,
  Grid,
  ImagePlus,
  Palette,
  SlidersHorizontal,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/primitives";
import { FileDropzone, type StagedLocalFile } from "@/components/tools/file-dropzone";
import { JobProgressPanel } from "@/components/tools/job-progress-panel";
import { cn } from "@/lib/utils";

const COLOR_SWATCHES = [
  "#ffffff",
  "#0f172a",
  "#2563eb",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
];

export function BgRemoverStudio({
  maxFileSizeBytes,
  effectiveMaxFilesCount = 5,
}: {
  maxFileSizeBytes: number;
  effectiveMaxFilesCount?: number;
}) {
  const [staged, setStaged] = useState<StagedLocalFile[]>([]);
  const [customBgStaged, setCustomBgStaged] = useState<StagedLocalFile[]>([]);
  const [backgroundMode, setBackgroundMode] = useState<"transparent" | "solid" | "blur" | "custom">(
    "transparent",
  );
  const [backgroundColor, setBackgroundColor] = useState("#ffffff");
  const [blurSigma, setBlurSigma] = useState(18);
  const [edgeFeather, setEdgeFeather] = useState(0.8);
  const [aiHealth, setAiHealth] = useState<{
    available: boolean;
    engine: string;
    details: string;
  } | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [beforePreviewUrl, setBeforePreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    fetch("/api/background-removal")
      .then((r) => r.json())
      .then((json) => {
        if (json?.ok) setAiHealth(json.data);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const first = staged[0]?.file;
    if (!first || staged.length !== 1) {
      return;
    }
    const url = URL.createObjectURL(first);
    queueMicrotask(() => setBeforePreviewUrl(url));
    return () => {
      URL.revokeObjectURL(url);
      queueMicrotask(() => setBeforePreviewUrl(null));
    };
  }, [staged]);

  async function handleRunSegmentation() {
    if (staged.length === 0) {
      toast.error("Please select at least one image.");
      return;
    }
    if (backgroundMode === "custom" && !customBgStaged[0]) {
      toast.error("Please upload a custom backdrop image first.");
      return;
    }
    setSubmitting(true);
    try {
      const fd = new FormData();
      for (const s of staged) fd.append("files", s.file);
      const upRes = await fetch("/api/files", { method: "POST", body: fd });
      const upJson = await upRes.json();
      if (!upRes.ok || !upJson.ok) throw new Error(upJson?.error?.message ?? "Upload failed.");

      const inputFileIds = (upJson.data.files as Array<{ id: string }>).map((f) => f.id);
      const auxiliaryFileIds: string[] = [];

      if (backgroundMode === "custom") {
        const bgFile = customBgStaged[0]?.file;
        if (!bgFile) {
          throw new Error("Please upload a custom backdrop image first.");
        }
        const bgFd = new FormData();
        bgFd.append("files", bgFile);
        const bgRes = await fetch("/api/files", { method: "POST", body: bgFd });
        const bgJson = await bgRes.json();
        if (!bgRes.ok || !bgJson.ok || !bgJson.data?.files?.[0]?.id) {
          throw new Error(
            bgJson?.error?.message ?? "Failed to upload custom backdrop image.",
          );
        }
        auxiliaryFileIds.push(bgJson.data.files[0].id);
      }

      const jobRes = await fetch("/api/background-removal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inputFileIds,
          auxiliaryFileIds,
          options: {
            backgroundMode,
            backgroundColor,
            blurSigma,
            edgeFeather,
          },
        }),
      });
      const jobJson = await jobRes.json();
      if (!jobRes.ok || !jobJson.ok) {
        throw new Error(jobJson?.error?.message ?? "Failed to dispatch AI background removal job.");
      }

      setActiveJobId(jobJson.data.jobId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start AI processing.");
    } finally {
      setSubmitting(false);
    }
  }

  const totalStagedBytes = staged.reduce((sum, s) => sum + s.file.size, 0);

  if (activeJobId) {
    return (
      <div className="flex flex-1 flex-col p-4 sm:p-6">
        <JobProgressPanel
          jobId={activeJobId}
          beforePreviewUrl={beforePreviewUrl}
          toolSlug="remove-background"
          toolName="AI Background Removal"
          toolIcon="WandSparkles"
          inputSizeBytes={totalStagedBytes}
          onReset={() => {
            setActiveJobId(null);
            setStaged([]);
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-1 min-h-0 flex-col bg-background">
      {/* Honest Real-Time AI Worker Availability Status */}
      {aiHealth && (
        <div
          className={cn(
            "flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5 sm:px-6 text-xs backdrop-blur-sm transition-colors",
            aiHealth.available
              ? "border-emerald-500/25 bg-emerald-500/[0.06] dark:bg-emerald-500/10"
              : "border-amber-500/25 bg-amber-500/[0.06] dark:bg-amber-500/10",
          )}
        >
          <div className="flex items-start gap-2.5">
            {aiHealth.available ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            )}
            <div>
              <p className="font-semibold text-foreground">
                AI Segmentation Worker:{" "}
                {aiHealth.available
                  ? `Online (${aiHealth.engine})`
                  : `Inference Engine Not Ready (${aiHealth.engine})`}
              </p>
              <p className="mt-0.5 text-muted-foreground">{aiHealth.details}</p>
            </div>
          </div>
          <Badge variant={aiHealth.available ? "success" : "warning"} className="shrink-0 gap-1.5">
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                aiHealth.available ? "bg-emerald-500 animate-pulse" : "bg-amber-500",
              )}
            />
            {aiHealth.available ? "Neural Model Ready" : "Setup Required"}
          </Badge>
        </div>
      )}

      <div className="flex flex-1 min-h-0 flex-col lg:grid lg:grid-cols-[1fr_390px]">
        {/* Left: Studio Image Dropzone & Preview Stage */}
        <div className="flex flex-1 min-h-0 flex-col bg-slate-100/70 dark:bg-slate-950/50 p-4 sm:p-6">
          <FileDropzone
            files={staged}
            onChange={setStaged}
            allowedFormats={["jpg", "jpeg", "png", "webp"]}
            maxFileSizeBytes={maxFileSizeBytes}
            maxFilesCount={effectiveMaxFilesCount}
            fullHeight
          />
        </div>

        {/* Right: Studio Controls Inspector */}
        <aside className="flex flex-col justify-between border-t lg:border-t-0 lg:border-l border-border bg-card/90 backdrop-blur-sm overflow-y-auto">
          <div className="p-5 space-y-5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Sparkles className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold tracking-tight text-foreground">
                  Backdrop &amp; Edge Settings
                </h3>
                <p className="text-[11px] text-muted-foreground">
                  Choose output background &amp; cutout feathering
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Background Mode
              </Label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: "transparent", label: "Transparent PNG", icon: Grid },
                    { id: "solid", label: "Solid Color", icon: Palette },
                    { id: "blur", label: "Blurred Bokeh", icon: Droplets },
                    { id: "custom", label: "Custom Image", icon: ImagePlus },
                  ] as const
                ).map((mode) => {
                  const Icon = mode.icon;
                  const isActive = backgroundMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setBackgroundMode(mode.id)}
                      className={cn(
                        "flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition-all duration-150 cursor-pointer",
                        isActive
                          ? "border-primary bg-primary/10 text-primary shadow-2xs ring-1 ring-primary/20"
                          : "border-border/80 bg-background/60 text-foreground hover:border-border hover:bg-secondary/70",
                      )}
                    >
                      <Icon
                        className={cn(
                          "h-3.5 w-3.5 shrink-0",
                          isActive ? "text-primary" : "text-muted-foreground",
                        )}
                      />
                      <span className="truncate">{mode.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {backgroundMode === "solid" && (
              <div className="rounded-xl border border-border/80 bg-background/60 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-medium">Backdrop Color</Label>
                  <span className="rounded-md bg-secondary px-2 py-0.5 font-mono text-[11px] uppercase text-muted-foreground">
                    {backgroundColor}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {COLOR_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setBackgroundColor(hex)}
                      style={{ backgroundColor: hex }}
                      title={hex}
                      className={cn(
                        "h-7 w-7 rounded-full border transition-transform duration-150 cursor-pointer hover:scale-110",
                        backgroundColor === hex
                          ? "border-primary ring-2 ring-primary ring-offset-2 ring-offset-card scale-110"
                          : hex === "#ffffff"
                            ? "border-slate-300"
                            : "border-border",
                      )}
                    />
                  ))}
                  <Input
                    type="color"
                    value={backgroundColor}
                    onChange={(e) => setBackgroundColor(e.target.value)}
                    title="Custom backdrop color"
                    className="h-8 w-11 cursor-pointer rounded-lg p-1"
                  />
                </div>
              </div>
            )}

            {backgroundMode === "blur" && (
              <div className="rounded-xl border border-border/80 bg-background/60 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-medium">Background Blur Sigma</Label>
                  <span className="rounded-md bg-secondary px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-foreground">
                    {blurSigma}px
                  </span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={50}
                  value={blurSigma}
                  onChange={(e) => setBlurSigma(Number(e.target.value))}
                  className="w-full accent-primary cursor-pointer"
                />
              </div>
            )}

            {backgroundMode === "custom" && (
              <div className="rounded-xl border border-border/80 bg-background/60 p-3.5 space-y-2.5">
                <Label className="text-xs font-medium">Custom Backdrop Image</Label>
                <FileDropzone
                  files={customBgStaged}
                  onChange={setCustomBgStaged}
                  allowedFormats={["jpg", "jpeg", "png", "webp"]}
                  maxFileSizeBytes={maxFileSizeBytes}
                  maxFilesCount={1}
                  compact
                />
                {customBgStaged.length === 0 && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400">
                    Required: upload a backdrop image to composite behind your subject.
                  </p>
                )}
              </div>
            )}

            <div className="rounded-xl border border-border/80 bg-background/60 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <Label className="flex items-center gap-1.5 text-xs font-medium">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-muted-foreground" />
                  Edge Refinement Feather
                </Label>
                <span className="rounded-md bg-secondary px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-foreground">
                  {edgeFeather}px
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={5}
                step={0.2}
                value={edgeFeather}
                onChange={(e) => setEdgeFeather(Number(e.target.value))}
                className="w-full accent-primary cursor-pointer"
              />
            </div>
          </div>

          <div className="border-t border-border/80 bg-card/95 p-5">
            <Button
              type="button"
              className="w-full shadow-sm hover:shadow-md transition-all"
              size="lg"
              disabled={staged.length === 0 || submitting}
              onClick={handleRunSegmentation}
            >
              <WandSparkles className="h-4 w-4" />
              {submitting
                ? "Submitting to AI Worker..."
                : `Remove Background${staged.length > 1 ? ` (${staged.length} files)` : ""}`}
            </Button>
          </div>
        </aside>
      </div>
    </div>
  );
}
