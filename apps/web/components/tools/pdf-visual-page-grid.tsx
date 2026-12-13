"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FilePlus2,
  FileText,
  GripVertical,
  Loader2,
  RotateCcw,
  RotateCw,
  Trash2,
  Undo2,
  UploadCloud,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn, formatBytes } from "@/lib/utils";
import {
  SPLIT_PDF_PAGE_SIZE,
  formatPageNumbersToRanges,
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

export type VisualPageGridTool =
  | "extract-pdf-pages"
  | "delete-pdf-pages"
  | "rotate-pdf"
  | "organize-pdf";

export interface PdfVisualPageGridProps {
  file: File;
  toolSlug: VisualPageGridTool;
  options: Record<string, unknown>;
  disabled?: boolean;
  onSyncOptions: (patch: Record<string, unknown>) => void;
  onInitTotalPages?: (totalPages: number) => void;
  onChangeFile: () => void;
}

interface OrganizeItem {
  uid: string;
  sourcePage: number | "blank";
}

function buildInitialOrganizeItems(totalPages: number): OrganizeItem[] {
  return Array.from({ length: totalPages }, (_, i) => ({
    uid: `page-${i + 1}-init`,
    sourcePage: i + 1,
  }));
}

export function PdfVisualPageGrid(props: PdfVisualPageGridProps) {
  const fileKey = `${props.toolSlug}-${props.file.name}-${props.file.size}-${props.file.lastModified}`;
  return <PdfVisualPageGridInner key={fileKey} {...props} />;
}

function PdfVisualPageGridInner({
  file,
  toolSlug,
  disabled = false,
  onSyncOptions,
  onInitTotalPages,
  onChangeFile,
}: PdfVisualPageGridProps) {
  const [totalPages, setTotalPages] = useState(0);
  const [loadingDoc, setLoadingDoc] = useState(true);
  const [docError, setDocError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [thumbnails, setThumbnails] = useState<Record<number, string>>({});
  const [failedPages, setFailedPages] = useState<Set<number>>(() => new Set());
  const thumbnailsRef = useRef<Record<number, string>>({});
  const pdfDocRef = useRef<PdfDocLike | null>(null);

  // Extract mode state
  const [selectedExtract, setSelectedExtract] = useState<Set<number>>(() => new Set([1]));
  // Delete mode state
  const [deletedPages, setDeletedPages] = useState<Set<number>>(() => new Set());
  // Rotate mode state: 1-based page -> 0 | 90 | 180 | 270
  const [rotations, setRotations] = useState<Record<number, number>>({});
  // Organize mode state
  const [organizeItems, setOrganizeItems] = useState<OrganizeItem[]>([]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const uidCounterRef = useRef(0);

  const onInitRef = useRef(onInitTotalPages);
  useEffect(() => {
    onInitRef.current = onInitTotalPages;
  }, [onInitTotalPages]);

  const onSyncRef = useRef(onSyncOptions);
  useEffect(() => {
    onSyncRef.current = onSyncOptions;
  }, [onSyncOptions]);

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
        const count = loadedDoc.numPages;
        setTotalPages(count);
        if (toolSlug === "organize-pdf") {
          const initial = buildInitialOrganizeItems(count);
          setOrganizeItems(initial);
          onSyncRef.current({
            pageOrder: initial.map((it) => String(it.sourcePage)).join(", "),
          });
        } else if (toolSlug === "delete-pdf-pages") {
          onSyncRef.current({ pages: "" });
        } else if (toolSlug === "extract-pdf-pages") {
          onSyncRef.current({ pages: "1" });
        } else if (toolSlug === "rotate-pdf") {
          onSyncRef.current({ pages: "all", angle: "90", pageRotations: undefined });
        }
        setLoadingDoc(false);
        onInitRef.current?.(count);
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
  }, [file, toolSlug]);

  const itemCount = toolSlug === "organize-pdf" ? organizeItems.length : totalPages;
  const totalGridPages = Math.max(1, Math.ceil(itemCount / SPLIT_PDF_PAGE_SIZE));
  const safeCurrentPage = Math.min(currentPage, totalGridPages);
  const startIdx = itemCount === 0 ? 0 : (safeCurrentPage - 1) * SPLIT_PDF_PAGE_SIZE;
  const endIdx = Math.min(itemCount, safeCurrentPage * SPLIT_PDF_PAGE_SIZE);

  // Source page numbers (1-based) needed for the active 10-per-page view
  const visibleSourcePages = useMemo(() => {
    if (totalPages === 0) return [];
    if (toolSlug === "organize-pdf") {
      const unique = new Set<number>();
      for (const item of organizeItems.slice(startIdx, endIdx)) {
        if (typeof item.sourcePage === "number") {
          unique.add(item.sourcePage);
        }
      }
      return Array.from(unique);
    }
    const pages: number[] = [];
    for (let p = startIdx + 1; p <= endIdx; p++) {
      pages.push(p);
    }
    return pages;
  }, [totalPages, toolSlug, organizeItems, startIdx, endIdx]);

  // Lazily render only the visible page thumbnails
  useEffect(() => {
    const doc = pdfDocRef.current;
    if (!doc || visibleSourcePages.length === 0) return;

    let cancelled = false;

    async function renderVisibleThumbnails() {
      for (const pageNum of visibleSourcePages) {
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
  }, [visibleSourcePages]);

  // --- Extract handlers ---
  const handleToggleExtract = useCallback(
    (pageNum: number) => {
      if (disabled) return;
      const next = new Set(selectedExtract);
      if (next.has(pageNum)) {
        next.delete(pageNum);
      } else {
        next.add(pageNum);
      }
      setSelectedExtract(next);
      onSyncOptions({ pages: formatPageNumbersToRanges(Array.from(next)) });
    },
    [disabled, selectedExtract, onSyncOptions],
  );

  const handleSelectAllExtract = useCallback(() => {
    if (disabled || totalPages === 0) return;
    const next = new Set(Array.from({ length: totalPages }, (_, i) => i + 1));
    setSelectedExtract(next);
    onSyncOptions({ pages: totalPages > 1 ? `1-${totalPages}` : "1" });
  }, [disabled, totalPages, onSyncOptions]);

  const handleClearExtract = useCallback(() => {
    if (disabled) return;
    setSelectedExtract(new Set());
    onSyncOptions({ pages: "" });
  }, [disabled, onSyncOptions]);

  // --- Delete handlers ---
  const handleToggleDelete = useCallback(
    (pageNum: number) => {
      if (disabled) return;
      const next = new Set(deletedPages);
      if (next.has(pageNum)) {
        next.delete(pageNum);
      } else {
        next.add(pageNum);
      }
      setDeletedPages(next);
      onSyncOptions({ pages: formatPageNumbersToRanges(Array.from(next)) });
    },
    [disabled, deletedPages, onSyncOptions],
  );

  const handleResetDelete = useCallback(() => {
    if (disabled) return;
    setDeletedPages(new Set());
    onSyncOptions({ pages: "" });
  }, [disabled, onSyncOptions]);

  // --- Rotate handlers ---
  const syncRotations = useCallback(
    (nextRotations: Record<number, number>) => {
      const nonZeroEntries = Object.entries(nextRotations)
        .map(([k, v]) => [Number(k), ((v % 360) + 360) % 360] as const)
        .filter(([, deg]) => deg !== 0);

      if (nonZeroEntries.length === 0) {
        onSyncOptions({ pages: "all", angle: "90", pageRotations: undefined });
        return;
      }

      const uniqueAngles = new Set(nonZeroEntries.map(([, deg]) => deg));
      const rotatedPageNums = nonZeroEntries.map(([p]) => p);

      if (uniqueAngles.size === 1) {
        const uniformAngle = nonZeroEntries[0]![1];
        const pagesValue =
          rotatedPageNums.length === totalPages
            ? "all"
            : formatPageNumbersToRanges(rotatedPageNums);
        onSyncOptions({
          pages: pagesValue,
          angle: String(uniformAngle),
          pageRotations: undefined,
        });
      } else {
        const perPageMap: Record<string, number> = {};
        for (const [p, deg] of nonZeroEntries) {
          perPageMap[String(p)] = deg;
        }
        onSyncOptions({
          pages: formatPageNumbersToRanges(rotatedPageNums),
          angle: "90",
          pageRotations: perPageMap,
        });
      }
    },
    [totalPages, onSyncOptions],
  );

  const handleRotatePage = useCallback(
    (pageNum: number) => {
      if (disabled) return;
      const next = {
        ...rotations,
        [pageNum]: ((rotations[pageNum] ?? 0) + 90) % 360,
      };
      setRotations(next);
      syncRotations(next);
    },
    [disabled, rotations, syncRotations],
  );

  const handleRotateAll = useCallback(() => {
    if (disabled || totalPages === 0) return;
    const next: Record<number, number> = {};
    for (let p = 1; p <= totalPages; p++) {
      next[p] = ((rotations[p] ?? 0) + 90) % 360;
    }
    setRotations(next);
    syncRotations(next);
  }, [disabled, totalPages, rotations, syncRotations]);

  const handleResetRotations = useCallback(() => {
    if (disabled) return;
    setRotations({});
    syncRotations({});
  }, [disabled, syncRotations]);

  // --- Organize handlers ---
  const updateOrganizeItems = useCallback(
    (next: OrganizeItem[]) => {
      setOrganizeItems(next);
      onSyncOptions({
        pageOrder: next.map((it) => String(it.sourcePage)).join(", "),
      });
    },
    [onSyncOptions],
  );

  const handleMoveOrganize = useCallback(
    (index: number, delta: -1 | 1) => {
      if (disabled) return;
      const target = index + delta;
      if (target < 0 || target >= organizeItems.length) return;
      const next = [...organizeItems];
      const [moved] = next.splice(index, 1);
      if (moved) {
        next.splice(target, 0, moved);
        updateOrganizeItems(next);
      }
    },
    [disabled, organizeItems, updateOrganizeItems],
  );

  const handleDuplicateOrganize = useCallback(
    (index: number) => {
      if (disabled) return;
      const source = organizeItems[index];
      if (!source) return;
      uidCounterRef.current += 1;
      const copy: OrganizeItem = {
        uid: `page-${source.sourcePage}-dup-${uidCounterRef.current}`,
        sourcePage: source.sourcePage,
      };
      const next = [...organizeItems];
      next.splice(index + 1, 0, copy);
      updateOrganizeItems(next);
    },
    [disabled, organizeItems, updateOrganizeItems],
  );

  const handleRemoveOrganize = useCallback(
    (index: number) => {
      if (disabled || organizeItems.length <= 1) return;
      const next = organizeItems.filter((_, i) => i !== index);
      updateOrganizeItems(next);
    },
    [disabled, organizeItems, updateOrganizeItems],
  );

  const handleInsertBlankOrganize = useCallback(() => {
    if (disabled) return;
    uidCounterRef.current += 1;
    const blank: OrganizeItem = {
      uid: `blank-${uidCounterRef.current}`,
      sourcePage: "blank",
    };
    updateOrganizeItems([...organizeItems, blank]);
  }, [disabled, organizeItems, updateOrganizeItems]);

  const handleResetOrganize = useCallback(() => {
    if (disabled || totalPages === 0) return;
    updateOrganizeItems(buildInitialOrganizeItems(totalPages));
  }, [disabled, totalPages, updateOrganizeItems]);

  const handleDropOrganize = useCallback(
    (targetIndex: number) => {
      if (disabled || dragIndex === null || dragIndex === targetIndex) {
        setDragIndex(null);
        setDragOverIndex(null);
        return;
      }
      const next = [...organizeItems];
      const [moved] = next.splice(dragIndex, 1);
      if (moved) {
        next.splice(targetIndex, 0, moved);
        updateOrganizeItems(next);
      }
      setDragIndex(null);
      setDragOverIndex(null);
    },
    [disabled, dragIndex, organizeItems, updateOrganizeItems],
  );

  const paginationItems = useMemo(
    () => getPaginationItems(safeCurrentPage, totalGridPages),
    [safeCurrentPage, totalGridPages],
  );

  const rotatedCount = useMemo(
    () => Object.values(rotations).filter((deg) => deg % 360 !== 0).length,
    [rotations],
  );

  const statusSummary = useMemo(() => {
    if (totalPages === 0) return null;
    if (toolSlug === "extract-pdf-pages") {
      return (
        <span>
          <strong className="font-semibold text-foreground">{selectedExtract.size}</strong> of{" "}
          {totalPages} selected to extract
        </span>
      );
    }
    if (toolSlug === "delete-pdf-pages") {
      const remaining = totalPages - deletedPages.size;
      return (
        <span>
          <strong className="font-semibold text-destructive">{deletedPages.size}</strong> marked to
          delete &bull; <strong className="font-semibold text-foreground">{remaining}</strong> kept
        </span>
      );
    }
    if (toolSlug === "rotate-pdf") {
      return rotatedCount === 0 ? (
        <span>Click a page or Rotate All to set orientation</span>
      ) : (
        <span>
          <strong className="font-semibold text-foreground">{rotatedCount}</strong>{" "}
          {rotatedCount === 1 ? "page" : "pages"} rotated
        </span>
      );
    }
    return (
      <span>
        <strong className="font-semibold text-foreground">{organizeItems.length}</strong>{" "}
        {organizeItems.length === 1 ? "page" : "pages"} in output sequence
      </span>
    );
  }, [totalPages, toolSlug, selectedExtract.size, deletedPages.size, rotatedCount, organizeItems.length]);

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* Top File & Action Bar */}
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
                Showing {startIdx + 1}–{endIdx} of {itemCount} &bull; {statusSummary}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {toolSlug === "extract-pdf-pages" && totalPages > 0 && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={handleSelectAllExtract}
                className="h-8 rounded-xl text-xs"
              >
                Select All
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled || selectedExtract.size === 0}
                onClick={handleClearExtract}
                className="h-8 rounded-xl text-xs"
              >
                Clear
              </Button>
            </>
          )}

          {toolSlug === "delete-pdf-pages" && deletedPages.size > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={handleResetDelete}
              className="h-8 gap-1.5 rounded-xl text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restore All
            </Button>
          )}

          {toolSlug === "rotate-pdf" && totalPages > 0 && (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={disabled}
                onClick={handleRotateAll}
                className="h-8 gap-1.5 rounded-xl text-xs"
              >
                <RotateCw className="h-3.5 w-3.5" />
                Rotate All 90°
              </Button>
              {rotatedCount > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={handleResetRotations}
                  className="h-8 gap-1.5 rounded-xl text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </Button>
              )}
            </>
          )}

          {toolSlug === "organize-pdf" && totalPages > 0 && (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={disabled}
                onClick={handleInsertBlankOrganize}
                className="h-8 gap-1.5 rounded-xl text-xs"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                Add Blank
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={handleResetOrganize}
                className="h-8 gap-1.5 rounded-xl text-xs"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Order
              </Button>
            </>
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

      {/* Validation Warnings */}
      {toolSlug === "extract-pdf-pages" && totalPages > 0 && selectedExtract.size === 0 && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-800 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>Select at least one page to extract.</span>
        </div>
      )}

      {toolSlug === "delete-pdf-pages" && totalPages > 0 && deletedPages.size >= totalPages && (
        <div className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs font-medium text-destructive">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>All pages are marked for deletion. Restore at least one page to continue.</span>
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
            {toolSlug === "organize-pdf"
              ? organizeItems.slice(startIdx, endIdx).map((item, localIdx) => {
                  const globalIdx = startIdx + localIdx;
                  const isBlank = item.sourcePage === "blank";
                  const thumbUrl =
                    typeof item.sourcePage === "number" ? thumbnails[item.sourcePage] : undefined;
                  const isFailed =
                    typeof item.sourcePage === "number" ? failedPages.has(item.sourcePage) : false;
                  const isDragOver = dragOverIndex === globalIdx && dragIndex !== globalIdx;

                  return (
                    <div
                      key={item.uid}
                      draggable={!disabled}
                      onDragStart={() => setDragIndex(globalIdx)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragOverIndex !== globalIdx) setDragOverIndex(globalIdx);
                      }}
                      onDragLeave={() => {
                        if (dragOverIndex === globalIdx) setDragOverIndex(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDropOrganize(globalIdx);
                      }}
                      onDragEnd={() => {
                        setDragIndex(null);
                        setDragOverIndex(null);
                      }}
                      className={cn(
                        "group relative flex flex-col overflow-hidden rounded-2xl border bg-card shadow-xs transition-all duration-150",
                        isDragOver
                          ? "border-primary ring-2 ring-primary/30 scale-[1.02]"
                          : "border-border/80 hover:border-primary/40 hover:shadow-md",
                        dragIndex === globalIdx && "opacity-50",
                      )}
                    >
                      {/* Header */}
                      <div className="flex items-center justify-between gap-1 border-b border-border/60 bg-secondary/35 px-2.5 py-2">
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-foreground tabular-nums">
                          <GripVertical className="h-3.5 w-3.5 cursor-grab text-muted-foreground" />
                          #{globalIdx + 1}
                        </span>
                        <Badge variant="secondary" className="rounded-full px-2 py-0 text-[10px]">
                          {isBlank ? "Blank" : `Src p.${item.sourcePage}`}
                        </Badge>
                      </div>

                      {/* Preview */}
                      <div className="relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden bg-muted/35 p-2.5">
                        {isBlank ? (
                          <div className="flex h-full w-full flex-col items-center justify-center rounded-md border border-dashed border-border bg-background text-xs text-muted-foreground">
                            <FilePlus2 className="mb-1 h-5 w-5 opacity-60" />
                            Blank Page
                          </div>
                        ) : thumbUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={thumbUrl}
                            alt={`Source page ${item.sourcePage}`}
                            draggable={false}
                            className="h-full w-full rounded-md border border-border/50 bg-white object-contain shadow-xs"
                          />
                        ) : isFailed ? (
                          <span className="text-xs text-muted-foreground">Preview unavailable</span>
                        ) : (
                          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                        )}
                      </div>

                      {/* Organize Controls */}
                      <div className="grid grid-cols-4 gap-1 border-t border-border/60 bg-card p-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={disabled || globalIdx === 0}
                          onClick={() => handleMoveOrganize(globalIdx, -1)}
                          title="Move earlier"
                          className="h-7 w-full rounded-lg"
                        >
                          <ArrowLeft className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={disabled || globalIdx === organizeItems.length - 1}
                          onClick={() => handleMoveOrganize(globalIdx, 1)}
                          title="Move later"
                          className="h-7 w-full rounded-lg"
                        >
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={disabled}
                          onClick={() => handleDuplicateOrganize(globalIdx)}
                          title="Duplicate page"
                          className="h-7 w-full rounded-lg"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={disabled || organizeItems.length <= 1}
                          onClick={() => handleRemoveOrganize(globalIdx)}
                          title="Remove page"
                          className="h-7 w-full rounded-lg text-destructive hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })
              : visibleSourcePages.map((pageNum) => {
                  const thumbUrl = thumbnails[pageNum];
                  const isFailed = failedPages.has(pageNum);
                  const isSelectedExtract =
                    toolSlug === "extract-pdf-pages" && selectedExtract.has(pageNum);
                  const isDeleted =
                    toolSlug === "delete-pdf-pages" && deletedPages.has(pageNum);
                  const rotDeg = toolSlug === "rotate-pdf" ? (rotations[pageNum] ?? 0) : 0;

                  const handleCardClick = () => {
                    if (toolSlug === "extract-pdf-pages") handleToggleExtract(pageNum);
                    else if (toolSlug === "delete-pdf-pages") handleToggleDelete(pageNum);
                    else if (toolSlug === "rotate-pdf") handleRotatePage(pageNum);
                  };

                  return (
                    <div
                      key={pageNum}
                      role="button"
                      tabIndex={disabled ? -1 : 0}
                      onClick={handleCardClick}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleCardClick();
                        }
                      }}
                      className={cn(
                        "group relative flex cursor-pointer flex-col overflow-hidden rounded-2xl border bg-card shadow-xs transition-all duration-200 select-none",
                        isSelectedExtract
                          ? "border-primary ring-2 ring-primary/25 shadow-sm"
                          : isDeleted
                            ? "border-destructive/50 bg-destructive/5"
                            : rotDeg !== 0
                              ? "border-primary/70 ring-1 ring-primary/20"
                              : "border-border/80 hover:border-primary/40 hover:-translate-y-0.5 hover:shadow-md",
                        disabled && "pointer-events-none opacity-60",
                      )}
                    >
                      {/* Header */}
                      <div className="flex items-center justify-between gap-1 border-b border-border/60 bg-secondary/35 px-3 py-2">
                        <span
                          className={cn(
                            "text-xs font-semibold tabular-nums",
                            isDeleted ? "line-through text-muted-foreground" : "text-foreground",
                          )}
                        >
                          Page {pageNum}
                        </span>
                        {isSelectedExtract && (
                          <Badge className="gap-1 rounded-full px-2 py-0 text-[10px]">
                            <Check className="h-2.5 w-2.5" />
                            Extract
                          </Badge>
                        )}
                        {isDeleted && (
                          <Badge variant="destructive" className="rounded-full px-2 py-0 text-[10px]">
                            Delete
                          </Badge>
                        )}
                        {toolSlug === "rotate-pdf" && rotDeg !== 0 && (
                          <Badge variant="secondary" className="rounded-full px-2 py-0 text-[10px]">
                            +{rotDeg}°
                          </Badge>
                        )}
                      </div>

                      {/* Thumbnail */}
                      <div className="relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden bg-muted/35 p-2.5">
                        {thumbUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={thumbUrl}
                            alt={`Page ${pageNum}`}
                            draggable={false}
                            style={
                              rotDeg !== 0
                                ? { transform: `rotate(${rotDeg}deg)` }
                                : undefined
                            }
                            className={cn(
                              "h-full w-full rounded-md border border-border/50 bg-white object-contain shadow-xs transition-transform duration-200",
                              isDeleted && "opacity-35 grayscale",
                            )}
                          />
                        ) : isFailed ? (
                          <span className="text-xs text-muted-foreground">Preview unavailable</span>
                        ) : (
                          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                        )}
                      </div>

                      {/* Footer action hint */}
                      <div className="flex items-center justify-center border-t border-border/60 bg-card px-2 py-1.5">
                        {toolSlug === "extract-pdf-pages" && (
                          <span className="text-[11px] font-medium text-muted-foreground">
                            {isSelectedExtract ? "Click to deselect" : "Click to select"}
                          </span>
                        )}
                        {toolSlug === "delete-pdf-pages" && (
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 text-[11px] font-medium",
                              isDeleted ? "text-foreground" : "text-muted-foreground",
                            )}
                          >
                            {isDeleted ? (
                              <>
                                <Undo2 className="h-3 w-3" />
                                Click to restore
                              </>
                            ) : (
                              <>
                                <Trash2 className="h-3 w-3" />
                                Click to delete
                              </>
                            )}
                          </span>
                        )}
                        {toolSlug === "rotate-pdf" && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground group-hover:text-foreground">
                            <RotateCw className="h-3 w-3" />
                            Rotate 90°
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
          </div>

          {/* Pagination Bar */}
          {totalGridPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80 bg-card/85 px-4 py-2.5">
              <p className="text-xs text-muted-foreground">
                View <span className="font-semibold text-foreground">{safeCurrentPage}</span> of{" "}
                <span className="font-semibold text-foreground">{totalGridPages}</span> (10 pages per view)
              </p>

              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={safeCurrentPage <= 1}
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
                      variant={item === safeCurrentPage ? "default" : "ghost"}
                      size="sm"
                      onClick={() => setCurrentPage(item)}
                      className="h-8 w-8 rounded-xl p-0 text-xs tabular-nums"
                    >
                      {item}
                    </Button>
                  ),
                )}

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={safeCurrentPage >= totalGridPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalGridPages, p + 1))}
                  className="h-8 gap-1 rounded-xl px-2.5 text-xs"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
