"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
  RotateCcw,
  Scissors,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn, formatBytes } from "@/lib/utils";
import {
  SPLIT_PDF_PAGE_SIZE,
  buildSplitRanges,
  getPaginationItems,
} from "./split-pdf-utils";

interface PdfPageLike {
  getViewport: (o: { scale: number }) => { width: number; height: number };
  render: (o: {
    canvasContext: CanvasRenderingContext2D;
    viewport: { width: number; height: number };
    canvas: HTMLCanvasElement;
  }) => { promise: Promise<void> };
}

interface PdfDocLike {
  numPages: number;
  getPage: (n: number) => Promise<PdfPageLike>;
  destroy?: () => Promise<void>;
}

export interface SplitPdfPageGridProps {
  file: File;
  mode: string;
  disabled?: boolean;
  onSyncOptions: (next: { mode: "ranges"; ranges: string }) => void;
  onInitTotalPages?: (totalPages: number) => void;
  onChangeFile: () => void;
}

export function SplitPdfPageGrid(props: SplitPdfPageGridProps) {
  const fileKey = `${props.file.name}-${props.file.size}-${props.file.lastModified}`;
  return <SplitPdfPageGridInner key={fileKey} {...props} />;
}

function SplitPdfPageGridInner({
  file,
  mode,
  disabled = false,
  onSyncOptions,
  onInitTotalPages,
  onChangeFile,
}: SplitPdfPageGridProps) {
  const [totalPages, setTotalPages] = useState(0);
  const [loadingDoc, setLoadingDoc] = useState(true);
  const [docError, setDocError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [thumbnails, setThumbnails] = useState<Record<number, string>>({});
  const [failedPages, setFailedPages] = useState<Set<number>>(() => new Set());
  const thumbnailsRef = useRef<Record<number, string>>({});
  const pdfDocRef = useRef<PdfDocLike | null>(null);

  const [splitAfter, setSplitAfter] = useState<Set<number>>(() => new Set());
  const [removedPages, setRemovedPages] = useState<Set<number>>(() => new Set());

  const onInitRef = useRef(onInitTotalPages);
  useEffect(() => {
    onInitRef.current = onInitTotalPages;
  }, [onInitTotalPages]);

  // Load PDF document once when the staged file mounts
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: PdfDocLike | null = null;
    thumbnailsRef.current = {};
    pdfDocRef.current = null;

    async function loadDocument() {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const buffer = await file.arrayBuffer();
        if (cancelled) return;

        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
        loadedDoc = (await loadingTask.promise) as unknown as PdfDocLike;
        if (cancelled) {
          loadedDoc.destroy?.().catch(() => undefined);
          return;
        }

        pdfDocRef.current = loadedDoc;
        setTotalPages(loadedDoc.numPages);
        setLoadingDoc(false);
        onInitRef.current?.(loadedDoc.numPages);
      } catch (err) {
        loadedDoc?.destroy?.().catch(() => undefined);
        if (!cancelled) {
          setDocError(err instanceof Error ? err.message : "Failed to read PDF pages.");
          setLoadingDoc(false);
        }
      }
    }

    loadDocument();

    return () => {
      cancelled = true;
      pdfDocRef.current?.destroy?.().catch(() => undefined);
      pdfDocRef.current = null;
    };
  }, [file]);

  const totalGridPages = Math.max(1, Math.ceil(totalPages / SPLIT_PDF_PAGE_SIZE));
  const startPage = totalPages === 0 ? 0 : (currentPage - 1) * SPLIT_PDF_PAGE_SIZE + 1;
  const endPage = Math.min(totalPages, currentPage * SPLIT_PDF_PAGE_SIZE);

  const visiblePageNumbers = useMemo(() => {
    if (totalPages === 0) return [];
    const pages: number[] = [];
    for (let p = startPage; p <= endPage; p++) {
      pages.push(p);
    }
    return pages;
  }, [totalPages, startPage, endPage]);

  // Lazily render only the 10 visible page thumbnails for the active pagination page
  useEffect(() => {
    const doc = pdfDocRef.current;
    if (!doc || visiblePageNumbers.length === 0) return;

    let cancelled = false;

    async function renderVisibleThumbnails() {
      for (const pageNum of visiblePageNumbers) {
        if (cancelled) return;
        if (thumbnailsRef.current[pageNum]) continue;

        try {
          const page = await doc!.getPage(pageNum);
          if (cancelled) return;

          const baseVp = page.getViewport({ scale: 1 });
          const targetWidth = 240;
          const scale = baseVp.width > 0 ? Math.min(1.25, targetWidth / baseVp.width) : 0.4;
          const viewport = page.getViewport({ scale });

          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.floor(viewport.width));
          canvas.height = Math.max(1, Math.floor(viewport.height));
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("Canvas context unavailable");

          await page.render({ canvasContext: ctx, viewport, canvas }).promise;
          if (cancelled) return;

          const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
          thumbnailsRef.current = { ...thumbnailsRef.current, [pageNum]: dataUrl };
          setThumbnails((prev) => ({ ...prev, [pageNum]: dataUrl }));
        } catch {
          if (!cancelled) {
            setFailedPages((prev) => {
              const next = new Set(prev);
              next.add(pageNum);
              return next;
            });
          }
        }
      }
    }

    renderVisibleThumbnails();

    return () => {
      cancelled = true;
    };
  }, [visiblePageNumbers]);

  const built = useMemo(
    () => buildSplitRanges(totalPages, splitAfter, removedPages),
    [totalPages, splitAfter, removedPages],
  );

  const syncRanges = useCallback(
    (nextSplit: Set<number>, nextRemoved: Set<number>) => {
      const nextBuilt = buildSplitRanges(totalPages, nextSplit, nextRemoved);
      onSyncOptions({ mode: "ranges", ranges: nextBuilt.ranges });
    },
    [totalPages, onSyncOptions],
  );

  const handleToggleSplit = useCallback(
    (pageNum: number) => {
      if (disabled) return;
      const next = new Set(splitAfter);
      if (next.has(pageNum)) {
        next.delete(pageNum);
      } else {
        next.add(pageNum);
      }
      setSplitAfter(next);
      syncRanges(next, removedPages);
    },
    [disabled, splitAfter, removedPages, syncRanges],
  );

  const handleToggleRemove = useCallback(
    (pageNum: number) => {
      if (disabled) return;
      const next = new Set(removedPages);
      if (next.has(pageNum)) {
        next.delete(pageNum);
      } else {
        next.add(pageNum);
      }
      setRemovedPages(next);
      syncRanges(splitAfter, next);
    },
    [disabled, removedPages, splitAfter, syncRanges],
  );

  const handleResetAll = useCallback(() => {
    if (disabled) return;
    const emptySplit = new Set<number>();
    const emptyRemoved = new Set<number>();
    setSplitAfter(emptySplit);
    setRemovedPages(emptyRemoved);
    syncRanges(emptySplit, emptyRemoved);
  }, [disabled, syncRanges]);

  const paginationItems = useMemo(
    () => getPaginationItems(currentPage, totalGridPages),
    [currentPage, totalGridPages],
  );

  const hasCustomEdits = splitAfter.size > 0 || removedPages.size > 0;

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* Top File & Split Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80 bg-card/90 px-4 py-3 shadow-xs backdrop-blur-xs">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-500/20 bg-rose-500/10 text-rose-600 dark:text-rose-400">
            <FileText className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate max-w-[240px] sm:max-w-xs text-sm font-semibold text-foreground">
                {file.name}
              </p>
              {totalPages > 0 && (
                <Badge variant="secondary" className="rounded-full px-2 py-0.5 text-[11px] font-medium">
                  {totalPages} {totalPages === 1 ? "page" : "pages"}
                </Badge>
              )}
              <span className="text-xs text-muted-foreground tabular-nums">
                {formatBytes(file.size)}
              </span>
            </div>
            {totalPages > 0 && (
              <p className="mt-0.5 text-xs text-muted-foreground">
                Showing pages <span className="font-medium text-foreground">{startPage}–{endPage}</span> of {totalPages} &bull;{" "}
                {built.outputCount === 0 ? (
                  <span className="font-medium text-destructive">0 pages selected</span>
                ) : (
                  <span>
                    <strong className="font-semibold text-foreground">{built.outputCount}</strong>{" "}
                    output {built.outputCount === 1 ? "PDF" : "PDFs (ZIP)"}
                  </span>
                )}
                {removedPages.size > 0 && (
                  <span className="font-medium text-destructive">
                    {" "}
                    &bull; {removedPages.size} removed
                  </span>
                )}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasCustomEdits && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={handleResetAll}
              className="h-8 gap-1.5 rounded-xl text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={onChangeFile}
            className="h-8 gap-1.5 rounded-xl text-xs"
          >
            <UploadCloud className="h-3.5 w-3.5" />
            Change PDF
          </Button>
        </div>
      </div>

      {/* Mode Notice if Burst/Chunks is selected */}
      {mode !== "ranges" && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-200">
          <Scissors className="h-3.5 w-3.5 shrink-0" />
          <span>
            Sidebar split mode is set to <strong>{mode}</strong>. Clicking <strong>Split</strong>{" "}
            or <strong>Remove</strong> on any page switches to custom page ranges.
          </span>
        </div>
      )}

      {/* Warning if all pages are removed */}
      {totalPages > 0 && built.keptCount === 0 && (
        <div className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs font-medium text-destructive">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>All pages are marked for removal. Restore at least one page to continue.</span>
        </div>
      )}

      {/* Main Content Area */}
      {loadingDoc ? (
        <div className="flex flex-1 min-h-[320px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-card/40 p-8">
          <Loader2 className="h-7 w-7 animate-spin text-primary" />
          <p className="text-sm font-medium text-muted-foreground">Loading PDF pages...</p>
        </div>
      ) : docError ? (
        <div className="flex flex-1 min-h-[280px] flex-col items-center justify-center gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-8 text-center">
          <AlertTriangle className="h-7 w-7 text-destructive" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">Unable to preview PDF pages</p>
            <p className="text-xs text-muted-foreground">{docError}</p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={onChangeFile}>
            Choose another PDF
          </Button>
        </div>
      ) : (
        <>
          {/* 10-per-page Grid */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
            {visiblePageNumbers.map((pageNum) => {
              const thumbUrl = thumbnails[pageNum];
              const isFailed = failedPages.has(pageNum);
              const isRemoved = removedPages.has(pageNum);
              const isSplitAfter = splitAfter.has(pageNum);
              const partNum = built.pageToPart.get(pageNum);
              const isLastPage = pageNum === totalPages;

              return (
                <div
                  key={pageNum}
                  data-testid={`split-page-card-${pageNum}`}
                  className={cn(
                    "group relative flex flex-col overflow-hidden rounded-2xl border bg-card shadow-xs transition-all duration-200",
                    isRemoved
                      ? "border-destructive/40 bg-destructive/5"
                      : isSplitAfter
                        ? "border-primary ring-2 ring-primary/25 shadow-sm"
                        : "border-border/80 hover:border-primary/40 hover:-translate-y-0.5 hover:shadow-md",
                  )}
                >
                  {/* Visual Split Divider Indicator on Right Edge */}
                  {isSplitAfter && !isRemoved && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-2 right-0 z-20 flex flex-col items-center justify-center"
                    >
                      <div className="h-full w-0.5 border-r-2 border-dashed border-primary" />
                      <span className="absolute -right-0.5 rounded-l-md bg-primary px-1 py-0.5 text-[9px] font-bold uppercase tracking-wider text-primary-foreground shadow-xs">
                        Split
                      </span>
                    </div>
                  )}

                  {/* Card Header: Page Number + Part/Removed Badge */}
                  <div className="flex items-center justify-between gap-1 border-b border-border/60 bg-secondary/35 px-3 py-2">
                    <span
                      className={cn(
                        "text-xs font-semibold tabular-nums",
                        isRemoved ? "line-through text-muted-foreground" : "text-foreground",
                      )}
                    >
                      Page {pageNum}
                    </span>
                    {isRemoved ? (
                      <Badge variant="destructive" className="rounded-full px-2 py-0 text-[10px]">
                        Removed
                      </Badge>
                    ) : built.outputCount > 1 && partNum ? (
                      <Badge variant="secondary" className="rounded-full px-2 py-0 text-[10px]">
                        Part {partNum}
                      </Badge>
                    ) : null}
                  </div>

                  {/* Page Thumbnail Preview */}
                  <div className="relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden bg-muted/35 p-2.5">
                    {thumbUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={thumbUrl}
                        alt={`Page ${pageNum}`}
                        draggable={false}
                        className={cn(
                          "h-full w-full rounded-lg object-contain shadow-xs ring-1 ring-black/5 dark:ring-white/10 bg-white transition-all",
                          isRemoved && "opacity-35 grayscale",
                        )}
                      />
                    ) : isFailed ? (
                      <div className="flex flex-col items-center gap-1.5 text-muted-foreground">
                        <FileText className="h-8 w-8 opacity-60" />
                        <span className="text-[11px]">Page {pageNum}</span>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-1.5 text-muted-foreground">
                        <Loader2 className="h-5 w-5 animate-spin text-primary/70" />
                        <span className="text-[10px]">Rendering...</span>
                      </div>
                    )}

                    {isRemoved && (
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                        <span className="rounded-full bg-destructive/90 px-2.5 py-1 text-[11px] font-semibold text-destructive-foreground shadow-xs">
                          Excluded
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Card Actions: Split & Remove */}
                  <div className="grid grid-cols-2 gap-1.5 border-t border-border/60 bg-card p-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={isSplitAfter && !isRemoved ? "default" : "outline"}
                      disabled={disabled || isLastPage || isRemoved}
                      onClick={() => handleToggleSplit(pageNum)}
                      title={
                        isLastPage
                          ? "Cannot split after the last page"
                          : isSplitAfter
                            ? `Remove split after page ${pageNum}`
                            : `Split PDF after page ${pageNum}`
                      }
                      aria-pressed={isSplitAfter && !isRemoved}
                      className="h-7 gap-1 rounded-lg px-2 text-[11px] font-medium"
                    >
                      <Scissors className="h-3 w-3" />
                      <span>{isSplitAfter && !isRemoved ? "Split ✓" : "Split"}</span>
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      variant={isRemoved ? "secondary" : "outline"}
                      disabled={disabled}
                      onClick={() => handleToggleRemove(pageNum)}
                      title={
                        isRemoved
                          ? `Restore page ${pageNum}`
                          : `Remove page ${pageNum} from output`
                      }
                      aria-pressed={isRemoved}
                      className={cn(
                        "h-7 gap-1 rounded-lg px-2 text-[11px] font-medium",
                        !isRemoved &&
                          "hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive",
                      )}
                    >
                      {isRemoved ? (
                        <>
                          <RotateCcw className="h-3 w-3" />
                          <span>Restore</span>
                        </>
                      ) : (
                        <>
                          <Trash2 className="h-3 w-3" />
                          <span>Remove</span>
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pagination Controls */}
          {totalGridPages > 1 && (
            <div className="mt-auto flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80 bg-card/90 px-4 py-3 shadow-xs backdrop-blur-xs">
              <p className="text-xs text-muted-foreground">
                Page <strong className="text-foreground">{currentPage}</strong> of{" "}
                <strong className="text-foreground">{totalGridPages}</strong> ({SPLIT_PDF_PAGE_SIZE}{" "}
                pages per view)
              </p>

              <nav aria-label="PDF pages pagination" className="flex flex-wrap items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="h-8 gap-1 rounded-xl px-2.5 text-xs"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Prev
                </Button>

                {paginationItems.map((item, idx) =>
                  item === "ellipsis" ? (
                    <span
                      key={`ellipsis-${idx}`}
                      className="px-1.5 text-xs text-muted-foreground select-none"
                    >
                      ...
                    </span>
                  ) : (
                    <Button
                      key={item}
                      type="button"
                      variant={item === currentPage ? "default" : "outline"}
                      size="sm"
                      onClick={() => setCurrentPage(item)}
                      aria-current={item === currentPage ? "page" : undefined}
                      className="h-8 min-w-8 rounded-xl px-2 text-xs tabular-nums"
                    >
                      {item}
                    </Button>
                  ),
                )}

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={currentPage >= totalGridPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalGridPages, p + 1))}
                  className="h-8 gap-1 rounded-xl px-2.5 text-xs"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </nav>
            </div>
          )}
        </>
      )}
    </div>
  );
}
