"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ImagePlus, Move, PenTool, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { ensureEditorFontLoaded } from "./font-loader";
import { extractDetectedGraphicBlocks } from "./image-extraction";
import {
  extractDetectedTextBlocks,
  sampleTextBlockColorsFromCanvas,
  type PdfJsPageLike,
} from "./text-extraction";
import {
  fontFamilyToCss,
  isDragDrawTool,
  isTextLikeType,
  type DetectedGraphicBlock,
  type DetectedTextBlock,
  type EditorOverlayItem,
  type EditorToolMode,
  type ToolStyleDefaults,
} from "./types";

interface PdfPageCanvasProps {
  page: PdfJsPageLike | null;
  pageNumber: number;
  zoom: number;
  pageSizePt: { width: number; height: number };
  onPageSizeChange: (size: { width: number; height: number }) => void;
  activeMode: EditorToolMode;
  styleDefaults: ToolStyleDefaults;
  overlays: EditorOverlayItem[];
  selectedId: string | null;
  selectedGraphic: DetectedGraphicBlock | null;
  editingId: string | null;
  onSelect: (id: string | null) => void;
  onSelectGraphic: (graphic: DetectedGraphicBlock | null) => void;
  onStartEditing: (id: string | null) => void;
  onCreateOverlay: (item: EditorOverlayItem, opts?: { select?: boolean; edit?: boolean }) => void;
  onUpdateOverlay: (id: string, patch: Partial<EditorOverlayItem>, opts?: { recordHistory?: boolean }) => void;
  onUpdateOverlayLive: (id: string, patch: Partial<EditorOverlayItem>) => void;
  onDeleteOverlay: (id: string, opts?: { recordHistory?: boolean }) => void;
  onBeginInteraction: () => void;
  onCommitInteraction: (changed: boolean) => void;
  onSwitchToSelect: () => void;
  onReplaceGraphicWithSignature: (graphic: DetectedGraphicBlock) => void;
  onReplaceGraphicWithImage: (graphic: DetectedGraphicBlock) => void;
  onDeleteGraphic: (graphic: DetectedGraphicBlock) => void;
  onRequestReplaceOverlaySignature: (overlayId: string) => void;
  liftGraphicRef?: React.MutableRefObject<((graphic: DetectedGraphicBlock) => void) | null>;
  createId: (prefix: string) => string;
}

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "start" | "end";

interface DragState {
  kind: "move" | "resize";
  itemId: string;
  handle?: ResizeHandle;
  startClientX: number;
  startClientY: number;
  origItem: EditorOverlayItem;
  moved: boolean;
  skipCommitHistory?: boolean;
}

interface PendingGraphicDrag {
  graphic: DetectedGraphicBlock;
  startClientX: number;
  startClientY: number;
}

interface DrawDraft {
  mode: EditorToolMode;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

function getFreehandBounds(points?: Array<{ x: number; y: number }>) {
  if (!points || points.length === 0) return { x: 0, y: 0, width: 20, height: 20 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    x: minX - 4,
    y: minY - 4,
    width: Math.max(16, maxX - minX + 8),
    height: Math.max(16, maxY - minY + 8),
  };
}

function getItemBox(item: EditorOverlayItem): { x: number; y: number; width: number; height: number } {
  if (item.type === "freehand") {
    return getFreehandBounds(item.points);
  }
  if (item.type === "line" || item.type === "arrow") {
    const x2 = item.x2 ?? item.x + (item.width ?? 100);
    const y2 = item.y2 ?? item.y;
    return {
      x: Math.min(item.x, x2),
      y: Math.min(item.y, y2),
      width: Math.max(12, Math.abs(x2 - item.x)),
      height: Math.max(12, Math.abs(y2 - item.y)),
    };
  }
  return {
    x: item.x,
    y: item.y,
    width: item.width ?? (item.type === "stamp" ? 130 : item.type === "comment" ? 160 : 140),
    height: item.height ?? (item.type === "stamp" ? 34 : item.type === "comment" ? 44 : 24),
  };
}

function buildArrowHeadPoints(x1: number, y1: number, x2: number, y2: number, strokeWidth: number): string {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const headLen = Math.max(10, strokeWidth * 4.2);
  const spread = Math.PI / 6.5;
  const p1x = x2 - headLen * Math.cos(angle - spread);
  const p1y = y2 - headLen * Math.sin(angle - spread);
  const p2x = x2 - headLen * Math.cos(angle + spread);
  const p2y = y2 - headLen * Math.sin(angle + spread);
  return `${x2},${y2} ${p1x},${p1y} ${p2x},${p2y}`;
}

export function PdfPageCanvas({
  page,
  pageNumber,
  zoom,
  pageSizePt,
  onPageSizeChange,
  activeMode,
  styleDefaults,
  overlays,
  selectedId,
  selectedGraphic,
  editingId,
  onSelect,
  onSelectGraphic,
  onStartEditing,
  onCreateOverlay,
  onUpdateOverlay,
  onUpdateOverlayLive,
  onDeleteOverlay,
  onBeginInteraction,
  onCommitInteraction,
  onSwitchToSelect,
  onReplaceGraphicWithSignature,
  onReplaceGraphicWithImage,
  onDeleteGraphic,
  onRequestReplaceOverlaySignature,
  liftGraphicRef,
  createId,
}: PdfPageCanvasProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<{ cancel?: () => void } | null>(null);
  const textCacheRef = useRef<Map<string, DetectedTextBlock[]>>(new Map());
  const graphicCacheRef = useRef<Map<string, DetectedGraphicBlock[]>>(new Map());
  const newlyCreatedIdRef = useRef<string | null>(null);

  const [detectedBlocks, setDetectedBlocks] = useState<DetectedTextBlock[]>([]);
  const [detectedGraphics, setDetectedGraphics] = useState<DetectedGraphicBlock[]>([]);
  const [hoveredBlockId, setHoveredBlockId] = useState<string | null>(null);
  const [hoveredGraphicId, setHoveredGraphicId] = useState<string | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [snapGuides, setSnapGuides] = useState<{ vertical?: number; horizontal?: number } | null>(null);
  const [pendingGraphicDrag, setPendingGraphicDrag] = useState<PendingGraphicDrag | null>(null);
  const [drawDraft, setDrawDraft] = useState<DrawDraft | null>(null);
  const [freehandPoints, setFreehandPoints] = useState<Array<{ x: number; y: number }> | null>(null);

  // Lazily load web fonts for any active overlay or current tool default
  useEffect(() => {
    ensureEditorFontLoaded(styleDefaults.fontFamily);
    for (const ov of overlays) {
      if (ov.fontFamily) {
        ensureEditorFontLoaded(ov.fontFamily);
      }
    }
  }, [overlays, styleDefaults.fontFamily]);

  // Render PDF page on HiDPI canvas
  useEffect(() => {
    if (!page || !canvasRef.current) return;
    let cancelled = false;

    const baseVp = page.getViewport({ scale: 1 });
    onPageSizeChange({ width: baseVp.width, height: baseVp.height });

    const scaledVp = page.getViewport({ scale: zoom });
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const canvas = canvasRef.current;
    canvas.width = Math.max(1, Math.round(scaledVp.width * dpr));
    canvas.height = Math.max(1, Math.round(scaledVp.height * dpr));
    canvas.style.width = `${scaledVp.width}px`;
    canvas.style.height = `${scaledVp.height}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (renderTaskRef.current?.cancel) {
      try {
        renderTaskRef.current.cancel();
      } catch {
        // Ignore cancel errors
      }
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const task = page.render({ canvasContext: ctx, viewport: scaledVp, canvas });
    renderTaskRef.current = task;

    task.promise.catch(() => {
      // Ignore cancelled renders when zooming or switching pages rapidly
    });

    return () => {
      cancelled = true;
      if (task.cancel) {
        try {
          task.cancel();
        } catch {
          // Ignore
        }
      }
      void cancelled;
    };
  }, [page, zoom, onPageSizeChange]);

  // Extract clickable text blocks and embedded images/vector signatures once per page
  useEffect(() => {
    if (!page) return;
    let cancelled = false;
    const cacheKey = `${pageNumber}-${pageSizePt.width}x${pageSizePt.height}`;

    (async () => {
      const cachedText = textCacheRef.current.get(cacheKey);
      const cachedGraphics = graphicCacheRef.current.get(cacheKey);
      if (cachedText && cachedGraphics) {
        await Promise.resolve();
        if (cancelled) return;
        setDetectedBlocks(cachedText);
        setDetectedGraphics(cachedGraphics);
        return;
      }

      try {
        const blocks = cachedText ?? (await extractDetectedTextBlocks(page, pageNumber));
        if (cancelled) return;
        textCacheRef.current.set(cacheKey, blocks);
        setDetectedBlocks(blocks);

        const graphics =
          cachedGraphics ?? (await extractDetectedGraphicBlocks(page, pageNumber, blocks));
        if (cancelled) return;
        graphicCacheRef.current.set(cacheKey, graphics);
        setDetectedGraphics(graphics);
      } catch {
        if (!cancelled) {
          setDetectedBlocks((prev) => prev);
          setDetectedGraphics([]);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [page, pageNumber, pageSizePt.width, pageSizePt.height]);

  const visibleDetectedBlocks = page ? detectedBlocks : [];
  const visibleDetectedGraphics = page ? detectedGraphics : [];

  // Clear caches if page reference is null (new PDF loaded)
  useEffect(() => {
    if (!page) {
      textCacheRef.current.clear();
      graphicCacheRef.current.clear();
    }
  }, [page]);

  // Crop the exact HiDPI rendered pixels of a detected graphic from the PDF canvas
  const cropGraphicFromCanvas = useCallback(
    (graphic: DetectedGraphicBlock): string | null => {
      const canvas = canvasRef.current;
      if (!canvas || pageSizePt.width <= 0 || pageSizePt.height <= 0) return null;
      const scaleX = canvas.width / pageSizePt.width;
      const scaleY = canvas.height / pageSizePt.height;
      const sx = Math.max(0, Math.floor(graphic.x * scaleX));
      const sy = Math.max(0, Math.floor(graphic.y * scaleY));
      const sw = Math.max(1, Math.min(canvas.width - sx, Math.ceil(graphic.width * scaleX)));
      const sh = Math.max(1, Math.min(canvas.height - sy, Math.ceil(graphic.height * scaleY)));

      const off = document.createElement("canvas");
      off.width = sw;
      off.height = sh;
      const ctx = off.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
      return off.toDataURL("image/png");
    },
    [pageSizePt.width, pageSizePt.height],
  );

  // Lift an existing PDF image/signature into a movable, resizable overlay with maskRect
  const liftDetectedGraphic = useCallback(
    (graphic: DetectedGraphicBlock, startDrag?: { clientX: number; clientY: number }) => {
      const dataUrl = cropGraphicFromCanvas(graphic);
      if (!dataUrl) return;
      const sampled = sampleTextBlockColorsFromCanvas(canvasRef.current, pageSizePt, graphic);
      const newId = createId("image");
      const item: EditorOverlayItem = {
        id: newId,
        type: "image",
        page: pageNumber,
        x: graphic.x,
        y: graphic.y,
        width: graphic.width,
        height: graphic.height,
        imageDataUrl: dataUrl,
        maskRect: {
          x: graphic.x,
          y: graphic.y,
          width: graphic.width,
          height: graphic.height,
          fillColor: sampled.fillColor || "#ffffff",
        },
        opacity: 1,
        topOrigin: true,
      };
      onSelectGraphic(null);
      onCreateOverlay(item, { select: true, edit: false });
      if (startDrag) {
        setDragState({
          kind: "move",
          itemId: item.id,
          startClientX: startDrag.clientX,
          startClientY: startDrag.clientY,
          origItem: { ...item },
          moved: true,
          skipCommitHistory: true,
        });
      }
    },
    [cropGraphicFromCanvas, createId, onCreateOverlay, onSelectGraphic, pageNumber, pageSizePt],
  );

  // Expose liftDetectedGraphic to parent (for PropertiesBar "Move / Resize" button)
  useEffect(() => {
    if (!liftGraphicRef) return;
    liftGraphicRef.current = (graphic) => liftDetectedGraphic(graphic);
    return () => {
      liftGraphicRef.current = null;
    };
  }, [liftGraphicRef, liftDetectedGraphic]);

  // Dragging an existing PDF image/signature automatically lifts it off the page
  useEffect(() => {
    if (!pendingGraphicDrag) return;

    function handleMove(e: PointerEvent) {
      if (!pendingGraphicDrag) return;
      const dist = Math.hypot(
        e.clientX - pendingGraphicDrag.startClientX,
        e.clientY - pendingGraphicDrag.startClientY,
      );
      if (dist < 3) return;
      const { graphic, startClientX, startClientY } = pendingGraphicDrag;
      setPendingGraphicDrag(null);
      liftDetectedGraphic(graphic, { clientX: startClientX, clientY: startClientY });
    }

    function handleUp() {
      setPendingGraphicDrag(null);
    }

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
  }, [pendingGraphicDrag, liftDetectedGraphic]);

  const clientToPdfPoint = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const el = stageRef.current;
      if (!el) return { x: 0, y: 0 };
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(pageSizePt.width, (clientX - rect.left) / zoom));
      const y = Math.max(0, Math.min(pageSizePt.height, (clientY - rect.top) / zoom));
      return {
        x: Math.round(x * 10) / 10,
        y: Math.round(y * 10) / 10,
      };
    },
    [pageSizePt.width, pageSizePt.height, zoom],
  );

  // Convert a detected PDF text block into an in-place editable `text-edit` overlay
  const startEditingDetectedBlock = useCallback(
    (block: DetectedTextBlock) => {
      const sampled = sampleTextBlockColorsFromCanvas(canvasRef.current, pageSizePt, block);
      const newId = createId("text-edit");
      const item: EditorOverlayItem = {
        id: newId,
        type: "text-edit",
        page: pageNumber,
        x: block.x,
        y: block.y,
        width: Math.max(block.width + 8, 44),
        height: Math.max(block.height, block.fontSize * 1.25),
        text: block.text,
        originalText: block.text,
        fontFamily: block.fontFamily,
        fontSize: block.fontSize,
        bold: block.bold,
        italic: block.italic,
        underline: false,
        strikethrough: false,
        uppercase: false,
        letterSpacing: 0,
        align: "left",
        lineHeight: 1.2,
        color: block.color ?? sampled.color,
        fillColor: block.fillColor ?? sampled.fillColor,
        opacity: 1,
        topOrigin: true,
      };
      newlyCreatedIdRef.current = null;
      onSelectGraphic(null);
      onCreateOverlay(item, { select: true, edit: true });
    },
    [createId, onCreateOverlay, onSelectGraphic, pageNumber, pageSizePt],
  );

  // Global window pointer move/up while dragging or resizing an item
  useEffect(() => {
    if (!dragState) return;

    function handleMove(e: PointerEvent) {
      if (!dragState) return;
      const dxPt = (e.clientX - dragState.startClientX) / zoom;
      const dyPt = (e.clientY - dragState.startClientY) / zoom;
      if (Math.abs(dxPt) < 0.5 && Math.abs(dyPt) < 0.5 && !dragState.moved) return;
      dragState.moved = true;

      const orig = dragState.origItem;

      if (dragState.kind === "move") {
        if (orig.type === "freehand" && orig.points) {
          onUpdateOverlayLive(orig.id, {
            x: Math.round((orig.x + dxPt) * 10) / 10,
            y: Math.round((orig.y + dyPt) * 10) / 10,
            points: orig.points.map((p) => ({
              x: Math.round((p.x + dxPt) * 10) / 10,
              y: Math.round((p.y + dyPt) * 10) / 10,
            })),
          });
          return;
        }
        if (orig.type === "line" || orig.type === "arrow") {
          const origX2 = orig.x2 ?? orig.x + (orig.width ?? 100);
          const origY2 = orig.y2 ?? orig.y;
          onUpdateOverlayLive(orig.id, {
            x: Math.round((orig.x + dxPt) * 10) / 10,
            y: Math.round((orig.y + dyPt) * 10) / 10,
            x2: Math.round((origX2 + dxPt) * 10) / 10,
            y2: Math.round((origY2 + dyPt) * 10) / 10,
          });
          return;
        }
        const box = getItemBox(orig);
        let nextX = Math.max(0, Math.min(pageSizePt.width - box.width, orig.x + dxPt));
        let nextY = Math.max(0, Math.min(pageSizePt.height - box.height, orig.y + dyPt));

        // Alignment snap guides (page center + other overlays on the same page)
        const SNAP_THRESHOLD = 4;
        const xTargets = [pageSizePt.width / 2];
        const yTargets = [pageSizePt.height / 2];
        for (const other of overlays) {
          if (other.id === orig.id) continue;
          const ob = getItemBox(other);
          xTargets.push(ob.x, ob.x + ob.width / 2, ob.x + ob.width);
          yTargets.push(ob.y, ob.y + ob.height / 2, ob.y + ob.height);
        }

        let bestDx = SNAP_THRESHOLD + 1;
        let snapV: number | undefined;
        for (const target of xTargets) {
          for (const anchor of [nextX, nextX + box.width / 2, nextX + box.width]) {
            const diff = target - anchor;
            if (Math.abs(diff) < Math.abs(bestDx)) {
              bestDx = diff;
              snapV = target;
            }
          }
        }
        if (snapV !== undefined && Math.abs(bestDx) <= SNAP_THRESHOLD) {
          nextX = Math.max(0, Math.min(pageSizePt.width - box.width, nextX + bestDx));
        } else {
          snapV = undefined;
        }

        let bestDy = SNAP_THRESHOLD + 1;
        let snapH: number | undefined;
        for (const target of yTargets) {
          for (const anchor of [nextY, nextY + box.height / 2, nextY + box.height]) {
            const diff = target - anchor;
            if (Math.abs(diff) < Math.abs(bestDy)) {
              bestDy = diff;
              snapH = target;
            }
          }
        }
        if (snapH !== undefined && Math.abs(bestDy) <= SNAP_THRESHOLD) {
          nextY = Math.max(0, Math.min(pageSizePt.height - box.height, nextY + bestDy));
        } else {
          snapH = undefined;
        }

        setSnapGuides(snapV !== undefined || snapH !== undefined ? { vertical: snapV, horizontal: snapH } : null);

        onUpdateOverlayLive(orig.id, {
          x: Math.round(nextX * 10) / 10,
          y: Math.round(nextY * 10) / 10,
        });
        return;
      }

      // Resize
      const handle = dragState.handle!;
      if (handle === "start" || handle === "end") {
        if (handle === "start") {
          onUpdateOverlayLive(orig.id, {
            x: Math.max(0, Math.min(pageSizePt.width, Math.round((orig.x + dxPt) * 10) / 10)),
            y: Math.max(0, Math.min(pageSizePt.height, Math.round((orig.y + dyPt) * 10) / 10)),
          });
        } else {
          const origX2 = orig.x2 ?? orig.x + (orig.width ?? 100);
          const origY2 = orig.y2 ?? orig.y;
          onUpdateOverlayLive(orig.id, {
            x2: Math.max(0, Math.min(pageSizePt.width, Math.round((origX2 + dxPt) * 10) / 10)),
            y2: Math.max(0, Math.min(pageSizePt.height, Math.round((origY2 + dyPt) * 10) / 10)),
          });
        }
        return;
      }

      const box = getItemBox(orig);
      let nextX = box.x;
      let nextY = box.y;
      let nextW = box.width;
      let nextH = box.height;

      const minW = 18;
      const minH = orig.type === "underline" || orig.type === "strikethrough" ? 8 : 14;

      if (handle.includes("e")) {
        nextW = Math.max(minW, box.width + dxPt);
      }
      if (handle.includes("s")) {
        nextH = Math.max(minH, box.height + dyPt);
      }
      if (handle.includes("w")) {
        const clampedDx = Math.min(dxPt, box.width - minW);
        nextX = box.x + clampedDx;
        nextW = box.width - clampedDx;
      }
      if (handle.includes("n")) {
        const clampedDy = Math.min(dyPt, box.height - minH);
        nextY = box.y + clampedDy;
        nextH = box.height - clampedDy;
      }

      // Preserve aspect ratio for images/signatures on corner handles unless Shift is held
      const isCorner = handle.length === 2;
      if ((orig.type === "image" || orig.type === "signature") && isCorner && !e.shiftKey && box.height > 0) {
        const ratio = box.width / box.height;
        nextH = Math.max(minH, nextW / ratio);
        if (handle.includes("n")) {
          nextY = box.y + box.height - nextH;
        }
      }

      onUpdateOverlayLive(orig.id, {
        x: Math.round(Math.max(0, nextX) * 10) / 10,
        y: Math.round(Math.max(0, nextY) * 10) / 10,
        width: Math.round(nextW * 10) / 10,
        height: Math.round(nextH * 10) / 10,
      });
    }

    function handleUp() {
      if (!dragState) return;
      setSnapGuides(null);
      if (!dragState.skipCommitHistory) {
        onCommitInteraction(dragState.moved);
      }
      setDragState(null);
    }

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
  }, [dragState, overlays, zoom, pageSizePt.width, pageSizePt.height, onUpdateOverlayLive, onCommitInteraction]);

  // Stage pointer down (empty canvas area)
  function handleStagePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;

    // If currently editing an inline text box and clicking outside, let blur commit it
    if (editingId) {
      onStartEditing(null);
    }

    const pt = clientToPdfPoint(e.clientX, e.clientY);

    if (activeMode === "select" || activeMode === "edit-text") {
      onSelect(null);
      onSelectGraphic(null);
      return;
    }

    onSelectGraphic(null);

    if (activeMode === "freehand") {
      e.currentTarget.setPointerCapture(e.pointerId);
      setFreehandPoints([pt]);
      onSelect(null);
      return;
    }

    if (isDragDrawTool(activeMode)) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrawDraft({
        mode: activeMode,
        startX: pt.x,
        startY: pt.y,
        currentX: pt.x,
        currentY: pt.y,
      });
      onSelect(null);
      return;
    }

    // Click-to-place tools: text, comment, stamp
    if (activeMode === "text") {
      const id = createId("text");
      newlyCreatedIdRef.current = id;
      onCreateOverlay(
        {
          id,
          type: "text",
          page: pageNumber,
          x: pt.x,
          y: Math.max(0, pt.y - styleDefaults.fontSize * 0.5),
          width: 180,
          height: Math.max(24, styleDefaults.fontSize * 1.6),
          text: "",
          fontFamily: styleDefaults.fontFamily,
          customFontCss: styleDefaults.customFontCss,
          fontSize: styleDefaults.fontSize,
          bold: styleDefaults.bold,
          italic: styleDefaults.italic,
          underline: styleDefaults.underline,
          strikethrough: styleDefaults.strikethrough,
          uppercase: styleDefaults.uppercase,
          letterSpacing: styleDefaults.letterSpacing,
          align: styleDefaults.align,
          lineHeight: 1.2,
          color: styleDefaults.color,
          fillColor: styleDefaults.fillColor || undefined,
          opacity: styleDefaults.opacity,
          topOrigin: true,
        },
        { select: true, edit: true },
      );
      return;
    }

    if (activeMode === "comment") {
      const id = createId("comment");
      newlyCreatedIdRef.current = id;
      onCreateOverlay(
        {
          id,
          type: "comment",
          page: pageNumber,
          x: pt.x,
          y: pt.y,
          width: 170,
          height: 44,
          text: "",
          fontFamily: "helvetica",
          fontSize: 11,
          color: "#111827",
          fillColor: "#fef08a",
          opacity: 1,
          topOrigin: true,
        },
        { select: true, edit: true },
      );
      return;
    }

    if (activeMode === "stamp") {
      const label = styleDefaults.stampLabel || "APPROVED";
      const width = Math.max(115, label.length * 10.5 + 24);
      const id = createId("stamp");
      onCreateOverlay(
        {
          id,
          type: "stamp",
          page: pageNumber,
          x: Math.max(0, Math.min(pageSizePt.width - width, pt.x - width / 2)),
          y: Math.max(0, Math.min(pageSizePt.height - 34, pt.y - 17)),
          width,
          height: 34,
          text: label,
          color: styleDefaults.color === "#111827" ? "#dc2626" : styleDefaults.color,
          opacity: 0.9,
          topOrigin: true,
        },
        { select: true, edit: false },
      );
      onSwitchToSelect();
    }
  }

  function handleStagePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (drawDraft) {
      const pt = clientToPdfPoint(e.clientX, e.clientY);
      setDrawDraft((prev) => (prev ? { ...prev, currentX: pt.x, currentY: pt.y } : null));
      return;
    }
    if (freehandPoints) {
      const pt = clientToPdfPoint(e.clientX, e.clientY);
      setFreehandPoints((prev) => {
        if (!prev || prev.length === 0) return [pt];
        const last = prev[prev.length - 1]!;
        if (Math.hypot(pt.x - last.x, pt.y - last.y) < 1.5) return prev;
        return [...prev, pt];
      });
    }
  }

  function handleStagePointerUp() {
    if (drawDraft) {
      const { mode, startX, startY, currentX, currentY } = drawDraft;
      const dx = currentX - startX;
      const dy = currentY - startY;
      const dist = Math.hypot(dx, dy);

      if (mode === "line" || mode === "arrow") {
        const x2 = dist < 6 ? Math.min(pageSizePt.width, startX + 120) : currentX;
        const y2 = dist < 6 ? startY : currentY;
        onCreateOverlay(
          {
            id: createId(mode),
            type: mode,
            page: pageNumber,
            x: startX,
            y: startY,
            x2,
            y2,
            color: styleDefaults.strokeColor,
            strokeColor: styleDefaults.strokeColor,
            strokeWidth: styleDefaults.strokeWidth,
            opacity: styleDefaults.opacity,
            topOrigin: true,
          },
          { select: true },
        );
      } else {
        const x = Math.min(startX, currentX);
        const y = Math.min(startY, currentY);
        const defaultW = 140;
        const defaultH =
          mode === "highlight" ? 18 : mode === "underline" || mode === "strikethrough" ? 14 : mode === "whiteout" ? 28 : 72;
        const width = dist < 6 ? defaultW : Math.max(12, Math.abs(dx));
        const height =
          dist < 6
            ? defaultH
            : mode === "underline" || mode === "strikethrough"
              ? Math.max(12, Math.abs(dy))
              : Math.max(10, Math.abs(dy));

        if (mode === "whiteout") {
          onCreateOverlay(
            {
              id: createId("whiteout"),
              type: "whiteout",
              page: pageNumber,
              x,
              y,
              width,
              height,
              fillColor: styleDefaults.whiteoutColor || "#ffffff",
              color: styleDefaults.whiteoutColor || "#ffffff",
              opacity: 1,
              topOrigin: true,
            },
            { select: true },
          );
        } else if (mode === "highlight") {
          onCreateOverlay(
            {
              id: createId("highlight"),
              type: "highlight",
              page: pageNumber,
              x,
              y,
              width,
              height,
              color: styleDefaults.color === "#111827" ? "#fde047" : styleDefaults.color,
              opacity: 0.35,
              topOrigin: true,
            },
            { select: true },
          );
        } else if (mode === "underline" || mode === "strikethrough") {
          onCreateOverlay(
            {
              id: createId(mode),
              type: mode,
              page: pageNumber,
              x,
              y,
              width,
              height,
              color: styleDefaults.color === "#111827" ? "#dc2626" : styleDefaults.color,
              strokeWidth: styleDefaults.strokeWidth,
              opacity: 1,
              topOrigin: true,
            },
            { select: true },
          );
        } else if (mode === "rect" || mode === "ellipse") {
          onCreateOverlay(
            {
              id: createId(mode),
              type: mode,
              page: pageNumber,
              x,
              y,
              width,
              height,
              color: styleDefaults.strokeColor,
              strokeColor: styleDefaults.strokeColor,
              fillColor: styleDefaults.fillColor || undefined,
              strokeWidth: styleDefaults.strokeWidth,
              opacity: styleDefaults.opacity,
              topOrigin: true,
            },
            { select: true },
          );
        }
      }

      setDrawDraft(null);
      return;
    }

    if (freehandPoints) {
      if (freehandPoints.length >= 2) {
        onCreateOverlay(
          {
            id: createId("freehand"),
            type: "freehand",
            page: pageNumber,
            x: freehandPoints[0]!.x,
            y: freehandPoints[0]!.y,
            points: freehandPoints,
            color: styleDefaults.color,
            strokeWidth: styleDefaults.strokeWidth,
            opacity: styleDefaults.opacity,
            topOrigin: true,
          },
          { select: false },
        );
      }
      setFreehandPoints(null);
    }
  }

  function startMoveItem(e: React.PointerEvent, item: EditorOverlayItem) {
    if (editingId === item.id) return;
    e.stopPropagation();
    onSelectGraphic(null);
    onSelect(item.id);
    onBeginInteraction();
    setDragState({
      kind: "move",
      itemId: item.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origItem: {
        ...item,
        points: item.points ? item.points.map((p) => ({ ...p })) : undefined,
      },
      moved: false,
    });
  }

  function startResizeItem(e: React.PointerEvent, item: EditorOverlayItem, handle: ResizeHandle) {
    e.stopPropagation();
    onBeginInteraction();
    setDragState({
      kind: "resize",
      itemId: item.id,
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origItem: { ...item },
      moved: false,
    });
  }

  const showDetectedText = activeMode === "select" || activeMode === "edit-text";
  const stageWidthPx = Math.round(pageSizePt.width * zoom);
  const stageHeightPx = Math.round(pageSizePt.height * zoom);

  const stageCursor =
    activeMode === "select"
      ? "cursor-default"
      : activeMode === "edit-text"
        ? "cursor-text"
        : activeMode === "text"
          ? "cursor-text"
          : "cursor-crosshair";

  return (
    <div
      ref={stageRef}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      style={{ width: stageWidthPx, height: stageHeightPx }}
      className={cn(
        "relative bg-white shadow-xl ring-1 ring-black/10 select-none shrink-0",
        stageCursor,
      )}
    >
      {/* 1. HiDPI Rendered PDF Page */}
      <canvas ref={canvasRef} className="block pointer-events-none" />

      {/* 1b. WYSIWYG Mask Rectangles (hides original PDF graphics when moved/replaced) */}
      <div className="pointer-events-none absolute inset-0">
        {overlays.map((ov) => {
          if (!ov.maskRect || ov.maskRect.width <= 0 || ov.maskRect.height <= 0) return null;
          return (
            <div
              key={`mask-${ov.id}`}
              style={{
                left: (ov.maskRect.x - 0.75) * zoom,
                top: (ov.maskRect.y - 0.75) * zoom,
                width: (ov.maskRect.width + 1.5) * zoom,
                height: (ov.maskRect.height + 1.5) * zoom,
                backgroundColor: ov.maskRect.fillColor ?? "#ffffff",
              }}
              className="absolute"
            />
          );
        })}
      </div>

      {/* 2. Clickable Existing PDF Text Blocks & Embedded Images / Signatures */}
      {showDetectedText && (
        <div className="absolute inset-0">
          {visibleDetectedBlocks.map((block) => {
            const isCoveredByEdit = overlays.some(
              (ov) =>
                ov.type === "text-edit" &&
                Math.abs(ov.x - block.x) < 4 &&
                Math.abs(ov.y - block.y) < 4,
            );
            if (isCoveredByEdit) return null;

            const isHovered = hoveredBlockId === block.id;
            return (
              <div
                key={block.id}
                onMouseEnter={() => setHoveredBlockId(block.id)}
                onMouseLeave={() => setHoveredBlockId((cur) => (cur === block.id ? null : cur))}
                onPointerDown={(e) => {
                  if (activeMode === "edit-text") {
                    e.stopPropagation();
                    startEditingDetectedBlock(block);
                  }
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  startEditingDetectedBlock(block);
                }}
                title={
                  activeMode === "edit-text"
                    ? "Click to edit text in-place"
                    : "Double-click to edit PDF text"
                }
                style={{
                  left: block.x * zoom,
                  top: block.y * zoom,
                  width: Math.max(12, block.width * zoom),
                  height: Math.max(10, block.height * zoom),
                }}
                className={cn(
                  "absolute rounded-[2px] transition-colors",
                  activeMode === "edit-text" ? "cursor-text" : "cursor-default",
                  isHovered
                    ? "border border-dashed border-blue-500/85 bg-blue-500/8"
                    : activeMode === "edit-text"
                      ? "border border-dashed border-blue-400/35 hover:border-blue-500/85"
                      : "border border-transparent",
                )}
              />
            );
          })}

          {/* Existing Embedded Images & Vector Signatures */}
          {visibleDetectedGraphics.map((graphic) => {
            const isCovered = overlays.some((ov) => {
              if (ov.maskRect) {
                if (
                  Math.abs(ov.maskRect.x - graphic.x) < 4 &&
                  Math.abs(ov.maskRect.y - graphic.y) < 4 &&
                  Math.abs(ov.maskRect.width - graphic.width) < 6 &&
                  Math.abs(ov.maskRect.height - graphic.height) < 6
                ) {
                  return true;
                }
              }
              if (
                ov.type === "whiteout" &&
                Math.abs(ov.x - graphic.x) < 4 &&
                Math.abs(ov.y - graphic.y) < 4 &&
                Math.abs((ov.width ?? 0) - graphic.width) < 6 &&
                Math.abs((ov.height ?? 0) - graphic.height) < 6
              ) {
                return true;
              }
              return false;
            });
            if (isCovered) return null;

            const isSelected = selectedGraphic?.id === graphic.id;
            const isHovered = hoveredGraphicId === graphic.id;
            const showToolbarBelow = graphic.y * zoom < 46;

            return (
              <div
                key={graphic.id}
                onMouseEnter={() => setHoveredGraphicId(graphic.id)}
                onMouseLeave={() => setHoveredGraphicId((cur) => (cur === graphic.id ? null : cur))}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  onSelect(null);
                  onStartEditing(null);
                  onSelectGraphic(graphic);
                  setPendingGraphicDrag({
                    graphic,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                  });
                }}
                title="Click to edit, replace, or delete — or drag to move"
                style={{
                  left: graphic.x * zoom,
                  top: graphic.y * zoom,
                  width: Math.max(14, graphic.width * zoom),
                  height: Math.max(12, graphic.height * zoom),
                }}
                className={cn(
                  "absolute rounded-[3px] transition-colors cursor-pointer",
                  isSelected
                    ? "z-20 ring-2 ring-emerald-600 bg-emerald-500/8 cursor-move"
                    : isHovered
                      ? "z-10 border border-dashed border-emerald-600/90 bg-emerald-500/8"
                      : activeMode === "edit-text"
                        ? "border border-dashed border-emerald-500/40 hover:border-emerald-600/90"
                        : "border border-dashed border-transparent hover:border-emerald-600/85",
                )}
              >
                {/* Small hover tag */}
                {isHovered && !isSelected && (
                  <span className="pointer-events-none absolute -top-5 left-0 whitespace-nowrap rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-medium text-white shadow-xs">
                    Image / Signature
                  </span>
                )}

                {/* Inline Quick-Action Pill when selected */}
                {isSelected && (
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    className={cn(
                      "absolute left-1/2 z-30 -translate-x-1/2 flex items-center gap-0.5 whitespace-nowrap rounded-lg border border-border bg-card/98 px-1.5 py-1 text-[11px] font-medium text-foreground shadow-lg backdrop-blur-xs",
                      showToolbarBelow ? "top-full mt-2" : "bottom-full mb-2",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onReplaceGraphicWithSignature(graphic)}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-foreground transition hover:bg-secondary cursor-pointer"
                      title="Replace with a drawn, typed, or uploaded signature"
                    >
                      <PenTool className="h-3 w-3 text-emerald-600" />
                      Replace Signature
                    </button>
                    <button
                      type="button"
                      onClick={() => onReplaceGraphicWithImage(graphic)}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-foreground transition hover:bg-secondary cursor-pointer"
                      title="Replace with an image file"
                    >
                      <ImagePlus className="h-3 w-3 text-blue-600" />
                      Replace Image
                    </button>
                    <button
                      type="button"
                      onClick={() => liftDetectedGraphic(graphic)}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-foreground transition hover:bg-secondary cursor-pointer"
                      title="Lift image off page to move or resize"
                    >
                      <Move className="h-3 w-3 text-indigo-600" />
                      Move / Resize
                    </button>
                    <div className="mx-0.5 h-3.5 w-px bg-border" />
                    <button
                      type="button"
                      onClick={() => onDeleteGraphic(graphic)}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-destructive transition hover:bg-destructive/10 cursor-pointer"
                      title="Delete / whiteout this image (Del)"
                    >
                      <Trash2 className="h-3 w-3" />
                      Delete
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 3. Vector SVG Layer (Shapes, Highlights, Lines, Arrows, Freehand + Live Draw Preview) */}
      <svg
        className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
        viewBox={`0 0 ${pageSizePt.width} ${pageSizePt.height}`}
      >
        {overlays.map((ov) => {
          const stroke = ov.strokeColor ?? ov.color ?? "#1d4ed8";
          const sw = ov.strokeWidth ?? 2;
          const op = ov.opacity ?? 1;

          if (ov.type === "highlight") {
            return (
              <rect
                key={ov.id}
                x={ov.x}
                y={ov.y}
                width={ov.width ?? 140}
                height={ov.height ?? 18}
                fill={ov.color ?? "#fde047"}
                opacity={ov.opacity ?? 0.35}
                rx={2}
              />
            );
          }

          if (ov.type === "underline" || ov.type === "strikethrough") {
            const h = ov.height ?? 14;
            const yLine = ov.type === "strikethrough" ? ov.y + h / 2 : ov.y + h - 2;
            return (
              <line
                key={ov.id}
                x1={ov.x}
                y1={yLine}
                x2={ov.x + (ov.width ?? 140)}
                y2={yLine}
                stroke={ov.color ?? "#dc2626"}
                strokeWidth={sw}
                opacity={op}
              />
            );
          }

          if (ov.type === "rect") {
            return (
              <rect
                key={ov.id}
                x={ov.x}
                y={ov.y}
                width={ov.width ?? 120}
                height={ov.height ?? 60}
                fill={ov.fillColor || "none"}
                stroke={stroke}
                strokeWidth={sw}
                opacity={op}
              />
            );
          }

          if (ov.type === "ellipse") {
            const w = ov.width ?? 120;
            const h = ov.height ?? 60;
            return (
              <ellipse
                key={ov.id}
                cx={ov.x + w / 2}
                cy={ov.y + h / 2}
                rx={w / 2}
                ry={h / 2}
                fill={ov.fillColor || "none"}
                stroke={stroke}
                strokeWidth={sw}
                opacity={op}
              />
            );
          }

          if (ov.type === "line" || ov.type === "arrow") {
            const x2 = ov.x2 ?? ov.x + (ov.width ?? 100);
            const y2 = ov.y2 ?? ov.y;
            return (
              <g key={ov.id} opacity={op}>
                <line
                  x1={ov.x}
                  y1={ov.y}
                  x2={x2}
                  y2={y2}
                  stroke={stroke}
                  strokeWidth={sw}
                  strokeLinecap="round"
                />
                {ov.type === "arrow" && (
                  <polygon
                    points={buildArrowHeadPoints(ov.x, ov.y, x2, y2, sw)}
                    fill={stroke}
                  />
                )}
              </g>
            );
          }

          if (ov.type === "freehand" && ov.points && ov.points.length >= 2) {
            const d = ov.points
              .map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`)
              .join(" ");
            return (
              <path
                key={ov.id}
                d={d}
                fill="none"
                stroke={ov.color ?? "#111827"}
                strokeWidth={sw}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={op}
              />
            );
          }

          return null;
        })}

        {/* Live Drag-to-Draw Preview */}
        {drawDraft && (() => {
          const { mode, startX, startY, currentX, currentY } = drawDraft;
          const x = Math.min(startX, currentX);
          const y = Math.min(startY, currentY);
          const w = Math.abs(currentX - startX);
          const h = Math.abs(currentY - startY);

          if (mode === "line" || mode === "arrow") {
            return (
              <g opacity={0.85}>
                <line
                  x1={startX}
                  y1={startY}
                  x2={currentX}
                  y2={currentY}
                  stroke={styleDefaults.strokeColor}
                  strokeWidth={styleDefaults.strokeWidth}
                  strokeDasharray="4 2"
                />
                {mode === "arrow" && Math.hypot(currentX - startX, currentY - startY) > 6 && (
                  <polygon
                    points={buildArrowHeadPoints(startX, startY, currentX, currentY, styleDefaults.strokeWidth)}
                    fill={styleDefaults.strokeColor}
                  />
                )}
              </g>
            );
          }
          if (mode === "ellipse") {
            return (
              <ellipse
                cx={x + w / 2}
                cy={y + h / 2}
                rx={w / 2}
                ry={h / 2}
                fill={styleDefaults.fillColor || "none"}
                stroke={styleDefaults.strokeColor}
                strokeWidth={styleDefaults.strokeWidth}
                strokeDasharray="4 2"
              />
            );
          }
          if (mode === "whiteout") {
            return (
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                fill={styleDefaults.whiteoutColor || "#ffffff"}
                stroke="#2563eb"
                strokeWidth={1}
                strokeDasharray="3 2"
              />
            );
          }
          if (mode === "highlight") {
            return (
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                fill={styleDefaults.color === "#111827" ? "#fde047" : styleDefaults.color}
                opacity={0.4}
              />
            );
          }
          if (mode === "underline" || mode === "strikethrough") {
            const yLine = mode === "strikethrough" ? y + h / 2 : y + h;
            return (
              <line
                x1={x}
                y1={yLine}
                x2={x + w}
                y2={yLine}
                stroke={styleDefaults.color === "#111827" ? "#dc2626" : styleDefaults.color}
                strokeWidth={styleDefaults.strokeWidth}
              />
            );
          }
          return (
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              fill={styleDefaults.fillColor || "none"}
              stroke={styleDefaults.strokeColor}
              strokeWidth={styleDefaults.strokeWidth}
              strokeDasharray="4 2"
            />
          );
        })()}

        {/* Live Freehand Stroke Preview */}
        {freehandPoints && freehandPoints.length >= 2 && (
          <path
            d={freehandPoints
              .map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`)
              .join(" ")}
            fill="none"
            stroke={styleDefaults.color}
            strokeWidth={styleDefaults.strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={styleDefaults.opacity}
          />
        )}
      </svg>

      {/* 3b. Alignment Snap Guides */}
      {snapGuides && (
        <div className="pointer-events-none absolute inset-0 z-20">
          {snapGuides.vertical !== undefined && (
            <div
              style={{ left: snapGuides.vertical * zoom }}
              className="absolute top-0 bottom-0 w-px border-l border-dashed border-sky-500/85"
            />
          )}
          {snapGuides.horizontal !== undefined && (
            <div
              style={{ top: snapGuides.horizontal * zoom }}
              className="absolute left-0 right-0 h-px border-t border-dashed border-sky-500/85"
            />
          )}
        </div>
      )}

      {/* 4. Interactive Object Boxes, Inline Text Editors & Resize Handles */}
      <div className="pointer-events-none absolute inset-0">
        {overlays.map((ov) => {
          const isSelected = selectedId === ov.id;
          const isEditing = editingId === ov.id;
          const box = getItemBox(ov);
          const isLineLike = ov.type === "line" || ov.type === "arrow";
          const isFreehand = ov.type === "freehand";

          // Allow clicking items directly in select mode, or clicking already-selected item
          const interactive =
            activeMode === "select" ||
            activeMode === "edit-text" ||
            isSelected ||
            isEditing;

          return (
            <React.Fragment key={ov.id}>
              <div
                onPointerDown={(e) => {
                  if (!interactive) return;
                  startMoveItem(e, ov);
                }}
                onDoubleClick={(e) => {
                  if (ov.type === "signature") {
                    e.stopPropagation();
                    onSelect(ov.id);
                    onRequestReplaceOverlaySignature(ov.id);
                    return;
                  }
                  if (!isTextLikeType(ov.type)) return;
                  e.stopPropagation();
                  onSelect(ov.id);
                  onStartEditing(ov.id);
                }}
                style={{
                  left: box.x * zoom,
                  top: box.y * zoom,
                  width: Math.max(12, box.width * zoom),
                  height: Math.max(12, box.height * zoom),
                  opacity: ov.type === "whiteout" || ov.type === "image" || ov.type === "signature" || ov.type === "stamp"
                    ? (ov.opacity ?? 1)
                    : undefined,
                }}
                className={cn(
                  "absolute box-border",
                  interactive ? "pointer-events-auto" : "pointer-events-none",
                  isEditing ? "cursor-text" : "cursor-move",
                  isSelected && !isLineLike && "ring-1.5 ring-blue-600",
                  !isSelected &&
                    (ov.type === "text-edit" || ov.type === "text") &&
                    "hover:ring-1 hover:ring-blue-400/70",
                )}
              >
                {/* Whiteout */}
                {ov.type === "whiteout" && (
                  <div
                    className="h-full w-full"
                    style={{
                      backgroundColor: ov.fillColor ?? ov.color ?? "#ffffff",
                      border: ov.strokeColor ? `${(ov.strokeWidth ?? 1) * zoom}px solid ${ov.strokeColor}` : undefined,
                    }}
                  />
                )}

                {/* Image / Signature */}
                {(ov.type === "image" || ov.type === "signature") && ov.imageDataUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={ov.imageDataUrl}
                    alt={ov.type === "signature" ? "Signature" : "Inserted image"}
                    draggable={false}
                    className="h-full w-full object-fill pointer-events-none"
                  />
                )}

                {/* Stamp */}
                {ov.type === "stamp" && (
                  <div
                    className="flex h-full w-full items-center justify-center rounded-[2px] px-2 font-bold tracking-wider uppercase"
                    style={{
                      border: `${Math.max(1.5, 2 * zoom)}px solid ${ov.color ?? "#dc2626"}`,
                      color: ov.color ?? "#dc2626",
                      fontSize: Math.max(9, Math.min(24, (box.height * 0.45) * zoom)),
                    }}
                  >
                    {ov.text || "APPROVED"}
                  </div>
                )}

                {/* Text / Text-Edit / Comment */}
                {isTextLikeType(ov.type) && (
                  <div
                    className={cn(
                      "h-full w-full overflow-hidden",
                      ov.type === "comment" && "rounded border border-amber-500 shadow-xs",
                    )}
                    style={{
                      backgroundColor:
                        ov.type === "comment"
                          ? ov.fillColor ?? "#fef08a"
                          : ov.type === "text-edit"
                            ? ov.fillColor ?? "#ffffff"
                            : ov.fillColor || "transparent",
                    }}
                  >
                    {isEditing ? (
                      <textarea
                        autoFocus
                        value={ov.text ?? ""}
                        placeholder={ov.type === "comment" ? "Add note..." : "Type text..."}
                        onPointerDown={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          onUpdateOverlay(ov.id, { text: e.target.value }, { recordHistory: false });
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
                            e.preventDefault();
                            (e.currentTarget as HTMLTextAreaElement).blur();
                          }
                        }}
                        onBlur={(e) => {
                          const trimmed = e.currentTarget.value.trim();
                          const wasNewlyCreated = newlyCreatedIdRef.current === ov.id;
                          newlyCreatedIdRef.current = null;
                          if (!trimmed && wasNewlyCreated && (ov.type === "text" || ov.type === "comment")) {
                            onDeleteOverlay(ov.id, { recordHistory: false });
                          }
                          onStartEditing(null);
                        }}
                        style={{
                          fontFamily: fontFamilyToCss(ov.fontFamily, ov.customFontCss),
                          fontSize: (ov.fontSize ?? 12) * zoom,
                          fontWeight: ov.bold ? 700 : 400,
                          fontStyle: ov.italic ? "italic" : "normal",
                          textDecoration:
                            [ov.underline ? "underline" : "", ov.strikethrough ? "line-through" : ""]
                              .filter(Boolean)
                              .join(" ") || "none",
                          textTransform: ov.uppercase ? "uppercase" : "none",
                          letterSpacing:
                            typeof ov.letterSpacing === "number" && ov.letterSpacing !== 0
                              ? `${ov.letterSpacing * zoom}px`
                              : undefined,
                          textAlign: ov.align ?? "left",
                          lineHeight: ov.lineHeight ?? 1.2,
                          color: ov.color ?? "#111827",
                          opacity: ov.opacity ?? 1,
                          padding: ov.type === "comment" ? `${4 * zoom}px ${6 * zoom}px` : `${1 * zoom}px ${2 * zoom}px`,
                        }}
                        className="h-full w-full resize-none bg-transparent outline-none"
                      />
                    ) : (
                      <div
                        style={{
                          fontFamily: fontFamilyToCss(ov.fontFamily, ov.customFontCss),
                          fontSize: (ov.fontSize ?? 12) * zoom,
                          fontWeight: ov.bold ? 700 : 400,
                          fontStyle: ov.italic ? "italic" : "normal",
                          textDecoration:
                            [ov.underline ? "underline" : "", ov.strikethrough ? "line-through" : ""]
                              .filter(Boolean)
                              .join(" ") || "none",
                          textTransform: ov.uppercase ? "uppercase" : "none",
                          letterSpacing:
                            typeof ov.letterSpacing === "number" && ov.letterSpacing !== 0
                              ? `${ov.letterSpacing * zoom}px`
                              : undefined,
                          textAlign: ov.align ?? "left",
                          lineHeight: ov.lineHeight ?? 1.2,
                          color: ov.color ?? "#111827",
                          opacity: ov.opacity ?? 1,
                          padding: ov.type === "comment" ? `${4 * zoom}px ${6 * zoom}px` : `${1 * zoom}px ${2 * zoom}px`,
                        }}
                        className="h-full w-full whitespace-pre-wrap break-words"
                      >
                        {ov.text || (
                          <span className="italic opacity-40">
                            {ov.type === "comment" ? "Empty note" : "Double-click to type"}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* 8 Resize Handles for Box Items */}
                {isSelected && !isEditing && !isLineLike && !isFreehand && (
                  <>
                    {(
                      [
                        { h: "nw", cls: "-top-1.5 -left-1.5 cursor-nwse-resize" },
                        { h: "n", cls: "-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize" },
                        { h: "ne", cls: "-top-1.5 -right-1.5 cursor-nesw-resize" },
                        { h: "e", cls: "top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize" },
                        { h: "se", cls: "-bottom-1.5 -right-1.5 cursor-nwse-resize" },
                        { h: "s", cls: "-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize" },
                        { h: "sw", cls: "-bottom-1.5 -left-1.5 cursor-nesw-resize" },
                        { h: "w", cls: "top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize" },
                      ] as const
                    ).map(({ h, cls }) => (
                      <div
                        key={h}
                        onPointerDown={(e) => startResizeItem(e, ov, h)}
                        className={cn(
                          "pointer-events-auto absolute h-2.5 w-2.5 rounded-[2px] border border-blue-600 bg-white shadow-xs",
                          cls,
                        )}
                      />
                    ))}
                  </>
                )}
              </div>

              {/* Endpoint Handles for Line / Arrow */}
              {isSelected && isLineLike && (
                <>
                  <div
                    onPointerDown={(e) => startResizeItem(e, ov, "start")}
                    style={{
                      left: ov.x * zoom - 5,
                      top: ov.y * zoom - 5,
                    }}
                    className="pointer-events-auto absolute h-2.5 w-2.5 rounded-full border-2 border-blue-600 bg-white cursor-grab shadow-xs"
                  />
                  <div
                    onPointerDown={(e) => startResizeItem(e, ov, "end")}
                    style={{
                      left: (ov.x2 ?? ov.x + 100) * zoom - 5,
                      top: (ov.y2 ?? ov.y) * zoom - 5,
                    }}
                    className="pointer-events-auto absolute h-2.5 w-2.5 rounded-full border-2 border-blue-600 bg-white cursor-grab shadow-xs"
                  />
                </>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}
