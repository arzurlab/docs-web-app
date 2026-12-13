"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Clock,
  Download,
  Eye,
  FileUp,
  Play,
  RotateCcw,
  Search,
  SearchX,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { TOOL_CATEGORIES, TOOL_REGISTRY, type ToolDefinition } from "@ekasaar/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/primitives";
import { JobProgressPanel } from "@/components/tools/job-progress-panel";
import { ToolCard, getCategoryStyle } from "@/components/tools/tool-card";
import {
  FilePreviewDrawer,
  type PreviewableFile,
} from "@/components/dashboard/file-preview-drawer";
import { cn, formatBytes } from "@/lib/utils";

interface GuestHistoryEntry {
  id: string;
  jobId: string;
  toolSlug: string;
  toolName: string;
  inputSummary: string;
  status: string;
  createdAt: string;
  outputFile: {
    id: string;
    name: string;
    sizeBytes: number;
    downloadUrl: string;
  } | null;
}

/**
 * Tools that require a dedicated interactive studio or mandatory user-supplied
 * parameters (passwords, redaction boxes, watermarks, page ranges, etc.) and
 * must open their full tool workspace rather than 1-click running with `{}`.
 */
const TOOLS_REQUIRING_STUDIO_OR_OPTIONS = new Set<string>([
  "edit-pdf",
  "sign-pdf",
  "protect-pdf",
  "unlock-pdf",
  "redact-pdf",
  "compare-pdf",
  "watermark-pdf",
  "pdf-forms",
  "remove-background",
  "background-remover",
  "edit-image",
  "split-pdf",
  "extract-pdf-pages",
  "delete-pdf-pages",
  "organize-pdf",
  "crop-pdf",
  "crop-image",
  "resize-image",
]);

function requiresFullWorkspace(tool: ToolDefinition | undefined, fileCount: number): boolean {
  if (!tool) return true;
  if (tool.customWorkspace && tool.customWorkspace !== "standard") return true;
  if (TOOLS_REQUIRING_STUDIO_OR_OPTIONS.has(tool.slug)) return true;
  if (tool.slug === "merge-pdf" && fileCount < 2) return true;
  return false;
}

export function HomeQuickLaunchpad() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [selectedToolSlug, setSelectedToolSlug] = useState<string>("");
  const [targetFormat, setTargetFormat] = useState<string>("pdf");
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [guestHistory, setGuestHistory] = useState<GuestHistoryEntry[]>([]);
  const [previewFile, setPreviewFile] = useState<PreviewableFile | null>(null);

  // P0 #3: Stable memoized callback so JobProgressPanel's SSE effect never reconnects in a loop
  const refreshGuestHistory = useCallback(() => {
    fetch("/api/guest/history")
      .then((r) => r.json())
      .then((json) => {
        if (json?.ok) setGuestHistory(json.data.items ?? []);
      })
      .catch(() => undefined);
  }, []);

  const handleJobCompleted = useCallback(() => {
    refreshGuestHistory();
  }, [refreshGuestHistory]);

  const handleJobReset = useCallback(() => {
    setActiveJobId(null);
    setDroppedFiles([]);
    refreshGuestHistory();
  }, [refreshGuestHistory]);

  useEffect(() => {
    let active = true;
    fetch("/api/guest/history")
      .then((r) => r.json())
      .then((json) => {
        if (active && json?.ok) setGuestHistory(json.data.items ?? []);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const firstExt = droppedFiles[0]?.name.split(".").pop()?.toLowerCase() ?? "";
  const matchingTools: ToolDefinition[] = useMemo(
    () => (firstExt ? TOOL_REGISTRY.filter((t) => t.inputFormats.includes(firstExt)) : []),
    [firstExt],
  );

  const effectiveSelectedToolSlug = useMemo(() => {
    if (matchingTools.some((t) => t.slug === selectedToolSlug)) {
      return selectedToolSlug;
    }
    if (matchingTools.length === 0) return "";
    return droppedFiles.length > 1 && firstExt === "pdf"
      ? "merge-pdf"
      : firstExt === "pdf"
        ? "compress-pdf"
        : ["png", "jpg", "jpeg", "webp"].includes(firstExt)
          ? "compress-image"
          : matchingTools[0]!.slug;
  }, [droppedFiles.length, firstExt, matchingTools, selectedToolSlug]);

  const selectedToolDef = useMemo(
    () => matchingTools.find((t) => t.slug === effectiveSelectedToolSlug),
    [matchingTools, effectiveSelectedToolSlug],
  );

  // P2 #19: Open full tool workspace for studios or tools requiring options
  const mustOpenToolPage = requiresFullWorkspace(selectedToolDef, droppedFiles.length);

  async function handleQuickRun() {
    if (droppedFiles.length === 0 || !effectiveSelectedToolSlug || mustOpenToolPage) return;
    setSubmitting(true);
    try {
      const fd = new FormData();
      for (const f of droppedFiles) fd.append("files", f);
      const upRes = await fetch("/api/files", { method: "POST", body: fd });
      const upJson = await upRes.json();
      if (!upRes.ok || !upJson.ok) {
        throw new Error(upJson?.error?.message ?? "Upload failed.");
      }
      const inputFileIds = (upJson.data.files as Array<{ id: string }>).map((f) => f.id);
      const jobRes = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toolSlug: effectiveSelectedToolSlug,
          inputFileIds,
          options: effectiveSelectedToolSlug === "universal-converter" ? { targetFormat } : {},
        }),
      });
      const jobJson = await jobRes.json();
      if (!jobRes.ok || !jobJson.ok) {
        throw new Error(jobJson?.error?.message ?? "Failed to queue job.");
      }
      setActiveJobId(jobJson.data.jobId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Quick processing failed.");
    } finally {
      setSubmitting(false);
    }
  }

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: TOOL_REGISTRY.length };
    for (const tool of TOOL_REGISTRY) {
      counts[tool.categorySlug] = (counts[tool.categorySlug] ?? 0) + 1;
    }
    return counts;
  }, []);

  const filteredTools = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return TOOL_REGISTRY.filter((t) => {
      if (activeCategory !== "all" && t.categorySlug !== activeCategory) {
        return false;
      }
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.shortDescription.toLowerCase().includes(q) ||
        t.inputFormats.some((f) => f.includes(q)) ||
        t.outputFormats.some((f) => f.includes(q))
      );
    });
  }, [activeCategory, searchQuery]);

  return (
    <div className="space-y-8">
      {/* Compact Drag-and-Drop Quick Launcher */}
      {activeJobId ? (
        <div className="mx-auto max-w-4xl">
          <JobProgressPanel
            jobId={activeJobId}
            onCompleted={handleJobCompleted}
            onReset={handleJobReset}
          />
        </div>
      ) : (
        <Card
          className={cn(
            "mx-auto max-w-4xl overflow-hidden rounded-2xl border-2 border-dashed backdrop-blur-md transition-all duration-300 shadow-xs",
            isDragging
              ? "scale-[1.005] border-primary bg-primary/[0.06] shadow-lg ring-4 ring-primary/10"
              : "border-primary/30 bg-card/85 hover:border-primary/50 hover:bg-card/95",
          )}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                setDroppedFiles(Array.from(e.target.files));
              }
            }}
          />

          {droppedFiles.length === 0 ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (e.dataTransfer.files?.length) {
                  setDroppedFiles(Array.from(e.dataTransfer.files));
                }
              }}
              onClick={() => inputRef.current?.click()}
              className="group flex cursor-pointer flex-col items-center justify-between gap-4 px-5 py-6 sm:flex-row sm:px-7"
            >
              <div className="flex items-center gap-4 text-center sm:text-left">
                <div
                  className={cn(
                    "hidden sm:flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-sm ring-4 ring-primary/15 transition-transform duration-300 group-hover:scale-105",
                    isDragging && "scale-110 ring-primary/25",
                  )}
                >
                  <FileUp className="h-6 w-6" />
                </div>
                <div className="space-y-1.5">
                  <p className="text-sm font-semibold text-foreground sm:text-base">
                    Quick Drop — Drag &amp; drop any PDF, Office doc, data file, or image
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-1.5 sm:justify-start">
                    <span className="text-xs text-muted-foreground">
                      Auto-detects format &amp; recommends tools:
                    </span>
                    {["PDF", "DOCX", "XLSX", "PNG", "WEBP"].map((fmt) => (
                      <span
                        key={fmt}
                        className="rounded-md border border-border/70 bg-secondary/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground"
                      >
                        .{fmt}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
              <Button type="button" size="default" className="shrink-0 rounded-xl shadow-xs">
                <FileUp className="h-4 w-4" />
                Select Files
              </Button>
            </div>
          ) : (
            <div className="p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <Badge variant="success" className="mb-1.5 gap-1">
                    <Sparkles className="h-3 w-3" />
                    Detected .{firstExt.toUpperCase()} ({droppedFiles.length} file
                    {droppedFiles.length > 1 ? "s" : ""})
                  </Badge>
                  <p className="truncate text-sm font-semibold">
                    {droppedFiles.map((f) => `${f.name} (${formatBytes(f.size)})`).join(", ")}
                  </p>
                </div>
                <Button variant="ghost" size="sm" className="shrink-0 rounded-lg" onClick={() => setDroppedFiles([])}>
                  Change Files
                </Button>
              </div>

              {matchingTools.length > 0 ? (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <div className="flex-1">
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                      Choose Action for .{firstExt.toUpperCase()}
                    </label>
                    <select
                      value={effectiveSelectedToolSlug}
                      onChange={(e) => setSelectedToolSlug(e.target.value)}
                      className="flex h-10 w-full rounded-xl border border-input bg-background/90 px-3 text-sm"
                    >
                      {matchingTools.map((t) => (
                        <option key={t.slug} value={t.slug}>
                          {t.name} — {t.shortDescription}
                        </option>
                      ))}
                    </select>
                  </div>

                  {effectiveSelectedToolSlug === "universal-converter" && (
                    <div className="w-full sm:w-36">
                      <label className="mb-1 block text-xs font-medium text-muted-foreground">
                        Target Format
                      </label>
                      <select
                        value={targetFormat}
                        onChange={(e) => setTargetFormat(e.target.value)}
                        className="flex h-10 w-full rounded-xl border border-input bg-background/90 px-3 text-sm uppercase"
                      >
                        {[
                          "pdf",
                          "docx",
                          "xlsx",
                          "csv",
                          "json",
                          "yaml",
                          "xml",
                          "png",
                          "jpg",
                          "webp",
                          "txt",
                          "html",
                          "svg",
                        ].map((fmt) => (
                          <option key={fmt} value={fmt}>
                            .{fmt}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="flex gap-2">
                    {mustOpenToolPage ? (
                      <Button className="rounded-xl" asChild>
                        <Link href={`/tools/${effectiveSelectedToolSlug}`}>
                          Open Tool
                          <ArrowRight className="h-4 w-4" />
                        </Link>
                      </Button>
                    ) : (
                      <>
                        <Button type="button" className="rounded-xl" onClick={handleQuickRun} disabled={submitting}>
                          <Play className="h-4 w-4" />
                          {submitting ? "Processing..." : "Process Now"}
                        </Button>
                        <Button variant="outline" className="rounded-xl" asChild>
                          <Link href={`/tools/${effectiveSelectedToolSlug}`}>
                            Options
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-destructive">
                  No direct tool supports .{firstExt}. Try one of our supported PDF, Office, Data,
                  Image, or Archive formats.
                </p>
              )}
            </div>
          )}
        </Card>
      )}

      {/* Active Guest Session History Strip */}
      {guestHistory.length > 0 && (
        <Card className="mx-auto max-w-4xl rounded-2xl border border-border/80 bg-card/85 p-4 sm:p-5 shadow-xs backdrop-blur-md space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <Clock className="h-3.5 w-3.5 text-primary" />
              Recent Session Activity (Temporary Guest Retention)
            </div>
            <Link href="/login" className="text-xs font-medium text-primary hover:underline">
              Sign in with AngkorGate to keep permanently &rarr;
            </Link>
          </div>
          <div className="divide-y divide-border/70">
            {guestHistory.slice(0, 4).map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1 truncate" title={`${item.toolName} • ${item.inputSummary}`}>
                  <span className="font-semibold text-foreground">{item.toolName}</span>{" "}
                  <span className="text-muted-foreground">&bull; {item.inputSummary}</span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge
                    variant={
                      item.status === "COMPLETED"
                        ? "success"
                        : item.status === "FAILED"
                          ? "destructive"
                          : "secondary"
                    }
                    className="shrink-0"
                  >
                    {item.status}
                  </Badge>
                  {item.outputFile && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 shrink-0 rounded-lg px-2 text-xs"
                        onClick={() =>
                          setPreviewFile({
                            id: item.outputFile!.id,
                            name: item.outputFile!.name,
                            sizeBytes: item.outputFile!.sizeBytes,
                            downloadUrl: item.outputFile!.downloadUrl,
                          })
                        }
                      >
                        <Eye className="h-3 w-3" />
                        Preview
                      </Button>
                      <Button size="sm" variant="outline" className="h-7 shrink-0 rounded-lg text-xs" asChild>
                        <a href={item.outputFile.downloadUrl} download={item.outputFile.name}>
                          <Download className="h-3 w-3" />
                          Download
                        </a>
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Instant Search + Interactive Category Filter Tabs + Color-Coded Tool Grid */}
      <div className="space-y-5 pt-2">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-md">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search tools"
              placeholder="Search 43 tools (Merge, Compress, Word, OCR, Redact...)"
              className="h-11 rounded-xl border-border/80 bg-card/85 pl-10 pr-10 shadow-xs backdrop-blur-xs transition-colors focus-visible:bg-card"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground sm:justify-end">
            <span>
              Showing <strong className="font-semibold tabular-nums text-foreground">{filteredTools.length}</strong> of{" "}
              <span className="tabular-nums">{TOOL_REGISTRY.length}</span> tools
            </span>
            <Link
              href="/tools"
              className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            >
              Full directory
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Tool categories">
          <button
            type="button"
            aria-pressed={activeCategory === "all"}
            onClick={() => setActiveCategory("all")}
            className={cn(
              "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 cursor-pointer hover:-translate-y-0.5",
              activeCategory === "all"
                ? "border-primary bg-primary text-primary-foreground shadow-sm"
                : "border-border/80 bg-card/85 text-muted-foreground hover:border-foreground/25 hover:bg-card hover:text-foreground",
            )}
          >
            <span>All Tools</span>
            <span
              className={cn(
                "rounded-full px-1.5 py-0.5 text-[10px] tabular-nums",
                activeCategory === "all"
                  ? "bg-white/20 text-white"
                  : "bg-secondary text-muted-foreground",
              )}
            >
              {categoryCounts.all}
            </span>
          </button>

          {TOOL_CATEGORIES.map((cat) => {
            const style = getCategoryStyle(cat.slug);
            const active = activeCategory === cat.slug;
            const count = categoryCounts[cat.slug] ?? 0;
            return (
              <button
                key={cat.slug}
                type="button"
                aria-pressed={active}
                onClick={() => setActiveCategory(cat.slug)}
                className={cn(
                  "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 cursor-pointer hover:-translate-y-0.5",
                  active
                    ? cn(style.pillActive, "shadow-sm")
                    : "border-border/80 bg-card/85 text-muted-foreground hover:border-foreground/25 hover:bg-card hover:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "h-2 w-2 rounded-full",
                    active ? "bg-white" : style.dotBg,
                  )}
                />
                <span>{cat.name}</span>
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-[10px] tabular-nums",
                    active ? "bg-white/20 text-white" : "bg-secondary text-muted-foreground",
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Color-Coded Tool Grid */}
        {filteredTools.length > 0 ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filteredTools.map((tool) => (
              <ToolCard key={tool.slug} tool={tool} />
            ))}
          </div>
        ) : (
          <Card className="flex flex-col items-center justify-center rounded-2xl border-dashed border-border/80 bg-card/60 py-14 text-center backdrop-blur-xs">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-border/70 bg-secondary/70 text-muted-foreground">
              <SearchX className="h-5 w-5" />
            </div>
            <p className="text-base font-semibold text-foreground">
              No tools matched &ldquo;{searchQuery}&rdquo;
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Try a different keyword, file extension (e.g. pdf, docx, png), or reset filters.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-4 rounded-xl"
              onClick={() => {
                setSearchQuery("");
                setActiveCategory("all");
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset filters
            </Button>
          </Card>
        )}
      </div>

      <FilePreviewDrawer file={previewFile} onClose={() => setPreviewFile(null)} />
    </div>
  );
}
