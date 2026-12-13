"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  FileArchive,
  FileCode2,
  FileSpreadsheet,
  FileText,
  GripVertical,
  Image as ImageIcon,
  Loader2,
  Plus,
  Presentation,
  UploadCloud,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn, formatBytes } from "@/lib/utils";

export interface StagedLocalFile {
  uid: string;
  file: File;
}

interface FileDropzoneProps {
  files: StagedLocalFile[];
  onChange: (next: StagedLocalFile[]) => void;
  allowedFormats: string[];
  maxFileSizeBytes: number;
  maxFilesCount: number;
  disabled?: boolean;
  compact?: boolean;
  fullHeight?: boolean;
  allowReorder?: boolean;
  primaryCtaLabel?: string;
  accentButtonClass?: string;
}

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "avif",
  "bmp",
  "svg",
  "ico",
]);

function getExtension(fileName: string): string {
  return fileName.split(".").pop()?.toLowerCase() ?? "";
}

function getFileBadgeMeta(ext: string) {
  if (ext === "pdf") {
    return {
      label: "PDF",
      bg: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20",
      Icon: FileText,
    };
  }
  if (["doc", "docx", "rtf", "odt"].includes(ext)) {
    return {
      label: ext.toUpperCase(),
      bg: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20",
      Icon: FileText,
    };
  }
  if (["xls", "xlsx", "csv", "tsv", "ods"].includes(ext)) {
    return {
      label: ext.toUpperCase(),
      bg: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
      Icon: FileSpreadsheet,
    };
  }
  if (["ppt", "pptx", "odp"].includes(ext)) {
    return {
      label: ext.toUpperCase(),
      bg: "bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/20",
      Icon: Presentation,
    };
  }
  if (["json", "xml", "yaml", "yml", "html", "md", "txt"].includes(ext)) {
    return {
      label: ext.toUpperCase(),
      bg: "bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-500/20",
      Icon: FileCode2,
    };
  }
  if (["zip", "tar", "gz", "7z", "rar"].includes(ext)) {
    return {
      label: ext.toUpperCase(),
      bg: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
      Icon: FileArchive,
    };
  }
  if (IMAGE_EXTENSIONS.has(ext) || ["tiff", "tif", "heic", "heif"].includes(ext)) {
    return {
      label: (ext || "IMG").toUpperCase(),
      bg: "bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border-cyan-500/20",
      Icon: ImageIcon,
    };
  }
  return {
    label: (ext || "FILE").toUpperCase(),
    bg: "bg-primary/10 text-primary border-primary/20",
    Icon: FileText,
  };
}

interface PdfThumbState {
  status: "idle" | "loading" | "ready" | "error";
  dataUrl: string | null;
  pageCount: number | null;
}

interface PdfDocLike {
  numPages: number;
  getPage: (n: number) => Promise<{
    getViewport: (o: { scale: number }) => { width: number; height: number };
    render: (o: {
      canvasContext: CanvasRenderingContext2D;
      viewport: { width: number; height: number };
      canvas: HTMLCanvasElement;
    }) => { promise: Promise<void> };
  }>;
  destroy?: () => Promise<void>;
}

interface FileThumbnailCardProps {
  item: StagedLocalFile;
  index: number;
  total: number;
  canReorder: boolean;
  disabled: boolean;
  isDragging: boolean;
  isDragOver: boolean;
  onDragStart: (index: number, e: React.DragEvent<HTMLDivElement>) => void;
  onDragOver: (index: number, e: React.DragEvent<HTMLDivElement>) => void;
  onDrop: (index: number, e: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd: () => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onRemove: (uid: string) => void;
}

function FileThumbnailCard({
  item,
  index,
  total,
  canReorder,
  disabled,
  isDragging,
  isDragOver,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onMove,
  onRemove,
}: FileThumbnailCardProps) {
  const ext = getExtension(item.file.name);
  const isPdf = ext === "pdf";
  const isImage = IMAGE_EXTENSIONS.has(ext);
  const badgeMeta = getFileBadgeMeta(ext);
  const BadgeIcon = badgeMeta.Icon;

  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [pdfThumb, setPdfThumb] = useState<PdfThumbState>(() => ({
    status: isPdf ? "loading" : "idle",
    dataUrl: null,
    pageCount: null,
  }));

  // Render image preview via object URL with cleanup
  useEffect(() => {
    if (!isImage) return;
    let cancelled = false;
    const url = URL.createObjectURL(item.file);
    Promise.resolve().then(() => {
      if (!cancelled) setImageUrl(url);
    });
    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [isImage, item.file]);

  // Render PDF page-1 thumbnail + page count via pdfjs-dist
  useEffect(() => {
    if (!isPdf) return;
    let cancelled = false;

    async function renderPdfPreview() {
      let doc: PdfDocLike | null = null;

      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const buffer = await item.file.arrayBuffer();
        if (cancelled) return;

        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
        doc = (await loadingTask.promise) as unknown as PdfDocLike;
        if (!doc) return;
        if (cancelled) {
          doc.destroy?.().catch(() => undefined);
          return;
        }

        const pageCount = doc.numPages;
        const page = await doc.getPage(1);
        if (cancelled) {
          doc.destroy?.().catch(() => undefined);
          return;
        }

        const baseVp = page.getViewport({ scale: 1 });
        const targetWidth = 280;
        const scale = baseVp.width > 0 ? Math.min(1.5, targetWidth / baseVp.width) : 0.45;
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          throw new Error("Canvas context unavailable");
        }

        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        if (cancelled) {
          doc.destroy?.().catch(() => undefined);
          return;
        }

        const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
        doc.destroy?.().catch(() => undefined);
        setPdfThumb({ status: "ready", dataUrl, pageCount });
      } catch {
        doc?.destroy?.().catch(() => undefined);
        if (!cancelled) {
          setPdfThumb({ status: "error", dataUrl: null, pageCount: null });
        }
      }
    }

    renderPdfPreview();

    return () => {
      cancelled = true;
    };
  }, [isPdf, item.file]);

  return (
    <div
      draggable={canReorder}
      onDragStart={(e) => onDragStart(index, e)}
      onDragOver={(e) => onDragOver(index, e)}
      onDrop={(e) => onDrop(index, e)}
      onDragEnd={onDragEnd}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-2xl border bg-card shadow-xs transition-all duration-200",
        canReorder && "cursor-grab active:cursor-grabbing",
        isDragging && "opacity-45 scale-95",
        isDragOver
          ? "border-primary ring-2 ring-primary/30 scale-[1.02] shadow-md"
          : "border-border/80 hover:border-primary/40 hover:-translate-y-0.5 hover:shadow-md",
      )}
    >
      {/* Top Floating Controls Bar */}
      <div className="pointer-events-none absolute inset-x-2 top-2 z-10 flex items-center justify-between gap-1">
        <div className="flex items-center gap-1">
          {total > 1 && (
            <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-background/90 px-1.5 text-[11px] font-semibold text-foreground shadow-xs backdrop-blur-xs border border-border/70">
              {index + 1}
            </span>
          )}
          {canReorder && (
            <span className="hidden sm:inline-flex h-6 w-6 items-center justify-center rounded-full bg-background/85 text-muted-foreground opacity-0 shadow-xs backdrop-blur-xs border border-border/70 transition-opacity group-hover:opacity-100">
              <GripVertical className="h-3.5 w-3.5" />
            </span>
          )}
        </div>

        <div className="pointer-events-auto flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
          {total > 1 && (
            <>
              <button
                type="button"
                disabled={index === 0 || disabled}
                onClick={(e) => {
                  e.stopPropagation();
                  onMove(index, -1);
                }}
                title="Move earlier"
                aria-label="Move earlier"
                className="flex h-7 w-7 items-center justify-center rounded-full border border-border/70 bg-background/95 text-foreground shadow-xs backdrop-blur-xs transition-colors hover:bg-secondary disabled:opacity-35 cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={index === total - 1 || disabled}
                onClick={(e) => {
                  e.stopPropagation();
                  onMove(index, 1);
                }}
                title="Move later"
                aria-label="Move later"
                className="flex h-7 w-7 items-center justify-center rounded-full border border-border/70 bg-background/95 text-foreground shadow-xs backdrop-blur-xs transition-colors hover:bg-secondary disabled:opacity-35 cursor-pointer"
              >
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={(e) => {
              e.stopPropagation();
              onRemove(item.uid);
            }}
            title="Remove file"
            aria-label="Remove file"
            className="flex h-7 w-7 items-center justify-center rounded-full border border-border/70 bg-background/95 text-muted-foreground shadow-xs backdrop-blur-xs transition-colors hover:border-destructive/40 hover:bg-destructive hover:text-destructive-foreground disabled:opacity-35 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Thumbnail Stage */}
      <div className="relative flex aspect-[4/5] w-full items-center justify-center overflow-hidden bg-secondary/35 dark:bg-secondary/20 p-3">
        {isPdf ? (
          pdfThumb.status === "ready" && pdfThumb.dataUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={pdfThumb.dataUrl}
                alt={`Preview of ${item.file.name}`}
                draggable={false}
                className="h-full w-full rounded-lg object-contain shadow-sm ring-1 ring-black/5 dark:ring-white/10 bg-white"
              />
              {pdfThumb.pageCount !== null && (
                <span className="absolute bottom-2 right-2 rounded-full border border-border/60 bg-background/90 px-2 py-0.5 text-[10px] font-semibold text-foreground shadow-xs backdrop-blur-xs">
                  {pdfThumb.pageCount} {pdfThumb.pageCount === 1 ? "page" : "pages"}
                </span>
              )}
            </>
          ) : pdfThumb.status === "loading" ? (
            <div className="flex flex-col items-center justify-center gap-2 text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
              <span className="text-[11px]">Rendering preview...</span>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2.5">
              <div
                className={cn(
                  "flex h-14 w-14 items-center justify-center rounded-2xl border",
                  badgeMeta.bg,
                )}
              >
                <BadgeIcon className="h-7 w-7" />
              </div>
              <span className="rounded-md border border-rose-500/25 bg-rose-500/10 px-2 py-0.5 text-[11px] font-bold tracking-wider text-rose-600 dark:text-rose-400">
                .PDF
              </span>
            </div>
          )
        ) : isImage && imageUrl ? (
          <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-lg checkerboard-bg">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imageUrl}
              alt={item.file.name}
              draggable={false}
              className="h-full w-full object-contain"
            />
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-2.5">
            <div
              className={cn(
                "flex h-14 w-14 items-center justify-center rounded-2xl border",
                badgeMeta.bg,
              )}
            >
              <BadgeIcon className="h-7 w-7" />
            </div>
            <span
              className={cn(
                "rounded-md border px-2 py-0.5 text-[11px] font-bold tracking-wider",
                badgeMeta.bg,
              )}
            >
              .{badgeMeta.label}
            </span>
          </div>
        )}
      </div>

      {/* File Footer Metadata */}
      <div className="border-t border-border/70 bg-card px-3 py-2.5">
        <p className="truncate text-xs font-semibold text-foreground" title={item.file.name}>
          {item.file.name}
        </p>
        <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span className="tabular-nums">{formatBytes(item.file.size)}</span>
          <span className="rounded bg-secondary/80 px-1.5 py-0.2 text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
            {ext || "file"}
          </span>
        </div>
      </div>
    </div>
  );
}

export function FileDropzone({
  files,
  onChange,
  allowedFormats,
  maxFileSizeBytes,
  maxFilesCount,
  disabled = false,
  compact = false,
  fullHeight = false,
  allowReorder,
  primaryCtaLabel,
  accentButtonClass,
}: FileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const [draggingExternal, setDraggingExternal] = useState(false);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const normalizedFormats = useMemo(
    () => allowedFormats.map((f) => f.toLowerCase().replace(/^\./, "")),
    [allowedFormats],
  );
  const allowedSet = useMemo(() => new Set(normalizedFormats), [normalizedFormats]);
  const acceptAttr = normalizedFormats.map((f) => `.${f}`).join(",");

  const totalSizeBytes = useMemo(
    () => files.reduce((sum, item) => sum + item.file.size, 0),
    [files],
  );

  const ctaLabel = useMemo(() => {
    if (primaryCtaLabel) return primaryCtaLabel;
    const isPdfOnly = normalizedFormats.length === 1 && normalizedFormats[0] === "pdf";
    const isImageOnly =
      normalizedFormats.length > 0 &&
      normalizedFormats.every((f) => IMAGE_EXTENSIONS.has(f) || ["tiff", "tif", "heic"].includes(f));
    if (isPdfOnly) return maxFilesCount > 1 ? "Select PDF files" : "Select PDF file";
    if (isImageOnly) return maxFilesCount > 1 ? "Select images" : "Select image";
    return maxFilesCount > 1 ? "Select files" : "Select file";
  }, [primaryCtaLabel, normalizedFormats, maxFilesCount]);

  const canReorder = (allowReorder ?? true) && files.length > 1 && !disabled;
  const canAddMore = files.length < maxFilesCount && !disabled;
  const acceptsImages =
    allowedSet.size === 0 ||
    normalizedFormats.some((f) => IMAGE_EXTENSIONS.has(f) || ["tiff", "tif", "heic"].includes(f));
  const acceptsPdfOnly = !acceptsImages && allowedSet.has("pdf");
  const canCameraScan = acceptsImages || acceptsPdfOnly;

  function openPicker() {
    if (!disabled) {
      inputRef.current?.click();
    }
  }

  function openCameraCapture() {
    if (!disabled) {
      cameraInputRef.current?.click();
    }
  }

  async function convertImageFileToPdf(imageFile: File): Promise<File> {
    const { PDFDocument } = await import("pdf-lib");
    const pdfDoc = await PDFDocument.create();
    const bytes = await imageFile.arrayBuffer();
    const isPng =
      imageFile.type === "image/png" || imageFile.name.toLowerCase().endsWith(".png");
    const embedded = isPng ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes);
    const page = pdfDoc.addPage([embedded.width, embedded.height]);
    page.drawImage(embedded, {
      x: 0,
      y: 0,
      width: embedded.width,
      height: embedded.height,
    });
    const pdfBytes = await pdfDoc.save();
    const pdfArray = new Uint8Array(pdfBytes);
    const baseName = imageFile.name.replace(/\.[^.]+$/, "") || "camera-scan";
    return new File([pdfArray], `${baseName}.pdf`, { type: "application/pdf" });
  }

  async function handleCameraCapture(fileList: FileList | null) {
    if (!fileList || fileList.length === 0 || disabled) return;
    if (!acceptsPdfOnly) {
      handleIncoming(fileList);
      if (cameraInputRef.current) cameraInputRef.current.value = "";
      return;
    }

    const next = [...files];
    for (const rawFile of Array.from(fileList)) {
      if (next.length >= maxFilesCount) {
        toast.error(`Maximum ${maxFilesCount} file(s) allowed for this tool.`);
        break;
      }
      try {
        const pdfFile = await convertImageFileToPdf(rawFile);
        if (pdfFile.size > maxFileSizeBytes) {
          toast.error(`Scanned PDF exceeds the ${formatBytes(maxFileSizeBytes)} limit.`);
          continue;
        }
        next.push({
          uid: `${pdfFile.name}-${pdfFile.size}-${next.length}-${Math.random().toString(36).slice(2, 8)}`,
          file: pdfFile,
        });
      } catch {
        toast.error("Could not convert captured photo to PDF. Try JPG or PNG.");
      }
    }
    onChange(next);
    if (cameraInputRef.current) cameraInputRef.current.value = "";
  }

  function handleIncoming(fileList: FileList | null) {
    if (!fileList || disabled) return;
    const incoming = Array.from(fileList);
    const next = [...files];

    for (const candidate of incoming) {
      if (next.length >= maxFilesCount) {
        toast.error(`Maximum ${maxFilesCount} file(s) allowed for this tool.`);
        break;
      }
      const ext = getExtension(candidate.name);
      if (allowedSet.size > 0 && !allowedSet.has(ext)) {
        toast.error(`Format .${ext || "unknown"} is not supported here.`);
        continue;
      }
      if (candidate.size > maxFileSizeBytes) {
        toast.error(
          `"${candidate.name}" (${formatBytes(candidate.size)}) exceeds the ${formatBytes(maxFileSizeBytes)} limit.`,
        );
        continue;
      }
      if (candidate.size === 0) {
        toast.error(`"${candidate.name}" is empty.`);
        continue;
      }
      next.push({
        uid: `${candidate.name}-${candidate.size}-${next.length}-${Math.random().toString(36).slice(2, 8)}`,
        file: candidate,
      });
    }

    onChange(next);
    if (inputRef.current) inputRef.current.value = "";
  }

  function moveItem(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= files.length) return;
    const copy = [...files];
    const [picked] = copy.splice(index, 1);
    if (picked) copy.splice(target, 0, picked);
    onChange(copy);
  }

  function reorderItems(fromIndex: number, toIndex: number) {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;
    const copy = [...files];
    const [picked] = copy.splice(fromIndex, 1);
    if (picked) copy.splice(toIndex, 0, picked);
    onChange(copy);
  }

  function removeItem(uid: string) {
    onChange(files.filter((f) => f.uid !== uid));
  }

  function handleCardDragStart(index: number, e: React.DragEvent<HTMLDivElement>) {
    if (!canReorder) return;
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(index));
  }

  function handleCardDragOver(index: number, e: React.DragEvent<HTMLDivElement>) {
    if (draggedIndex === null) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    if (dragOverIndex !== index) {
      setDragOverIndex(index);
    }
  }

  function handleCardDrop(index: number, e: React.DragEvent<HTMLDivElement>) {
    if (draggedIndex === null) return;
    e.preventDefault();
    e.stopPropagation();
    reorderItems(draggedIndex, index);
    setDraggedIndex(null);
    setDragOverIndex(null);
  }

  function handleCardDragEnd() {
    setDraggedIndex(null);
    setDragOverIndex(null);
  }

  function isExternalFileDrag(e: React.DragEvent): boolean {
    return draggedIndex === null && Array.from(e.dataTransfer.types).includes("Files");
  }

  return (
    <div className={cn("space-y-4", fullHeight && "flex flex-1 min-h-0 flex-col")}>
      <input
        ref={inputRef}
        type="file"
        accept={acceptAttr}
        multiple={maxFilesCount > 1}
        onChange={(e) => handleIncoming(e.target.files)}
        className="hidden"
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => handleCameraCapture(e.target.files)}
        className="hidden"
      />

      {files.length === 0 ? (
        /* Empty State: Clean iLovePDF-inspired Centered Dropzone */
        <div
          onDragOver={(e) => {
            if (!isExternalFileDrag(e)) return;
            e.preventDefault();
            if (!disabled) setDraggingExternal(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
            setDraggingExternal(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDraggingExternal(false);
            handleIncoming(e.dataTransfer.files);
          }}
          onClick={openPicker}
          className={cn(
            "group relative flex flex-col items-center justify-center overflow-hidden rounded-3xl border-2 border-dashed text-center transition-all duration-200 cursor-pointer shadow-xs",
            compact ? "p-6" : "px-6 py-12 sm:px-12 sm:py-16",
            fullHeight && "min-h-[380px] flex-1",
            draggingExternal
              ? "border-primary bg-primary/5 ring-4 ring-primary/15 scale-[1.01] shadow-lg"
              : "border-border/80 bg-card/90 hover:border-primary/55 hover:bg-card hover:shadow-md",
            disabled && "pointer-events-none opacity-60",
          )}
        >
          <div
            className={cn(
              "mb-5 flex items-center justify-center rounded-2xl border border-primary/15 bg-primary/10 text-primary shadow-xs ring-8 ring-primary/5 transition-transform duration-200 group-hover:scale-105",
              compact ? "h-12 w-12" : "h-16 w-16",
            )}
          >
            <UploadCloud className={compact ? "h-5 w-5" : "h-8 w-8"} />
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <Button
              type="button"
              size={compact ? "default" : "lg"}
              disabled={disabled}
              onClick={(e) => {
                e.stopPropagation();
                openPicker();
              }}
              className={cn(
                "rounded-2xl font-semibold shadow-md transition-all group-hover:scale-[1.02] group-hover:shadow-lg",
                !compact && "h-13 px-9 text-base",
                accentButtonClass,
              )}
            >
              {ctaLabel}
            </Button>
            {canCameraScan && (
              <Button
                type="button"
                variant="outline"
                size={compact ? "default" : "lg"}
                disabled={disabled}
                onClick={(e) => {
                  e.stopPropagation();
                  openCameraCapture();
                }}
                className={cn(
                  "rounded-2xl font-semibold bg-background/80",
                  !compact && "h-13 px-5 text-sm",
                )}
              >
                <Camera className="h-4 w-4" />
                Camera / Scan
              </Button>
            )}
          </div>

          <p className="mt-3.5 text-sm font-medium text-muted-foreground">
            {draggingExternal
              ? "Release to add files"
              : `or drag & drop ${maxFilesCount > 1 ? "files" : "a file"} here`}
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-1.5">
            {normalizedFormats.slice(0, 10).map((fmt) => (
              <Badge
                key={fmt}
                variant="secondary"
                className="rounded-full border border-border/60 bg-secondary/70 px-2.5 py-0.5 uppercase text-[10px] font-semibold tracking-wider"
              >
                .{fmt}
              </Badge>
            ))}
            {normalizedFormats.length > 10 && (
              <Badge variant="outline" className="rounded-full text-[10px]">
                +{normalizedFormats.length - 10} more
              </Badge>
            )}
          </div>

          <p className="mt-3.5 text-xs text-muted-foreground/85">
            Up to {maxFilesCount} file{maxFilesCount > 1 ? "s" : ""} &bull; Max{" "}
            {formatBytes(maxFileSizeBytes)} each
          </p>
        </div>
      ) : (
        /* Active State: Visual Thumbnail Card Grid + Drop Overlay */
        <div
          onDragOver={(e) => {
            if (!isExternalFileDrag(e) || !canAddMore) return;
            e.preventDefault();
            setDraggingExternal(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
            setDraggingExternal(false);
          }}
          onDrop={(e) => {
            if (!isExternalFileDrag(e)) return;
            e.preventDefault();
            setDraggingExternal(false);
            if (canAddMore) handleIncoming(e.dataTransfer.files);
          }}
          className={cn(
            "flex flex-col rounded-2xl border transition-all shadow-xs",
            fullHeight && "flex-1 min-h-0",
            draggingExternal
              ? "border-primary bg-primary/5 ring-4 ring-primary/15"
              : "border-border/80 bg-card/50 backdrop-blur-xs",
            compact ? "p-3" : "p-4 sm:p-5",
          )}
        >
          {/* Grid Header Bar */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary/80 px-2.5 py-0.5 font-semibold text-foreground">
                {files.length} {files.length === 1 ? "file" : "files"}
              </span>
              <span className="tabular-nums">{formatBytes(totalSizeBytes)}</span>
              {maxFilesCount > 1 && (
                <>
                  <span>&bull;</span>
                  <span>Max {maxFilesCount}</span>
                </>
              )}
              {canReorder && (
                <span className="hidden sm:inline text-muted-foreground/80">
                  &bull; Drag cards to reorder
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {canAddMore && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={openPicker}
                  className="h-7 gap-1 rounded-full px-3 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add more
                </Button>
              )}
              {canAddMore && canCameraScan && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={openCameraCapture}
                  className="h-7 gap-1 rounded-full px-3 text-xs"
                >
                  <Camera className="h-3.5 w-3.5" />
                  Scan
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => onChange([])}
                className="h-7 rounded-full px-2.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                Clear all
              </Button>
            </div>
          </div>

          {/* Thumbnail Cards Grid */}
          <div
            className={cn(
              "grid gap-4",
              compact
                ? "grid-cols-2 sm:grid-cols-3"
                : maxFilesCount === 1 && files.length === 1
                  ? "mx-auto w-full max-w-[260px] grid-cols-1 my-auto py-4"
                  : "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4",
            )}
          >
            {files.map((item, idx) => (
              <FileThumbnailCard
                key={item.uid}
                item={item}
                index={idx}
                total={files.length}
                canReorder={canReorder}
                disabled={disabled}
                isDragging={draggedIndex === idx}
                isDragOver={dragOverIndex === idx && draggedIndex !== idx}
                onDragStart={handleCardDragStart}
                onDragOver={handleCardDragOver}
                onDrop={handleCardDrop}
                onDragEnd={handleCardDragEnd}
                onMove={moveItem}
                onRemove={removeItem}
              />
            ))}

            {/* "+ Add more files" Card Slot */}
            {canAddMore && (
              <button
                type="button"
                onClick={openPicker}
                className="group flex flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed border-border bg-card/60 p-4 text-center transition-all hover:border-primary/60 hover:bg-primary/5 min-h-[210px] cursor-pointer"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary transition-transform group-hover:scale-110">
                  <Plus className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-foreground">Add more files</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {maxFilesCount - files.length} slot{maxFilesCount - files.length === 1 ? "" : "s"} left
                  </p>
                </div>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
