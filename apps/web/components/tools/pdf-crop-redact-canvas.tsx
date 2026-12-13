"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Crop,
  EyeOff,
  FileText,
  Loader2,
  RotateCcw,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn, formatBytes } from "@/lib/utils";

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

export type CropRedactTool = "crop-pdf" | "redact-pdf";

export interface RedactBox {
  page: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface PdfCropRedactCanvasProps {
  file: File;
  toolSlug: CropRedactTool;
  options: Record<string, unknown>;
  disabled?: boolean;
  onSyncOptions: (patch: Record<string, unknown>) => void;
  onChangeFile: () => void;
}

interface DragRect {
  startX: number;
  startY: number;
  currX: number;
  currY: number;
}

function parseRedactBoxes(options: Record<string, unknown>): RedactBox[] {
  const raw = Array.isArray(options.boxes)
    ? options.boxes
    : (() => {
        if (typeof options.boxesJson !== "string" || !options.boxesJson.trim()) return [];
        try {
          const parsed = JSON.parse(options.boxesJson) as unknown;
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })();

  return raw
    .filter(
      (b): b is RedactBox =>
        typeof b === "object" &&
        b !== null &&
        typeof (b as RedactBox).x0 === "number" &&
        typeof (b as RedactBox).y0 === "number" &&
        typeof (b as RedactBox).x1 === "number" &&
        typeof (b as RedactBox).y1 === "number",
    )
    .map((b) => ({
      page: typeof b.page === "number" ? b.page : 1,
      x0: b.x0,
      y0: b.y0,
      x1: b.x1,
      y1: b.y1,
    }));
}

export function PdfCropRedactCanvas(props: PdfCropRedactCanvasProps) {
  const fileKey = `${props.toolSlug}-${props.file.name}-${props.file.size}-${props.file.lastModified}`;
  return <PdfCropRedactCanvasInner key={fileKey} {...props} />;
}

function PdfCropRedactCanvasInner({
  file,
  toolSlug,
  options,
  disabled = false,
  onSyncOptions,
  onChangeFile,
}: PdfCropRedactCanvasProps) {
  const [totalPages, setTotalPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [loadingDoc, setLoadingDoc] = useState(true);
  const [renderingPage, setRenderingPage] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [pageSizePt, setPageSizePt] = useState<{ width: number; height: number }>({
    width: 612,
    height: 792,
  });

  const pdfDocRef = useRef<PdfDocLike | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  const [dragRect, setDragRect] = useState<DragRect | null>(null);

  // Load PDF document
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: PdfDocLike | null = null;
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
      } catch (err) {
        loadedDoc?.destroy?.().catch(() => undefined);
        if (!cancelled) {
          setDocError(err instanceof Error ? err.message : "Failed to load PDF preview.");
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

  // Render active page onto canvas
  useEffect(() => {
    const doc = pdfDocRef.current;
    const canvas = canvasRef.current;
    if (!doc || !canvas || totalPages === 0) return;

    let cancelled = false;
    setRenderingPage(true);

    async function renderPage() {
      try {
        const page = await doc!.getPage(currentPage);
        if (cancelled) return;

        const baseVp = page.getViewport({ scale: 1 });
        setPageSizePt({ width: baseVp.width, height: baseVp.height });

        const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
        const targetCssWidth = 640;
        const scale = baseVp.width > 0 ? (targetCssWidth * dpr) / baseVp.width : 1.5;
        const viewport = page.getViewport({ scale });

        const targetCanvas = canvasRef.current;
        if (!targetCanvas) return;
        targetCanvas.width = Math.max(1, Math.floor(viewport.width));
        targetCanvas.height = Math.max(1, Math.floor(viewport.height));

        const ctx = targetCanvas.getContext("2d");
        if (!ctx) throw new Error("Canvas context unavailable");

        await page.render({ canvasContext: ctx, viewport, canvas: targetCanvas }).promise;
      } catch (err) {
        if (!cancelled) {
          setDocError(err instanceof Error ? err.message : "Failed to render PDF page.");
        }
      } finally {
        if (!cancelled) setRenderingPage(false);
      }
    }

    renderPage();

    return () => {
      cancelled = true;
    };
  }, [totalPages, currentPage]);

  const redactBoxes = useMemo(() => parseRedactBoxes(options), [options]);
  const currentPageBoxes = useMemo(
    () =>
      redactBoxes
        .map((box, index) => ({ box, index }))
        .filter((item) => item.box.page === currentPage),
    [redactBoxes, currentPage],
  );

  const fillColor = typeof options.fillColor === "string" && options.fillColor ? options.fillColor : "#000000";

  // Crop margins in PDF points
  const cropMargins = useMemo(() => {
    const top = Math.max(0, Number(options.top || 0));
    const right = Math.max(0, Number(options.right || 0));
    const bottom = Math.max(0, Number(options.bottom || 0));
    const left = Math.max(0, Number(options.left || 0));
    return { top, right, bottom, left };
  }, [options.top, options.right, options.bottom, options.left]);

  const getRelativeCoords = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const el = overlayRef.current;
    if (!el) return { x: 0, y: 0, width: 1, height: 1 };
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    return { x, y, width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (disabled || loadingDoc || renderingPage) return;
      // Ignore clicks on delete buttons inside redaction boxes
      if ((e.target as HTMLElement).closest("[data-redact-remove]")) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const { x, y } = getRelativeCoords(e);
      setDragRect({ startX: x, startY: y, currX: x, currY: y });
    },
    [disabled, loadingDoc, renderingPage, getRelativeCoords],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragRect) return;
      const { x, y } = getRelativeCoords(e);
      setDragRect((prev) => (prev ? { ...prev, currX: x, currY: y } : null));
    },
    [dragRect, getRelativeCoords],
  );

  const commitDragRect = useCallback(
    (rect: DragRect) => {
      const el = overlayRef.current;
      if (!el) return;
      const bounds = el.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;

      const leftPx = Math.min(rect.startX, rect.currX);
      const rightPx = Math.max(rect.startX, rect.currX);
      const topPx = Math.min(rect.startY, rect.currY);
      const bottomPx = Math.max(rect.startY, rect.currY);

      if (rightPx - leftPx < 6 || bottomPx - topPx < 6) return;

      const scaleX = pageSizePt.width / bounds.width;
      const scaleY = pageSizePt.height / bounds.height;

      if (toolSlug === "crop-pdf") {
        const rawLeft = Math.round(leftPx * scaleX);
        const rawTop = Math.round(topPx * scaleY);
        const rawRight = Math.round((bounds.width - rightPx) * scaleX);
        const rawBottom = Math.round((bounds.height - bottomPx) * scaleY);

        // Enforce minimum 36pt remaining page dimensions (matching pdf-processor.ts)
        const maxHorizontal = Math.max(0, Math.floor(pageSizePt.width - 36));
        const maxVertical = Math.max(0, Math.floor(pageSizePt.height - 36));
        const left = Math.max(0, Math.min(rawLeft, maxHorizontal));
        const right = Math.max(0, Math.min(rawRight, Math.max(0, maxHorizontal - left)));
        const top = Math.max(0, Math.min(rawTop, maxVertical));
        const bottom = Math.max(0, Math.min(rawBottom, Math.max(0, maxVertical - top)));

        onSyncOptions({ top, right, bottom, left });
      } else {
        const newBox: RedactBox = {
          page: currentPage,
          x0: Math.round(leftPx * scaleX),
          y0: Math.round(topPx * scaleY),
          x1: Math.round(rightPx * scaleX),
          y1: Math.round(bottomPx * scaleY),
        };
        const nextBoxes = [...redactBoxes, newBox];
        onSyncOptions({ boxesJson: JSON.stringify(nextBoxes) });
      }
    },
    [pageSizePt, toolSlug, currentPage, redactBoxes, onSyncOptions],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragRect) return;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      commitDragRect(dragRect);
      setDragRect(null);
    },
    [dragRect, commitDragRect],
  );

  const handleRemoveRedactBox = useCallback(
    (indexToRemove: number) => {
      if (disabled) return;
      const nextBoxes = redactBoxes.filter((_, i) => i !== indexToRemove);
      onSyncOptions({ boxesJson: JSON.stringify(nextBoxes) });
    },
    [disabled, redactBoxes, onSyncOptions],
  );

  const handleClearPageRedactions = useCallback(() => {
    if (disabled) return;
    const nextBoxes = redactBoxes.filter((b) => b.page !== currentPage);
    onSyncOptions({ boxesJson: JSON.stringify(nextBoxes) });
  }, [disabled, redactBoxes, currentPage, onSyncOptions]);

  const handleClearAllRedactions = useCallback(() => {
    if (disabled) return;
    onSyncOptions({ boxesJson: "[]" });
  }, [disabled, onSyncOptions]);

  const handleResetCrop = useCallback(() => {
    if (disabled) return;
    onSyncOptions({ top: 0, right: 0, bottom: 0, left: 0 });
  }, [disabled, onSyncOptions]);

  // Percentage overlay for crop box
  const cropOverlayPct = useMemo(() => {
    const w = Math.max(1, pageSizePt.width);
    const h = Math.max(1, pageSizePt.height);
    const leftPct = Math.max(0, Math.min(100, (cropMargins.left / w) * 100));
    const rightPct = Math.max(0, Math.min(100 - leftPct, (cropMargins.right / w) * 100));
    const topPct = Math.max(0, Math.min(100, (cropMargins.top / h) * 100));
    const bottomPct = Math.max(0, Math.min(100 - topPct, (cropMargins.bottom / h) * 100));
    return {
      left: `${leftPct}%`,
      top: `${topPct}%`,
      width: `${Math.max(0, 100 - leftPct - rightPct)}%`,
      height: `${Math.max(0, 100 - topPct - bottomPct)}%`,
    };
  }, [cropMargins, pageSizePt]);

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80 bg-card/90 px-4 py-3 shadow-xs backdrop-blur-xs">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-500/20 bg-rose-500/10 text-rose-600 dark:text-rose-400">
            <FileText className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate max-w-[220px] sm:max-w-xs text-sm font-semibold text-foreground">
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
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
              {toolSlug === "crop-pdf" ? (
                <>
                  <Crop className="h-3.5 w-3.5 text-primary" />
                  <span>
                    Drag across the page to set crop area &bull;{" "}
                    <span className="font-medium text-foreground tabular-nums">
                      T:{cropMargins.top} R:{cropMargins.right} B:{cropMargins.bottom} L:{cropMargins.left} pt
                    </span>
                  </span>
                </>
              ) : (
                <>
                  <EyeOff className="h-3.5 w-3.5 text-primary" />
                  <span>
                    Click &amp; drag to mark redaction regions &bull;{" "}
                    <strong className="font-semibold text-foreground">{redactBoxes.length}</strong>{" "}
                    {redactBoxes.length === 1 ? "region" : "regions"} marked
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {toolSlug === "crop-pdf" &&
            (cropMargins.top > 0 ||
              cropMargins.right > 0 ||
              cropMargins.bottom > 0 ||
              cropMargins.left > 0) && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={handleResetCrop}
                className="h-8 gap-1.5 rounded-xl text-xs"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Margins
              </Button>
            )}

          {toolSlug === "redact-pdf" && currentPageBoxes.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={handleClearPageRedactions}
              className="h-8 gap-1.5 rounded-xl text-xs"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Page ({currentPageBoxes.length})
            </Button>
          )}

          {toolSlug === "redact-pdf" && redactBoxes.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={handleClearAllRedactions}
              className="h-8 gap-1.5 rounded-xl text-xs text-destructive hover:text-destructive"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Clear All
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

      {/* Main Canvas Stage */}
      {loadingDoc ? (
        <div className="flex flex-1 min-h-[360px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-card/40 p-8">
          <Loader2 className="h-7 w-7 animate-spin text-primary" />
          <p className="text-sm font-medium text-muted-foreground">Loading PDF preview...</p>
        </div>
      ) : docError ? (
        <div className="flex flex-1 min-h-[300px] flex-col items-center justify-center gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-8 text-center">
          <AlertTriangle className="h-7 w-7 text-destructive" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">Unable to preview PDF page</p>
            <p className="text-xs text-muted-foreground">{docError}</p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={onChangeFile}>
            Choose another PDF
          </Button>
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center gap-3">
          {/* Interactive Page Container */}
          <div className="relative inline-flex max-w-[640px] w-full justify-center overflow-hidden rounded-xl border border-border bg-white shadow-md">
            <canvas ref={canvasRef} className="block h-auto w-full" />

            {renderingPage && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-background/40 backdrop-blur-[1px]">
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
              </div>
            )}

            {/* Interactive Overlay */}
            <div
              ref={overlayRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={() => setDragRect(null)}
              className={cn(
                "absolute inset-0 touch-none select-none",
                disabled ? "cursor-not-allowed" : "cursor-crosshair",
              )}
            >
              {/* Crop Box Visualization */}
              {toolSlug === "crop-pdf" && (
                <div
                  className="pointer-events-none absolute border-2 border-primary bg-primary/5 shadow-[0_0_0_9999px_rgba(0,0,0,0.42)]"
                  style={cropOverlayPct}
                >
                  <span className="absolute top-1.5 left-1.5 rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground shadow-xs">
                    Crop Area
                  </span>
                </div>
              )}

              {/* Saved Redaction Boxes for Current Page */}
              {toolSlug === "redact-pdf" &&
                currentPageBoxes.map(({ box, index }) => {
                  const leftPct = (box.x0 / Math.max(1, pageSizePt.width)) * 100;
                  const topPct = (box.y0 / Math.max(1, pageSizePt.height)) * 100;
                  const widthPct = ((box.x1 - box.x0) / Math.max(1, pageSizePt.width)) * 100;
                  const heightPct = ((box.y1 - box.y0) / Math.max(1, pageSizePt.height)) * 100;

                  return (
                    <div
                      key={`${box.page}-${index}-${box.x0}-${box.y0}`}
                      className="group absolute border border-white/60 shadow-xs"
                      style={{
                        left: `${leftPct}%`,
                        top: `${topPct}%`,
                        width: `${widthPct}%`,
                        height: `${heightPct}%`,
                        backgroundColor: fillColor,
                        opacity: 0.88,
                      }}
                    >
                      <button
                        type="button"
                        data-redact-remove="true"
                        disabled={disabled}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveRedactBox(index);
                        }}
                        title="Remove redaction box"
                        className="absolute -top-2 -right-2 hidden h-5 w-5 items-center justify-center rounded-full bg-destructive text-destructive-foreground shadow-sm group-hover:flex"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}

              {/* Live Drag Selection Rectangle */}
              {dragRect && (
                <div
                  className={cn(
                    "pointer-events-none absolute border-2",
                    toolSlug === "crop-pdf"
                      ? "border-dashed border-primary bg-primary/15"
                      : "border-red-500 bg-black/70",
                  )}
                  style={{
                    left: `${Math.min(dragRect.startX, dragRect.currX)}px`,
                    top: `${Math.min(dragRect.startY, dragRect.currY)}px`,
                    width: `${Math.abs(dragRect.currX - dragRect.startX)}px`,
                    height: `${Math.abs(dragRect.currY - dragRect.startY)}px`,
                  }}
                />
              )}
            </div>
          </div>

          {/* Page Navigation Bar */}
          {totalPages > 1 && (
            <div className="flex items-center gap-3 rounded-2xl border border-border/80 bg-card/90 px-4 py-2 shadow-xs">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={currentPage <= 1 || renderingPage}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="h-8 gap-1 rounded-xl px-2.5 text-xs"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </Button>
              <span className="text-xs font-medium text-muted-foreground tabular-nums">
                Page <strong className="text-foreground">{currentPage}</strong> of{" "}
                <strong className="text-foreground">{totalPages}</strong>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={currentPage >= totalPages || renderingPage}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="h-8 gap-1 rounded-xl px-2.5 text-xs"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
