"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FileDropzone, type StagedLocalFile } from "@/components/tools/file-dropzone";
import { JobProgressPanel } from "@/components/tools/job-progress-panel";
import { cn } from "@/lib/utils";
import { EditorToolbar } from "./pdf-editor/editor-toolbar";
import { PdfPageCanvas } from "./pdf-editor/pdf-page-canvas";
import { PropertiesBar } from "./pdf-editor/properties-bar";
import { SignatureModal } from "./pdf-editor/signature-modal";
import type { PdfJsPageLike } from "./pdf-editor/text-extraction";
import type { DetectedGraphicBlock } from "./pdf-editor/types";
import { createOverlayId, usePdfEditorState } from "./pdf-editor/use-pdf-editor-state";

type SignatureModalTarget =
  | { kind: "new" }
  | { kind: "replace-graphic"; graphic: DetectedGraphicBlock }
  | { kind: "replace-overlay"; overlayId: string };

type ImagePickerTarget =
  | { kind: "new" }
  | { kind: "replace-graphic"; graphic: DetectedGraphicBlock }
  | { kind: "replace-overlay"; overlayId: string };

interface PdfJsDocumentLike {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfJsPageLike>;
  destroy?: () => Promise<void>;
}

export function PdfEditorStudio({ maxFileSizeBytes }: { maxFileSizeBytes: number }) {
  const [staged, setStaged] = useState<StagedLocalFile[]>([]);
  const [pageCount, setPageCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [activePageObj, setActivePageObj] = useState<PdfJsPageLike | null>(null);
  const [loadingPdf, setLoadingPdf] = useState(false);

  const [zoom, setZoom] = useState(1.15);
  const [pageSizePt, setPageSizePt] = useState<{ width: number; height: number }>({
    width: 595,
    height: 842,
  });
  const [showSidebar, setShowSidebar] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [signatureTarget, setSignatureTarget] = useState<SignatureModalTarget | null>(null);
  const [selectedGraphic, setSelectedGraphic] = useState<DetectedGraphicBlock | null>(null);

  const [thumbnails, setThumbnails] = useState<string[]>([]);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewportScrollRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const imagePickerTargetRef = useRef<ImagePickerTarget>({ kind: "new" });
  const liftGraphicRef = useRef<((graphic: DetectedGraphicBlock) => void) | null>(null);
  const pdfDocRef = useRef<PdfJsDocumentLike | null>(null);

  const editor = usePdfEditorState();
  const selectedFile = staged[0]?.file ?? null;

  const resetDocument = useCallback(() => {
    pdfDocRef.current = null;
    setActiveJobId(null);
    setStaged([]);
    setActivePageObj(null);
    setPageCount(0);
    setCurrentPage(1);
    setThumbnails([]);
    setLoadingPdf(false);
    setSelectedGraphic(null);
    editor.resetAll();
  }, [editor]);

  // Load PDF document via pdfjs-dist in browser
  useEffect(() => {
    if (!selectedFile) {
      pdfDocRef.current = null;
      return;
    }

    let cancelled = false;

    async function loadPdf() {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const buf = await selectedFile!.arrayBuffer();
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buf) });
        const doc = (await loadingTask.promise) as unknown as PdfJsDocumentLike;
        if (cancelled) {
          doc.destroy?.().catch(() => undefined);
          return;
        }

        pdfDocRef.current = doc;
        setPageCount(doc.numPages);
        setCurrentPage(1);

        const firstPage = await doc.getPage(1);
        if (cancelled) return;
        setActivePageObj(firstPage);

        const vp1 = firstPage.getViewport({ scale: 1 });
        setPageSizePt({ width: vp1.width, height: vp1.height });

        // Fit width nicely on initial load
        if (viewportScrollRef.current) {
          const avail = viewportScrollRef.current.clientWidth - 64;
          if (avail > 200 && vp1.width > 0) {
            const fit = Math.max(0.65, Math.min(1.5, +(avail / vp1.width).toFixed(2)));
            setZoom(fit);
          }
        }
        setLoadingPdf(false);

        // Render compact page thumbnails asynchronously (up to 40 pages)
        const maxThumbs = Math.min(doc.numPages, 40);
        const thumbs: string[] = [];
        for (let p = 1; p <= maxThumbs; p++) {
          if (cancelled) return;
          const pg = p === 1 ? firstPage : await doc.getPage(p);
          const vp = pg.getViewport({ scale: 0.22 });
          const off = document.createElement("canvas");
          off.width = Math.max(1, Math.round(vp.width));
          off.height = Math.max(1, Math.round(vp.height));
          const ctx = off.getContext("2d");
          if (ctx) {
            await pg.render({ canvasContext: ctx, viewport: vp, canvas: off }).promise;
            thumbs.push(off.toDataURL("image/png"));
            if (!cancelled && (p === 1 || p % 4 === 0 || p === maxThumbs)) {
              setThumbnails([...thumbs]);
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          setLoadingPdf(false);
          toast.error(err instanceof Error ? err.message : "Failed to load PDF preview.");
        }
      }
    }

    loadPdf();
    return () => {
      cancelled = true;
    };
  }, [selectedFile]);

  // Fetch active page object whenever currentPage changes
  useEffect(() => {
    const doc = pdfDocRef.current;
    if (!doc || pageCount === 0) return;
    let cancelled = false;

    doc
      .getPage(currentPage)
      .then((pg) => {
        if (!cancelled) {
          setActivePageObj(pg);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [currentPage, pageCount]);

  // Sync fullscreen state on browser Escape exit
  useEffect(() => {
    function onFsChange() {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const handleDeleteGraphic = useCallback(
    (graphic: DetectedGraphicBlock) => {
      editor.addOverlay(
        {
          id: createOverlayId("whiteout"),
          type: "whiteout",
          page: graphic.page,
          x: graphic.x,
          y: graphic.y,
          width: graphic.width,
          height: graphic.height,
          fillColor: "#ffffff",
          color: "#ffffff",
          opacity: 1,
          topOrigin: true,
        },
        { select: false },
      );
      setSelectedGraphic(null);
      toast.success("Removed existing image/signature (Ctrl+Z to undo).");
    },
    [editor],
  );

  // Global keyboard shortcuts
  useEffect(() => {
    if (!selectedFile || activeJobId) return;

    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (e.key === "Escape") {
        if (signatureTarget) {
          setSignatureTarget(null);
          return;
        }
        editor.setEditingId(null);
        editor.setSelectedId(null);
        setSelectedGraphic(null);
        editor.setActiveMode("select");
        return;
      }

      if (isTyping) return;

      const mod = e.ctrlKey || e.metaKey;

      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          editor.redo();
        } else {
          editor.undo();
        }
        return;
      }

      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        editor.redo();
        return;
      }

      if (mod && e.key.toLowerCase() === "d" && editor.selectedId) {
        e.preventDefault();
        editor.duplicateOverlay(editor.selectedId);
        return;
      }

      if (mod && e.key.toLowerCase() === "c" && editor.selectedId && !editor.editingId) {
        e.preventDefault();
        editor.copySelected();
        return;
      }

      if (mod && e.key.toLowerCase() === "v" && !editor.editingId) {
        if (editor.pasteClipboard(currentPage)) {
          e.preventDefault();
        }
        return;
      }

      if (
        !mod &&
        editor.selectedId &&
        !editor.editingId &&
        (e.key === "ArrowUp" ||
          e.key === "ArrowDown" ||
          e.key === "ArrowLeft" ||
          e.key === "ArrowRight")
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        editor.nudgeOverlay(editor.selectedId, dx, dy);
        return;
      }

      if (e.key === "Delete" || e.key === "Backspace") {
        if (editor.selectedId) {
          e.preventDefault();
          editor.deleteOverlay(editor.selectedId);
        } else if (selectedGraphic) {
          e.preventDefault();
          handleDeleteGraphic(selectedGraphic);
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedFile, activeJobId, signatureTarget, selectedGraphic, handleDeleteGraphic, editor, currentPage]);

  const handleFitWidth = useCallback(() => {
    const el = viewportScrollRef.current;
    if (!el || pageSizePt.width <= 0) return;
    const availableWidth = el.clientWidth - 64;
    if (availableWidth <= 100) return;
    const fit = Math.max(0.5, Math.min(2.5, +(availableWidth / pageSizePt.width).toFixed(2)));
    setZoom(fit);
  }, [pageSizePt.width]);

  const handleImageChosen = useCallback(
    (files: FileList | null) => {
      const imgFile = files?.[0];
      const target = imagePickerTargetRef.current;
      imagePickerTargetRef.current = { kind: "new" };
      if (!imgFile) return;

      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== "string") return;
        const rawDataUrl = reader.result;
        const img = new window.Image();
        img.onload = () => {
          const naturalW = img.naturalWidth || 200;
          const naturalH = img.naturalHeight || 140;

          // Ensure PNG/JPEG encoding for pdf-lib compatibility (converts WebP -> PNG)
          let dataUrl = rawDataUrl;
          if (!/^data:image\/(png|jpeg);base64,/i.test(rawDataUrl)) {
            const off = document.createElement("canvas");
            off.width = naturalW;
            off.height = naturalH;
            const ctx = off.getContext("2d");
            if (ctx) {
              ctx.drawImage(img, 0, 0, naturalW, naturalH);
              dataUrl = off.toDataURL("image/png");
            }
          }

          if (target.kind === "replace-graphic") {
            const g = target.graphic;
            editor.addOverlay(
              {
                id: createOverlayId("image"),
                type: "image",
                page: g.page,
                x: g.x,
                y: g.y,
                width: g.width,
                height: g.height,
                imageDataUrl: dataUrl,
                maskRect: {
                  x: g.x,
                  y: g.y,
                  width: g.width,
                  height: g.height,
                  fillColor: "#ffffff",
                },
                opacity: 1,
                topOrigin: true,
              },
              { select: true },
            );
            setSelectedGraphic(null);
            editor.setActiveMode("select");
            toast.success("Image replaced — drag or use handles to resize.");
            return;
          }

          if (target.kind === "replace-overlay") {
            editor.updateOverlay(target.overlayId, { imageDataUrl: dataUrl });
            toast.success("Image updated.");
            return;
          }

          const ratio = naturalW / naturalH;
          const targetW = Math.min(220, Math.max(80, pageSizePt.width * 0.35));
          const targetH = targetW / ratio;
          editor.addOverlay(
            {
              id: createOverlayId("image"),
              type: "image",
              page: currentPage,
              x: Math.round((pageSizePt.width - targetW) / 2),
              y: Math.round(Math.min(120, Math.max(40, (pageSizePt.height - targetH) / 3))),
              width: Math.round(targetW),
              height: Math.round(targetH),
              imageDataUrl: dataUrl,
              opacity: 1,
              topOrigin: true,
            },
            { select: true },
          );
          editor.setActiveMode("select");
          toast.success("Image placed — drag to move or use corner handles to resize.");
        };
        img.src = rawDataUrl;
      };
      reader.readAsDataURL(imgFile);
      if (imageInputRef.current) {
        imageInputRef.current.value = "";
      }
    },
    [currentPage, editor, pageSizePt.height, pageSizePt.width],
  );

  const handleSignatureConfirmed = useCallback(
    (dataUrl: string, aspectRatio: number) => {
      const target = signatureTarget ?? { kind: "new" as const };
      setSignatureTarget(null);

      if (target.kind === "replace-graphic") {
        const g = target.graphic;
        const boxRatio = g.width / Math.max(1, g.height);
        let fitW = g.width;
        let fitH = g.height;
        if (aspectRatio > boxRatio) {
          fitH = Math.max(16, g.width / aspectRatio);
        } else {
          fitW = Math.max(24, g.height * aspectRatio);
        }
        const fitX = Math.round((g.x + (g.width - fitW) / 2) * 10) / 10;
        const fitY = Math.round((g.y + (g.height - fitH) / 2) * 10) / 10;

        editor.addOverlay(
          {
            id: createOverlayId("signature"),
            type: "signature",
            page: g.page,
            x: fitX,
            y: fitY,
            width: Math.round(fitW * 10) / 10,
            height: Math.round(fitH * 10) / 10,
            imageDataUrl: dataUrl,
            maskRect: {
              x: g.x,
              y: g.y,
              width: g.width,
              height: g.height,
              fillColor: "#ffffff",
            },
            opacity: 1,
            topOrigin: true,
          },
          { select: true },
        );
        setSelectedGraphic(null);
        editor.setActiveMode("select");
        toast.success("Signature replaced — drag to position or resize as needed.");
        return;
      }

      if (target.kind === "replace-overlay") {
        editor.updateOverlay(target.overlayId, {
          type: "signature",
          imageDataUrl: dataUrl,
        });
        toast.success("Signature updated.");
        return;
      }

      const targetW = Math.min(190, pageSizePt.width * 0.32);
      const targetH = Math.max(36, targetW / aspectRatio);
      editor.addOverlay(
        {
          id: createOverlayId("signature"),
          type: "signature",
          page: currentPage,
          x: Math.round((pageSizePt.width - targetW) / 2),
          y: Math.round(Math.max(60, pageSizePt.height * 0.65)),
          width: Math.round(targetW),
          height: Math.round(targetH),
          imageDataUrl: dataUrl,
          opacity: 1,
          topOrigin: true,
        },
        { select: true },
      );
      editor.setActiveMode("select");
      toast.success("Signature placed — drag to position or resize as needed.");
    },
    [currentPage, editor, pageSizePt.height, pageSizePt.width, signatureTarget],
  );

  function toggleFullscreen() {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current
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

  async function handleExportPdf() {
    if (!selectedFile) return;
    // Finish any in-progress inline editing first
    editor.setEditingId(null);

    // Filter out any completely empty text boxes before export
    const exportOverlays = editor.overlays.filter((ov) => {
      if (ov.type === "text" && (!ov.text || !ov.text.trim())) return false;
      return true;
    });

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append("files", selectedFile);
      const upRes = await fetch("/api/files", { method: "POST", body: fd });
      const upJson = await upRes.json();
      if (!upRes.ok || !upJson.ok) {
        throw new Error(upJson?.error?.message ?? "Failed to upload PDF.");
      }

      const fileId = upJson.data.files[0].id as string;
      const jobRes = await fetch("/api/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toolSlug: "edit-pdf",
          inputFileIds: [fileId],
          options: { overlays: exportOverlays },
        }),
      });
      const jobJson = await jobRes.json();
      if (!jobRes.ok || !jobJson.ok) {
        throw new Error(jobJson?.error?.message ?? "Failed to queue PDF export.");
      }

      setActiveJobId(jobJson.data.jobId);
      toast.success("Exporting edited PDF...");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setSubmitting(false);
    }
  }

  const pageEditCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const ov of editor.overlays) {
      counts.set(ov.page, (counts.get(ov.page) ?? 0) + 1);
    }
    return counts;
  }, [editor.overlays]);

  const pageOverlays = useMemo(
    () => editor.overlays.filter((o) => o.page === currentPage),
    [editor.overlays, currentPage],
  );

  // Export Progress / Download View
  if (activeJobId) {
    return (
      <div className="flex flex-1 flex-col gap-3 bg-background p-4 sm:p-6">
        <div className="flex items-center justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-lg"
            onClick={() => setActiveJobId(null)}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Editor
          </Button>
        </div>
        <JobProgressPanel
          jobId={activeJobId}
          onReset={resetDocument}
        />
      </div>
    );
  }

  // Empty State: File Dropzone
  if (!selectedFile) {
    return (
      <div className="flex flex-1 min-h-0 flex-col bg-slate-100/70 dark:bg-slate-950/50 p-4 sm:p-6">
        <FileDropzone
          files={staged}
          onChange={(files) => {
            editor.resetAll();
            setSelectedGraphic(null);
            setActivePageObj(null);
            setPageCount(0);
            setCurrentPage(1);
            setThumbnails([]);
            setLoadingPdf(files.length > 0);
            setStaged(files);
          }}
          allowedFormats={["pdf"]}
          maxFileSizeBytes={maxFileSizeBytes}
          maxFilesCount={1}
          fullHeight
        />
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        "flex flex-1 min-h-0 flex-col overflow-hidden bg-background",
        isFullscreen ? "h-screen" : "h-[calc(100vh-6.75rem)] min-h-[600px]",
      )}
    >
      {/* Hidden image picker */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => handleImageChosen(e.target.files)}
      />

      {/* Top Acrobat-Style Toolbar */}
      <EditorToolbar
        activeMode={editor.activeMode}
        onSelectMode={(mode) => {
          editor.setActiveMode(mode);
          editor.setEditingId(null);
          if (mode !== "select" && mode !== "edit-text") {
            setSelectedGraphic(null);
          }
          if (mode !== "select") {
            editor.setSelectedId(null);
          }
        }}
        onPickImage={() => {
          imagePickerTargetRef.current = { kind: "new" };
          imageInputRef.current?.click();
        }}
        onOpenSignature={() => setSignatureTarget({ kind: "new" })}
        canUndo={editor.canUndo}
        canRedo={editor.canRedo}
        onUndo={editor.undo}
        onRedo={editor.redo}
        onClearPage={() => {
          editor.clearPage(currentPage);
          setSelectedGraphic(null);
          toast.info(`Cleared edits on page ${currentPage} (Ctrl+Z to undo).`);
        }}
        pageOverlayCount={pageOverlays.length}
        totalOverlayCount={editor.overlays.length}
        zoom={zoom}
        onZoomIn={() => setZoom((z) => Math.min(2.5, +(z + 0.15).toFixed(2)))}
        onZoomOut={() => setZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)))}
        onFitWidth={handleFitWidth}
        currentPage={currentPage}
        pageCount={pageCount}
        onPrevPage={() => {
          editor.setSelectedId(null);
          editor.setEditingId(null);
          setSelectedGraphic(null);
          setCurrentPage((p) => Math.max(1, p - 1));
        }}
        onNextPage={() => {
          editor.setSelectedId(null);
          editor.setEditingId(null);
          setSelectedGraphic(null);
          setCurrentPage((p) => Math.min(pageCount, p + 1));
        }}
        showSidebar={showSidebar}
        onToggleSidebar={() => setShowSidebar((s) => !s)}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
        onExport={handleExportPdf}
        submitting={submitting}
      />

      {/* Contextual Formatting / Properties Bar */}
      <PropertiesBar
        activeMode={editor.activeMode}
        selectedItem={editor.selectedItem}
        selectedGraphic={selectedGraphic}
        styleDefaults={editor.styleDefaults}
        onUpdateDefaults={editor.updateStyleDefaults}
        onUpdateSelected={(patch) => {
          if (editor.selectedId) {
            editor.updateOverlay(editor.selectedId, patch);
          }
        }}
        onDuplicateSelected={() => {
          if (editor.selectedId) {
            editor.duplicateOverlay(editor.selectedId);
          }
        }}
        onDeleteSelected={() => {
          if (editor.selectedId) {
            editor.deleteOverlay(editor.selectedId);
          }
        }}
        onReplaceGraphicWithSignature={(graphic) => {
          setSignatureTarget({ kind: "replace-graphic", graphic });
        }}
        onReplaceGraphicWithImage={(graphic) => {
          imagePickerTargetRef.current = { kind: "replace-graphic", graphic };
          imageInputRef.current?.click();
        }}
        onLiftGraphic={(graphic) => {
          liftGraphicRef.current?.(graphic);
        }}
        onDeleteGraphic={handleDeleteGraphic}
        onReplaceSelectedWithSignature={() => {
          if (editor.selectedId) {
            setSignatureTarget({ kind: "replace-overlay", overlayId: editor.selectedId });
          }
        }}
        onReplaceSelectedWithImage={() => {
          if (editor.selectedId) {
            imagePickerTargetRef.current = {
              kind: "replace-overlay",
              overlayId: editor.selectedId,
            };
            imageInputRef.current?.click();
          }
        }}
        onRestoreOriginalGraphic={() => {
          if (editor.selectedId) {
            editor.deleteOverlay(editor.selectedId);
            toast.info("Restored original PDF graphic.");
          }
        }}
        onQuickPlaceStamp={(label, color) => {
          const width = Math.max(115, label.length * 10.5 + 24);
          const height = 34;
          const x = Math.max(16, Math.round((pageSizePt.width - width) / 2));
          const y = Math.max(16, Math.round((pageSizePt.height - height) / 2));
          editor.addOverlay(
            {
              id: createOverlayId("stamp"),
              type: "stamp",
              page: currentPage,
              x,
              y,
              width,
              height,
              text: label,
              color,
              opacity: 0.9,
              topOrigin: true,
            },
            { select: true, edit: false },
          );
          editor.setActiveMode("select");
        }}
      />

      {/* Main Split Workspace: Collapsible Thumbnails Sidebar + Interactive Canvas Stage */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {showSidebar && (
          <aside className="w-48 shrink-0 h-full overflow-y-auto border-r border-border bg-card/75 backdrop-blur-sm p-3 space-y-3">
            <div className="flex items-center justify-between gap-1.5 rounded-lg bg-secondary/60 px-2 py-1.5 text-[11px] font-semibold text-muted-foreground">
              <span className="truncate flex items-center gap-1.5 text-foreground" title={selectedFile.name}>
                <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                Pages ({pageCount})
              </span>
              <button
                type="button"
                onClick={resetDocument}
                className="rounded-md px-1.5 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/10 transition-colors cursor-pointer"
                title="Open a different PDF"
              >
                Change
              </button>
            </div>

            <div className="space-y-2.5">
              {Array.from({ length: pageCount }, (_, idx) => {
                const pNum = idx + 1;
                const thumbSrc = thumbnails[idx];
                const editCount = pageEditCounts.get(pNum) ?? 0;
                const isActive = currentPage === pNum;

                return (
                  <button
                    key={pNum}
                    type="button"
                    onClick={() => {
                      editor.setSelectedId(null);
                      editor.setEditingId(null);
                      setSelectedGraphic(null);
                      setCurrentPage(pNum);
                    }}
                    className={cn(
                      "group relative flex w-full flex-col items-center rounded-xl border p-1.5 transition-all duration-150 cursor-pointer",
                      isActive
                        ? "border-primary bg-primary/10 ring-2 ring-primary/20 shadow-xs"
                        : "border-border/80 bg-background/70 hover:border-border hover:bg-secondary/70",
                    )}
                  >
                    {editCount > 0 && (
                      <Badge
                        variant="default"
                        className="absolute top-2.5 right-2.5 h-4 min-w-4 px-1 text-[10px] shadow-xs"
                      >
                        {editCount}
                      </Badge>
                    )}

                    {thumbSrc ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={thumbSrc}
                        alt={`Page ${pNum}`}
                        className="w-full rounded-md bg-white shadow-xs ring-1 ring-black/5"
                      />
                    ) : (
                      <div className="flex aspect-[3/4] w-full items-center justify-center rounded-md bg-secondary/70 text-[11px] text-muted-foreground">
                        Page {pNum}
                      </div>
                    )}
                    <span
                      className={cn(
                        "mt-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums transition-colors",
                        isActive ? "bg-primary/15 text-primary" : "text-muted-foreground",
                      )}
                    >
                      Page {pNum}
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>
        )}

        {/* Scrollable Interactive Canvas Stage */}
        <div
          ref={viewportScrollRef}
          className="flex-1 h-full overflow-auto bg-slate-100/90 dark:bg-slate-950/85 p-6 sm:p-8 flex justify-center items-start"
        >
          {loadingPdf ? (
            <Card className="my-auto flex items-center gap-3 rounded-2xl border-border/80 bg-card/90 px-6 py-4 text-sm text-muted-foreground shadow-md backdrop-blur-md">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              Rendering PDF document...
            </Card>
          ) : (
            <PdfPageCanvas
              page={activePageObj}
              pageNumber={currentPage}
              zoom={zoom}
              pageSizePt={pageSizePt}
              onPageSizeChange={setPageSizePt}
              activeMode={editor.activeMode}
              styleDefaults={editor.styleDefaults}
              overlays={pageOverlays}
              selectedId={editor.selectedId}
              selectedGraphic={selectedGraphic}
              editingId={editor.editingId}
              onSelect={editor.setSelectedId}
              onSelectGraphic={setSelectedGraphic}
              onStartEditing={editor.setEditingId}
              onCreateOverlay={editor.addOverlay}
              onUpdateOverlay={editor.updateOverlay}
              onUpdateOverlayLive={editor.updateOverlayLive}
              onDeleteOverlay={editor.deleteOverlay}
              onBeginInteraction={editor.beginInteraction}
              onCommitInteraction={editor.commitInteraction}
              onSwitchToSelect={() => editor.setActiveMode("select")}
              onReplaceGraphicWithSignature={(graphic) => {
                setSignatureTarget({ kind: "replace-graphic", graphic });
              }}
              onReplaceGraphicWithImage={(graphic) => {
                imagePickerTargetRef.current = { kind: "replace-graphic", graphic };
                imageInputRef.current?.click();
              }}
              onDeleteGraphic={handleDeleteGraphic}
              onRequestReplaceOverlaySignature={(overlayId) => {
                setSignatureTarget({ kind: "replace-overlay", overlayId });
              }}
              liftGraphicRef={liftGraphicRef}
              createId={createOverlayId}
            />
          )}
        </div>
      </div>

      {/* Signature Drawing / Typing / Upload Modal */}
      <SignatureModal
        open={Boolean(signatureTarget)}
        onClose={() => setSignatureTarget(null)}
        onConfirm={handleSignatureConfirmed}
        title={
          signatureTarget && signatureTarget.kind !== "new"
            ? "Replace Signature"
            : "Add Signature"
        }
        confirmLabel={
          signatureTarget && signatureTarget.kind !== "new"
            ? "Replace Signature"
            : "Place Signature"
        }
      />
    </div>
  );
}
