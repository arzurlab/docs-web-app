"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, Eraser, ImageUp, PenLine, Type, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

interface SignatureModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (dataUrl: string, aspectRatio: number) => void;
  title?: string;
  confirmLabel?: string;
}

const INK_COLORS = [
  { label: "Black Ink", value: "#111827" },
  { label: "Navy Blue", value: "#1e3a8a" },
  { label: "Royal Blue", value: "#2563eb" },
  { label: "Crimson", value: "#dc2626" },
] as const;

const SIGNATURE_FONTS = [
  { id: "script", label: "Script", css: 'italic 68px "Brush Script MT", "Segoe Script", Georgia, serif', previewCss: '"Brush Script MT", "Segoe Script", Georgia, serif', italic: true },
  { id: "georgia", label: "Classic Serif", css: 'italic 58px Georgia, Cambria, "Times New Roman", serif', previewCss: 'Georgia, Cambria, "Times New Roman", serif', italic: true },
  { id: "inter", label: "Modern Sans", css: '600 54px Inter, "Segoe UI", system-ui, sans-serif', previewCss: 'Inter, "Segoe UI", system-ui, sans-serif', italic: false },
  { id: "courier", label: "Mono", css: '50px "Courier New", Courier, monospace', previewCss: '"Courier New", Courier, monospace', italic: false },
] as const;

export function SignatureModal({
  open,
  onClose,
  onConfirm,
  title = "Add Signature",
  confirmLabel = "Place Signature",
}: SignatureModalProps) {
  const [tab, setTab] = useState<"draw" | "type" | "upload">("draw");
  const [inkColor, setInkColor] = useState<string>("#111827");
  const [strokeWidth, setStrokeWidth] = useState<number>(2.5);
  const [typedName, setTypedName] = useState<string>("");
  const [signatureFontId, setSignatureFontId] = useState<(typeof SIGNATURE_FONTS)[number]["id"]>("script");
  const [hasDrawn, setHasDrawn] = useState(false);
  const [uploadedPreview, setUploadedPreview] = useState<{
    dataUrl: string;
    aspectRatio: number;
    fileName: string;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const isDrawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!open || tab !== "draw") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = 480;
    const h = 180;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
    }
    setHasDrawn(false);
  }, [open, tab]);

  if (!open) return null;

  function getPoint(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * 480,
      y: ((e.clientY - rect.top) / rect.height) * 180,
    };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    const pt = getPoint(e);
    lastPtRef.current = pt;
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx) {
      ctx.fillStyle = inkColor;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, strokeWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      setHasDrawn(true);
    }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!isDrawingRef.current || !lastPtRef.current) return;
    const pt = getPoint(e);
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx) {
      ctx.strokeStyle = inkColor;
      ctx.lineWidth = strokeWidth;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
      setHasDrawn(true);
    }
    lastPtRef.current = pt;
  }

  function handlePointerUp() {
    isDrawingRef.current = false;
    lastPtRef.current = null;
  }

  function handleClear() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (ctx && canvas) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasDrawn(false);
  }

  function handleUploadFile(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      const rawDataUrl = reader.result;
      const img = new window.Image();
      img.onload = () => {
        const nw = img.naturalWidth || 320;
        const nh = img.naturalHeight || 120;
        const aspectRatio = nw / nh;

        // Convert WebP (or any non-PNG/JPEG) to PNG so pdf-lib can always embed it
        let finalDataUrl = rawDataUrl;
        if (!/^data:image\/(png|jpeg);base64,/i.test(rawDataUrl)) {
          const off = document.createElement("canvas");
          off.width = nw;
          off.height = nh;
          const ctx = off.getContext("2d");
          if (ctx) {
            ctx.drawImage(img, 0, 0, nw, nh);
            finalDataUrl = off.toDataURL("image/png");
          }
        }

        setUploadedPreview({
          dataUrl: finalDataUrl,
          aspectRatio,
          fileName: file.name,
        });
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
    if (uploadInputRef.current) {
      uploadInputRef.current.value = "";
    }
  }

  function handleConfirm() {
    if (tab === "draw") {
      const canvas = canvasRef.current;
      if (!canvas || !hasDrawn) return;
      onConfirm(canvas.toDataURL("image/png"), 480 / 180);
      onClose();
      return;
    }

    if (tab === "upload") {
      if (!uploadedPreview) return;
      onConfirm(uploadedPreview.dataUrl, uploadedPreview.aspectRatio);
      onClose();
      return;
    }

    const trimmed = typedName.trim();
    if (!trimmed) return;
    const off = document.createElement("canvas");
    off.width = 640;
    off.height = 180;
    const ctx = off.getContext("2d");
    if (!ctx) return;
    const selectedFont = SIGNATURE_FONTS.find((f) => f.id === signatureFontId) ?? SIGNATURE_FONTS[0];
    ctx.clearRect(0, 0, off.width, off.height);
    ctx.fillStyle = inkColor;
    ctx.font = selectedFont.css;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.fillText(trimmed, off.width / 2, off.height / 2);
    onConfirm(off.toDataURL("image/png"), 640 / 180);
    onClose();
  }

  const canConfirm =
    tab === "draw"
      ? hasDrawn
      : tab === "type"
        ? Boolean(typedName.trim())
        : Boolean(uploadedPreview);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold">{title}</h3>
            <p className="text-xs text-muted-foreground">
              Draw, type, or upload a signature image, then place and resize it on the PDF.
            </p>
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={onClose} title="Close">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
          <div className="inline-flex rounded-lg bg-secondary p-1">
            <button
              type="button"
              onClick={() => setTab("draw")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer",
                tab === "draw"
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <PenLine className="h-3.5 w-3.5" />
              Draw
            </button>
            <button
              type="button"
              onClick={() => setTab("type")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer",
                tab === "type"
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Type className="h-3.5 w-3.5" />
              Type
            </button>
            <button
              type="button"
              onClick={() => setTab("upload")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer",
                tab === "upload"
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <ImageUp className="h-3.5 w-3.5" />
              Upload
            </button>
          </div>

          {tab !== "upload" && (
            <div className="flex items-center gap-2">
              {INK_COLORS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  title={c.label}
                  onClick={() => setInkColor(c.value)}
                  className={cn(
                    "h-6 w-6 rounded-full border-2 transition cursor-pointer",
                    inkColor === c.value ? "border-primary scale-110" : "border-border",
                  )}
                  style={{ backgroundColor: c.value }}
                />
              ))}
              <input
                type="color"
                value={inkColor}
                onChange={(e) => setInkColor(e.target.value)}
                title="Custom ink color"
                className="h-6 w-6 cursor-pointer rounded border border-border bg-transparent p-0"
              />
            </div>
          )}
        </div>

        {tab === "draw" && (
          <div className="space-y-2.5">
            <div className="relative overflow-hidden rounded-xl border border-dashed border-border bg-white">
              <canvas
                ref={canvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className="block w-full touch-none cursor-crosshair"
              />
              {!hasDrawn && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400">
                  Sign here with your mouse or trackpad
                </div>
              )}
              <div className="pointer-events-none absolute right-6 bottom-6 left-6 border-b border-slate-200" />
            </div>

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>Pen width:</span>
                {[1.5, 2.5, 4].map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setStrokeWidth(w)}
                    className={cn(
                      "rounded-md border px-2 py-0.5 text-[11px] cursor-pointer",
                      strokeWidth === w
                        ? "border-primary bg-primary/10 text-primary font-medium"
                        : "border-border text-muted-foreground hover:bg-secondary",
                    )}
                  >
                    {w === 1.5 ? "Fine" : w === 2.5 ? "Medium" : "Bold"}
                  </button>
                ))}
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={handleClear}>
                <Eraser className="h-3.5 w-3.5" />
                Clear
              </Button>
            </div>
          </div>
        )}

        {tab === "type" && (
          <div className="space-y-3">
            <Input
              value={typedName}
              onChange={(e) => setTypedName(e.target.value)}
              placeholder="Type your full name..."
              autoFocus
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {SIGNATURE_FONTS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setSignatureFontId(f.id)}
                  className={cn(
                    "rounded-md border px-2.5 py-1 text-xs transition cursor-pointer",
                    signatureFontId === f.id
                      ? "border-primary bg-primary/10 font-medium text-primary"
                      : "border-border text-muted-foreground hover:bg-secondary",
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="flex h-32 items-center justify-center rounded-xl border border-dashed border-border bg-white px-4">
              {(() => {
                const selectedFont = SIGNATURE_FONTS.find((f) => f.id === signatureFontId) ?? SIGNATURE_FONTS[0];
                return (
                  <span
                    className={cn("truncate text-4xl", selectedFont.italic && "italic")}
                    style={{
                      color: inkColor,
                      fontFamily: selectedFont.previewCss,
                    }}
                  >
                    {typedName.trim() || "Your Signature"}
                  </span>
                );
              })()}
            </div>
          </div>
        )}

        {tab === "upload" && (
          <div className="space-y-3">
            <input
              ref={uploadInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => handleUploadFile(e.target.files)}
            />

            {uploadedPreview ? (
              <div className="space-y-2.5">
                <div className="flex h-40 items-center justify-center overflow-hidden rounded-xl border border-dashed border-border bg-white p-4">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={uploadedPreview.dataUrl}
                    alt="Uploaded signature preview"
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="truncate max-w-[260px]" title={uploadedPreview.fileName}>
                    {uploadedPreview.fileName}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => uploadInputRef.current?.click()}
                    >
                      <ImageUp className="h-3.5 w-3.5" />
                      Change Image
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setUploadedPreview(null)}
                    >
                      <Eraser className="h-3.5 w-3.5" />
                      Clear
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className="flex h-40 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-secondary/30 text-muted-foreground transition hover:border-primary/60 hover:bg-secondary/60 hover:text-foreground cursor-pointer"
              >
                <ImageUp className="h-7 w-7 text-primary/80" />
                <div className="text-xs font-medium text-foreground">
                  Click to upload a signature image
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Supports PNG (transparent recommended), JPG, or WebP
                </div>
              </button>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleConfirm}
            disabled={!canConfirm}
          >
            <Check className="h-3.5 w-3.5" />
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
