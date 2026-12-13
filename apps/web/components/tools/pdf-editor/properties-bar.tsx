"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Ban,
  Bold,
  CaseUpper,
  ChevronDown,
  Copy,
  ImagePlus,
  Italic,
  Move,
  Palette,
  PenTool,
  Plus,
  RotateCcw,
  Stamp,
  Strikethrough,
  Trash2,
  Underline,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ensureEditorFontLoaded } from "./font-loader";
import {
  BG_COLOR_SWATCHES,
  COLOR_SWATCHES,
  DEFAULT_BRAND_KIT,
  PDF_EDITOR_FONT_CATEGORIES,
  PDF_EDITOR_FONT_OPTIONS,
  STAMP_PRESETS,
  STAMP_PRESET_COLORS,
  TEXT_STYLE_PRESETS,
  type BrandKitConfig,
  type CustomLoadedFont,
  type DetectedGraphicBlock,
  type EditorOverlayItem,
  type EditorToolMode,
  type PdfEditorFontFamily,
  type PdfEditorTextAlign,
  type ToolStyleDefaults,
} from "./types";

const BRAND_KIT_STORAGE_KEY = "ekasaar-pdf-brand-kit";

type OpenPopover = "color" | "fill" | "quick-stamp" | "brand-kit" | null;

function loadSavedBrandKit(): BrandKitConfig {
  if (typeof window === "undefined") return DEFAULT_BRAND_KIT;
  try {
    const raw = window.localStorage.getItem(BRAND_KIT_STORAGE_KEY);
    if (!raw) return DEFAULT_BRAND_KIT;
    const parsed = JSON.parse(raw) as Partial<BrandKitConfig>;
    return { ...DEFAULT_BRAND_KIT, ...parsed };
  } catch {
    return DEFAULT_BRAND_KIT;
  }
}

interface PropertiesBarProps {
  activeMode: EditorToolMode;
  selectedItem: EditorOverlayItem | null;
  selectedGraphic: DetectedGraphicBlock | null;
  styleDefaults: ToolStyleDefaults;
  onUpdateDefaults: (patch: Partial<ToolStyleDefaults>) => void;
  onUpdateSelected: (patch: Partial<EditorOverlayItem>) => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onReplaceGraphicWithSignature: (graphic: DetectedGraphicBlock) => void;
  onReplaceGraphicWithImage: (graphic: DetectedGraphicBlock) => void;
  onLiftGraphic: (graphic: DetectedGraphicBlock) => void;
  onDeleteGraphic: (graphic: DetectedGraphicBlock) => void;
  onReplaceSelectedWithSignature: () => void;
  onReplaceSelectedWithImage: () => void;
  onRestoreOriginalGraphic: () => void;
  onQuickPlaceStamp?: (label: string, color: string) => void;
}

export function PropertiesBar({
  activeMode,
  selectedItem,
  selectedGraphic,
  styleDefaults,
  onUpdateDefaults,
  onUpdateSelected,
  onDuplicateSelected,
  onDeleteSelected,
  onReplaceGraphicWithSignature,
  onReplaceGraphicWithImage,
  onLiftGraphic,
  onDeleteGraphic,
  onReplaceSelectedWithSignature,
  onReplaceSelectedWithImage,
  onRestoreOriginalGraphic,
  onQuickPlaceStamp,
}: PropertiesBarProps) {
  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const [brandKit, setBrandKit] = useState<BrandKitConfig>(loadSavedBrandKit);
  const [customFonts, setCustomFonts] = useState<CustomLoadedFont[]>([]);
  const fontInputRef = useRef<HTMLInputElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  // Close any open popover on click-outside or Escape
  useEffect(() => {
    if (!openPopover) return;

    function handleMouseDown(e: MouseEvent) {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpenPopover(null);
      }
    }

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openPopover]);

  function togglePopover(name: Exclude<OpenPopover, null>) {
    setOpenPopover((prev) => (prev === name ? null : name));
  }

  function updateBrandKit(patch: Partial<BrandKitConfig>) {
    setBrandKit((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(BRAND_KIT_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }

  async function handleCustomFontUpload(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    try {
      const baseName =
        file.name
          .replace(/\.(ttf|otf|woff2?)$/i, "")
          .replace(/[^a-zA-Z0-9_-]+/g, " ")
          .trim() || "CustomFont";
      const cssName = `EkasaarCustom_${Date.now().toString(36)}`;
      const buffer = await file.arrayBuffer();
      const face = new FontFace(cssName, buffer);
      await face.load();
      document.fonts.add(face);
      const cssFamily = `"${cssName}", Helvetica, Arial, sans-serif`;
      const loaded: CustomLoadedFont = { id: cssName, name: baseName, cssFamily };
      setCustomFonts((prev) => [...prev, loaded]);
      if (selectedItem) {
        onUpdateSelected({ fontFamily: "helvetica", customFontCss: cssFamily });
      } else {
        onUpdateDefaults({ fontFamily: "helvetica", customFontCss: cssFamily });
      }
      toast.success(`Loaded custom font "${baseName}" for live canvas preview.`);
    } catch {
      toast.error("Could not load font file. Please use a valid .ttf or .otf font.");
    } finally {
      if (fontInputRef.current) fontInputRef.current.value = "";
    }
  }

  const effectiveType = selectedItem
    ? selectedItem.type
    : selectedGraphic
      ? "select"
      : activeMode;

  const showTextControls =
    effectiveType === "text" ||
    effectiveType === "text-edit" ||
    effectiveType === "edit-text" ||
    effectiveType === "comment";

  const showFillControls =
    effectiveType === "text-edit" ||
    effectiveType === "text" ||
    effectiveType === "whiteout" ||
    effectiveType === "rect" ||
    effectiveType === "ellipse";

  const showStrokeWidth =
    effectiveType === "rect" ||
    effectiveType === "ellipse" ||
    effectiveType === "line" ||
    effectiveType === "arrow" ||
    effectiveType === "freehand" ||
    effectiveType === "underline" ||
    effectiveType === "strikethrough";

  const showOpacity =
    effectiveType === "text" ||
    effectiveType === "text-edit" ||
    effectiveType === "edit-text" ||
    effectiveType === "comment" ||
    effectiveType === "rect" ||
    effectiveType === "ellipse" ||
    effectiveType === "line" ||
    effectiveType === "arrow" ||
    effectiveType === "highlight" ||
    effectiveType === "freehand" ||
    effectiveType === "whiteout" ||
    effectiveType === "stamp" ||
    effectiveType === "image" ||
    effectiveType === "signature";

  const showPrimaryColor =
    effectiveType !== "whiteout" &&
    effectiveType !== "image" &&
    effectiveType !== "signature" &&
    effectiveType !== "select";

  const showStampPresets = effectiveType === "stamp";

  // Resolve current values from selectedItem or styleDefaults
  const fontFamily: PdfEditorFontFamily =
    selectedItem?.fontFamily ?? styleDefaults.fontFamily;

  useEffect(() => {
    ensureEditorFontLoaded(fontFamily);
  }, [fontFamily]);
  const fontSize: number = Math.round(selectedItem?.fontSize ?? styleDefaults.fontSize);
  const bold: boolean = selectedItem?.bold ?? styleDefaults.bold;
  const italic: boolean = selectedItem?.italic ?? styleDefaults.italic;
  const underline: boolean = selectedItem?.underline ?? styleDefaults.underline;
  const strikethrough: boolean =
    selectedItem?.strikethrough ?? styleDefaults.strikethrough;
  const uppercase: boolean = selectedItem?.uppercase ?? styleDefaults.uppercase;
  const letterSpacing: number =
    selectedItem?.letterSpacing ?? styleDefaults.letterSpacing;
  const align: PdfEditorTextAlign = selectedItem?.align ?? styleDefaults.align;

  const isShapeColor =
    effectiveType === "rect" ||
    effectiveType === "ellipse" ||
    effectiveType === "line" ||
    effectiveType === "arrow";

  const primaryColor = selectedItem
    ? isShapeColor
      ? (selectedItem.strokeColor ?? selectedItem.color ?? styleDefaults.strokeColor)
      : (selectedItem.color ?? styleDefaults.color)
    : effectiveType === "highlight"
      ? "#fde047"
      : isShapeColor
        ? styleDefaults.strokeColor
        : styleDefaults.color;

  const fillColor = selectedItem
    ? (selectedItem.fillColor ?? "")
    : effectiveType === "whiteout"
      ? styleDefaults.whiteoutColor
      : effectiveType === "text-edit" || effectiveType === "edit-text"
        ? "#ffffff"
        : styleDefaults.fillColor;

  const strokeWidth = selectedItem?.strokeWidth ?? styleDefaults.strokeWidth;
  const opacity =
    selectedItem?.opacity ??
    (effectiveType === "highlight" ? 0.35 : styleDefaults.opacity);

  function setPrimaryColor(hex: string) {
    if (selectedItem) {
      if (isShapeColor) {
        onUpdateSelected({ strokeColor: hex, color: hex });
      } else {
        onUpdateSelected({ color: hex });
      }
    } else if (isShapeColor) {
      onUpdateDefaults({ strokeColor: hex });
    } else {
      onUpdateDefaults({ color: hex });
    }
  }

  function setFill(hex: string) {
    if (selectedItem) {
      onUpdateSelected({ fillColor: hex || undefined });
    } else if (effectiveType === "whiteout") {
      onUpdateDefaults({ whiteoutColor: hex || "#ffffff" });
    } else {
      onUpdateDefaults({ fillColor: hex });
    }
  }

  const isSelectedGraphicOverlay =
    selectedItem?.type === "signature" || selectedItem?.type === "image";

  const showMaskColorControls = Boolean(
    isSelectedGraphicOverlay && selectedItem?.maskRect,
  );
  const maskFillColor = selectedItem?.maskRect?.fillColor ?? "#ffffff";

  function setMaskFillColor(hex: string) {
    if (!selectedItem?.maskRect) return;
    onUpdateSelected({
      maskRect: {
        ...selectedItem.maskRect,
        fillColor: hex || "#ffffff",
      },
    });
  }

  const fillShortLabel =
    effectiveType === "whiteout"
      ? "Redact"
      : effectiveType === "text-edit" || effectiveType === "text"
        ? "Bg"
        : "Fill";

  const fillFullLabel =
    effectiveType === "whiteout"
      ? "Redact Fill"
      : effectiveType === "text-edit" || effectiveType === "text"
        ? "Background Mask"
        : "Fill Color";

  return (
    <div
      ref={barRef}
      className="relative z-30 flex min-h-[42px] shrink-0 flex-nowrap items-center justify-between gap-2 overflow-visible border-b border-border/80 bg-background/95 dark:bg-card/75 px-3 py-1.5 text-xs backdrop-blur-md shadow-2xs"
    >
      {/* Left: Contextual Properties */}
      <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5">
        {/* Existing PDF Image / Signature Selected */}
        {!selectedItem && selectedGraphic && (
          <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
            <span className="inline-flex shrink-0 items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
              {selectedGraphic.kind === "vector" ? "Existing Graphic" : "Existing Image"}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 shrink-0 rounded-lg px-2 text-xs gap-1 whitespace-nowrap"
              onClick={() => onReplaceGraphicWithSignature(selectedGraphic)}
            >
              <PenTool className="h-3 w-3" />
              Replace Signature
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 shrink-0 rounded-lg px-2 text-xs gap-1 whitespace-nowrap"
              onClick={() => onReplaceGraphicWithImage(selectedGraphic)}
            >
              <ImagePlus className="h-3 w-3" />
              Replace Image
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 shrink-0 rounded-lg px-2 text-xs gap-1 whitespace-nowrap"
              onClick={() => onLiftGraphic(selectedGraphic)}
            >
              <Move className="h-3 w-3" />
              Move / Resize
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 shrink-0 rounded-lg px-2 text-xs gap-1 text-destructive hover:bg-destructive/10 hover:text-destructive whitespace-nowrap"
              onClick={() => onDeleteGraphic(selectedGraphic)}
            >
              <Trash2 className="h-3 w-3" />
              Delete
            </Button>
          </div>
        )}

        {/* Helpful hint when in Select mode with nothing selected */}
        {!selectedItem && !selectedGraphic && activeMode === "select" && (
          <div className="flex min-w-0 flex-nowrap items-center gap-2">
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate rounded-lg bg-secondary/60 px-2.5 py-1 text-muted-foreground">
              <strong className="shrink-0 text-foreground">Select:</strong>
              <span className="truncate">
                Click to edit, double-click PDF text, or use{" "}
                <kbd className="rounded border border-border bg-card px-1 text-[10px]">
                  Arrows
                </kbd>{" "}
                /{" "}
                <kbd className="rounded border border-border bg-card px-1 text-[10px]">
                  Ctrl+C/V
                </kbd>
              </span>
            </span>

            {onQuickPlaceStamp && (
              <div className="relative shrink-0">
                <Button
                  type="button"
                  variant={openPopover === "quick-stamp" ? "secondary" : "outline"}
                  size="sm"
                  className="h-7 rounded-lg px-2 text-xs gap-1.5 whitespace-nowrap"
                  onClick={() => togglePopover("quick-stamp")}
                  title="Drop a quick stamp onto this page"
                >
                  <Stamp className="h-3.5 w-3.5 text-primary" />
                  <span>Quick Stamp</span>
                  <ChevronDown className="h-3 w-3 text-muted-foreground" />
                </Button>
                {openPopover === "quick-stamp" && (
                  <div className="absolute left-0 top-9 z-50 w-56 rounded-xl border border-border bg-card p-2.5 shadow-xl space-y-2">
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-[11px] font-semibold text-foreground">
                        Quick Stamp
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        Click to place
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        ["APPROVED", "CONFIDENTIAL", "DRAFT", "PAID", "COPY"] as const
                      ).map((preset) => {
                        const color = STAMP_PRESET_COLORS[preset];
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => {
                              onQuickPlaceStamp(preset, color);
                              setOpenPopover(null);
                            }}
                            title={`Drop ${preset} stamp onto page`}
                            style={{ color, borderColor: `${color}55` }}
                            className="rounded-md border bg-background px-2 py-1 text-[10px] font-bold tracking-wider transition hover:scale-105 cursor-pointer"
                          >
                            {preset}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {!selectedItem && !selectedGraphic && activeMode === "edit-text" && (
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate rounded-lg bg-secondary/60 px-2.5 py-1 text-muted-foreground">
            <strong className="shrink-0 text-foreground">Edit PDF Text:</strong>
            <span className="truncate">
              Click any text block to edit in-place, or click an image/signature to replace it.
            </span>
          </span>
        )}

        {/* Quick Replace Controls for Placed Image / Signature Overlays */}
        {isSelectedGraphicOverlay && (
          <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 rounded-lg px-2 text-xs gap-1 whitespace-nowrap"
              onClick={onReplaceSelectedWithSignature}
            >
              <PenTool className="h-3 w-3" />
              Replace Signature
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 rounded-lg px-2 text-xs gap-1 whitespace-nowrap"
              onClick={onReplaceSelectedWithImage}
            >
              <ImagePlus className="h-3 w-3" />
              Replace Image
            </Button>
          </div>
        )}

        {/* Mask Background Color for Replaced / Lifted Graphics */}
        {showMaskColorControls && (
          <div className="flex shrink-0 items-center gap-1.5 border-l border-border/70 pl-2">
            <span className="text-muted-foreground whitespace-nowrap">Mask:</span>
            <button
              type="button"
              title="White (#ffffff)"
              onClick={() => setMaskFillColor("#ffffff")}
              className={cn(
                "h-4 w-4 rounded-full border bg-white transition-transform hover:scale-110 cursor-pointer",
                maskFillColor.toLowerCase() === "#ffffff"
                  ? "border-primary ring-2 ring-primary ring-offset-1 ring-offset-background scale-110"
                  : "border-slate-300",
              )}
            />
            <button
              type="button"
              title="Black (#000000)"
              onClick={() => setMaskFillColor("#000000")}
              className={cn(
                "h-4 w-4 rounded-full border bg-black transition-transform hover:scale-110 cursor-pointer",
                maskFillColor.toLowerCase() === "#000000"
                  ? "border-primary ring-2 ring-primary ring-offset-1 ring-offset-background scale-110"
                  : "border-border",
              )}
            />
            <input
              type="color"
              value={maskFillColor}
              onChange={(e) => setMaskFillColor(e.target.value)}
              title="Custom mask color"
              className="h-5 w-5 cursor-pointer rounded-md border border-border bg-transparent p-0"
            />
          </div>
        )}

        {/* Stamp Presets */}
        {showStampPresets && (
          <div className="flex shrink-0 flex-nowrap items-center gap-1">
            <span className="font-medium text-muted-foreground mr-0.5 whitespace-nowrap">
              Stamp:
            </span>
            {STAMP_PRESETS.map((preset) => {
              const currentStamp = selectedItem?.text ?? styleDefaults.stampLabel;
              const presetColor = STAMP_PRESET_COLORS[preset];
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    if (selectedItem) {
                      onUpdateSelected({ text: preset, color: presetColor });
                    } else {
                      onUpdateDefaults({ stampLabel: preset, color: presetColor });
                    }
                  }}
                  style={
                    currentStamp === preset
                      ? { backgroundColor: presetColor, borderColor: presetColor }
                      : { color: presetColor, borderColor: `${presetColor}55` }
                  }
                  className={cn(
                    "rounded-md border px-2 py-0.5 text-[10px] font-semibold tracking-wide transition-all cursor-pointer whitespace-nowrap",
                    currentStamp === preset
                      ? "text-white shadow-2xs"
                      : "bg-card hover:bg-secondary",
                  )}
                >
                  {preset}
                </button>
              );
            })}
            {!selectedItem && onQuickPlaceStamp && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="ml-1 h-7 rounded-lg px-2 text-xs font-medium whitespace-nowrap"
                onClick={() =>
                  onQuickPlaceStamp(
                    styleDefaults.stampLabel || "APPROVED",
                    styleDefaults.color === "#111827"
                      ? (STAMP_PRESET_COLORS[
                          (styleDefaults.stampLabel as (typeof STAMP_PRESETS)[number]) ||
                            "APPROVED"
                        ] ?? "#dc2626")
                      : styleDefaults.color,
                  )
                }
              >
                Drop on Page
              </Button>
            )}
          </div>
        )}

        {/* Text Formatting Controls */}
        {showTextControls && (
          <>
            <div className="flex shrink-0 items-center gap-1">
              <select
                value={
                  (selectedItem?.customFontCss ?? styleDefaults.customFontCss)
                    ? `custom:${selectedItem?.customFontCss ?? styleDefaults.customFontCss}`
                    : fontFamily
                }
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw.startsWith("custom:")) {
                    const css = raw.slice("custom:".length);
                    if (selectedItem) {
                      onUpdateSelected({ fontFamily: "helvetica", customFontCss: css });
                    } else {
                      onUpdateDefaults({ fontFamily: "helvetica", customFontCss: css });
                    }
                    return;
                  }
                  const val = raw as PdfEditorFontFamily;
                  ensureEditorFontLoaded(val);
                  if (selectedItem) {
                    onUpdateSelected({ fontFamily: val, customFontCss: undefined });
                  } else {
                    onUpdateDefaults({ fontFamily: val, customFontCss: undefined });
                  }
                }}
                title="Font family"
                className="h-7 max-w-[148px] rounded-lg border border-border/80 bg-card px-1.5 text-xs text-foreground shadow-2xs transition-colors hover:border-border focus:outline-none focus:ring-1 focus:ring-ring"
              >
                {PDF_EDITOR_FONT_CATEGORIES.map((category) => (
                  <optgroup key={category.id} label={category.label}>
                    {PDF_EDITOR_FONT_OPTIONS.filter((opt) => opt.category === category.id).map(
                      (opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ),
                    )}
                  </optgroup>
                ))}
                {customFonts.length > 0 && (
                  <optgroup label="Custom Uploaded">
                    {customFonts.map((cf) => (
                      <option key={cf.id} value={`custom:${cf.cssFamily}`}>
                        {cf.name} (Custom)
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              <input
                ref={fontInputRef}
                type="file"
                accept=".ttf,.otf,.woff2"
                className="hidden"
                onChange={(e) => handleCustomFontUpload(e.target.files)}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-7 w-7 shrink-0 rounded-lg"
                title="Load custom .ttf / .otf font for canvas preview"
                aria-label="Load custom font"
                onClick={() => fontInputRef.current?.click()}
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </div>

            <select
              value=""
              onChange={(e) => {
                const preset = TEXT_STYLE_PRESETS.find((p) => p.id === e.target.value);
                if (!preset) return;
                if (selectedItem) onUpdateSelected(preset.patch);
                else onUpdateDefaults(preset.patch);
              }}
              title="Apply text style preset"
              className="h-7 max-w-[96px] shrink-0 rounded-lg border border-border/80 bg-card px-1.5 text-xs text-muted-foreground shadow-2xs transition-colors hover:border-border focus:outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="" disabled>
                Preset…
              </option>
              {TEXT_STYLE_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>

            <div className="flex shrink-0 items-center overflow-hidden rounded-lg border border-border/80 bg-card shadow-2xs">
              <button
                type="button"
                className="px-1.5 py-1 text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors cursor-pointer"
                title="Decrease font size"
                onClick={() => {
                  const next = Math.max(6, fontSize - 1);
                  if (selectedItem) onUpdateSelected({ fontSize: next });
                  else onUpdateDefaults({ fontSize: next });
                }}
              >
                -
              </button>
              <input
                type="number"
                min={6}
                max={72}
                value={fontSize}
                onChange={(e) => {
                  const next = Math.max(6, Math.min(72, Number(e.target.value) || 12));
                  if (selectedItem) onUpdateSelected({ fontSize: next });
                  else onUpdateDefaults({ fontSize: next });
                }}
                className="w-9 bg-transparent text-center text-xs font-medium tabular-nums focus:outline-none"
                title="Font size (pt)"
              />
              <button
                type="button"
                className="px-1.5 py-1 text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors cursor-pointer"
                title="Increase font size"
                onClick={() => {
                  const next = Math.min(72, fontSize + 1);
                  if (selectedItem) onUpdateSelected({ fontSize: next });
                  else onUpdateDefaults({ fontSize: next });
                }}
              >
                +
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-0.5 rounded-lg border border-border/60 bg-secondary/50 p-0.5">
              <Button
                type="button"
                variant={bold ? "default" : "ghost"}
                size="icon"
                className="h-6 w-6 rounded-md"
                title="Bold"
                onClick={() => {
                  if (selectedItem) onUpdateSelected({ bold: !bold });
                  else onUpdateDefaults({ bold: !bold });
                }}
              >
                <Bold className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant={italic ? "default" : "ghost"}
                size="icon"
                className="h-6 w-6 rounded-md"
                title="Italic"
                onClick={() => {
                  if (selectedItem) onUpdateSelected({ italic: !italic });
                  else onUpdateDefaults({ italic: !italic });
                }}
              >
                <Italic className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant={underline ? "default" : "ghost"}
                size="icon"
                className="h-6 w-6 rounded-md"
                title="Underline"
                onClick={() => {
                  if (selectedItem) onUpdateSelected({ underline: !underline });
                  else onUpdateDefaults({ underline: !underline });
                }}
              >
                <Underline className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant={strikethrough ? "default" : "ghost"}
                size="icon"
                className="h-6 w-6 rounded-md"
                title="Strikethrough"
                onClick={() => {
                  if (selectedItem) onUpdateSelected({ strikethrough: !strikethrough });
                  else onUpdateDefaults({ strikethrough: !strikethrough });
                }}
              >
                <Strikethrough className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant={uppercase ? "default" : "ghost"}
                size="icon"
                className="h-6 w-6 rounded-md"
                title="Uppercase"
                onClick={() => {
                  if (selectedItem) onUpdateSelected({ uppercase: !uppercase });
                  else onUpdateDefaults({ uppercase: !uppercase });
                }}
              >
                <CaseUpper className="h-3.5 w-3.5" />
              </Button>
            </div>

            <select
              value={String(letterSpacing)}
              onChange={(e) => {
                const val = Number(e.target.value) || 0;
                if (selectedItem) onUpdateSelected({ letterSpacing: val });
                else onUpdateDefaults({ letterSpacing: val });
              }}
              title="Letter spacing (tracking)"
              className="hidden xl:block h-7 shrink-0 rounded-lg border border-border/80 bg-card px-1.5 text-xs text-foreground shadow-2xs transition-colors hover:border-border focus:outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="0">Track 0</option>
              <option value="0.5">+0.5</option>
              <option value="1">+1</option>
              <option value="2">+2</option>
            </select>

            <div className="flex shrink-0 items-center gap-0.5 rounded-lg border border-border/60 bg-secondary/50 p-0.5">
              {(
                [
                  { id: "left", icon: AlignLeft, label: "Align left" },
                  { id: "center", icon: AlignCenter, label: "Align center" },
                  { id: "right", icon: AlignRight, label: "Align right" },
                ] as const
              ).map((a) => {
                const Icon = a.icon;
                return (
                  <Button
                    key={a.id}
                    type="button"
                    variant={align === a.id ? "default" : "ghost"}
                    size="icon"
                    className="h-6 w-6 rounded-md"
                    title={a.label}
                    onClick={() => {
                      if (selectedItem) onUpdateSelected({ align: a.id });
                      else onUpdateDefaults({ align: a.id });
                    }}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </Button>
                );
              })}
            </div>
          </>
        )}

        {/* Primary Text / Stroke Color Popover */}
        {showPrimaryColor && (
          <div className="relative shrink-0 border-l border-border/70 pl-2">
            <button
              type="button"
              onClick={() => togglePopover("color")}
              title={isShapeColor ? "Stroke color" : "Text / ink color"}
              className={cn(
                "flex h-7 items-center gap-1.5 rounded-lg border px-2 text-xs transition-colors cursor-pointer",
                openPopover === "color"
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-border/80 bg-card text-foreground hover:bg-secondary/70",
              )}
            >
              <span
                className="h-3.5 w-3.5 shrink-0 rounded-full border border-black/15 dark:border-white/25 shadow-2xs"
                style={{ backgroundColor: primaryColor }}
              />
              <span className="hidden sm:inline text-muted-foreground">
                {isShapeColor ? "Stroke" : "Color"}
              </span>
              <ChevronDown className="h-3 w-3 text-muted-foreground" />
            </button>

            {openPopover === "color" && (
              <div className="absolute left-0 top-9 z-50 w-56 rounded-xl border border-border bg-card p-3 shadow-xl space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-foreground">
                    {isShapeColor ? "Stroke Color" : "Color"}
                  </span>
                  <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">
                    {primaryColor}
                  </span>
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {COLOR_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      title={hex}
                      onClick={() => {
                        setPrimaryColor(hex);
                        setOpenPopover(null);
                      }}
                      className={cn(
                        "h-5 w-5 rounded-full border transition-transform hover:scale-110 cursor-pointer",
                        primaryColor.toLowerCase() === hex
                          ? "border-primary ring-2 ring-primary ring-offset-1 ring-offset-card scale-110"
                          : hex === "#ffffff"
                            ? "border-slate-300"
                            : "border-border",
                      )}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
                <label className="flex items-center justify-between border-t border-border/70 pt-2 text-[11px] text-muted-foreground cursor-pointer">
                  <span>Custom color</span>
                  <input
                    type="color"
                    value={primaryColor}
                    onChange={(e) => setPrimaryColor(e.target.value)}
                    title="Custom color"
                    className="h-6 w-8 cursor-pointer rounded border border-border bg-transparent p-0"
                  />
                </label>
              </div>
            )}
          </div>
        )}

        {/* Fill / Background Mask Color Popover */}
        {showFillControls && (
          <div
            className={cn(
              "relative shrink-0",
              !showPrimaryColor && "border-l border-border/70 pl-2",
            )}
          >
            <button
              type="button"
              onClick={() => togglePopover("fill")}
              title={fillFullLabel}
              className={cn(
                "flex h-7 items-center gap-1.5 rounded-lg border px-2 text-xs transition-colors cursor-pointer",
                openPopover === "fill"
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-border/80 bg-card text-foreground hover:bg-secondary/70",
              )}
            >
              {fillColor ? (
                <span
                  className="h-3.5 w-3.5 shrink-0 rounded-full border border-black/15 dark:border-white/25 shadow-2xs"
                  style={{ backgroundColor: fillColor }}
                />
              ) : (
                <Ban className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="hidden sm:inline text-muted-foreground">
                {fillShortLabel}
              </span>
              <ChevronDown className="h-3 w-3 text-muted-foreground" />
            </button>

            {openPopover === "fill" && (
              <div className="absolute left-0 top-9 z-50 w-52 rounded-xl border border-border bg-card p-3 shadow-xl space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-foreground">
                    {fillFullLabel}
                  </span>
                  <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">
                    {fillColor || "None"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {effectiveType !== "whiteout" && (
                    <button
                      type="button"
                      title="Transparent (no fill)"
                      onClick={() => {
                        setFill("");
                        setOpenPopover(null);
                      }}
                      className={cn(
                        "flex h-5 w-5 items-center justify-center rounded-full border transition-colors cursor-pointer",
                        !fillColor
                          ? "border-primary bg-primary/10 text-primary ring-2 ring-primary ring-offset-1 ring-offset-card"
                          : "border-border bg-background text-muted-foreground hover:bg-secondary",
                      )}
                    >
                      <Ban className="h-3 w-3" />
                    </button>
                  )}
                  {BG_COLOR_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      title={hex}
                      onClick={() => {
                        setFill(hex);
                        setOpenPopover(null);
                      }}
                      className={cn(
                        "h-5 w-5 rounded-full border transition-transform hover:scale-110 cursor-pointer",
                        fillColor.toLowerCase() === hex
                          ? "border-primary ring-2 ring-primary ring-offset-1 ring-offset-card scale-110"
                          : hex === "#ffffff" || hex === "#f3f4f6"
                            ? "border-slate-300"
                            : "border-border",
                      )}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
                <label className="flex items-center justify-between border-t border-border/70 pt-2 text-[11px] text-muted-foreground cursor-pointer">
                  <span>Custom fill</span>
                  <input
                    type="color"
                    value={fillColor || "#ffffff"}
                    onChange={(e) => setFill(e.target.value)}
                    title="Custom fill color"
                    className="h-6 w-8 cursor-pointer rounded border border-border bg-transparent p-0"
                  />
                </label>
              </div>
            )}
          </div>
        )}

        {/* Stroke Width */}
        {showStrokeWidth && (
          <div className="flex shrink-0 items-center gap-1.5 border-l border-border/70 pl-2">
            <span className="text-muted-foreground">W:</span>
            <input
              type="range"
              min={1}
              max={10}
              step={0.5}
              value={strokeWidth}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (selectedItem) onUpdateSelected({ strokeWidth: val });
                else onUpdateDefaults({ strokeWidth: val });
              }}
              className="w-14 accent-primary cursor-pointer"
              title="Stroke width"
            />
            <span className="w-7 rounded bg-secondary px-1 py-0.5 text-center font-mono text-[10px] tabular-nums text-foreground">
              {strokeWidth}pt
            </span>
          </div>
        )}

        {/* Opacity */}
        {showOpacity && (
          <div className="flex shrink-0 items-center gap-1.5 border-l border-border/70 pl-2">
            <span className="hidden 2xl:inline text-muted-foreground">Opacity:</span>
            <input
              type="range"
              min={10}
              max={100}
              step={5}
              value={Math.round(opacity * 100)}
              onChange={(e) => {
                const val = Number(e.target.value) / 100;
                if (selectedItem) onUpdateSelected({ opacity: val });
                else onUpdateDefaults({ opacity: val });
              }}
              className="w-14 accent-primary cursor-pointer"
              title="Opacity"
            />
            <span className="w-8 rounded bg-secondary px-1 py-0.5 text-center font-mono text-[10px] tabular-nums text-foreground">
              {Math.round(opacity * 100)}%
            </span>
          </div>
        )}
      </div>

      {/* Right: Brand Kit + Selected Item Actions */}
      <div className="flex shrink-0 flex-nowrap items-center gap-1">
        <div className="relative">
          <Button
            type="button"
            variant={openPopover === "brand-kit" ? "secondary" : "outline"}
            size="sm"
            className="h-7 rounded-lg px-2 text-xs gap-1.5 whitespace-nowrap"
            onClick={() => togglePopover("brand-kit")}
            title="Open saved Brand Kit colors & stamp"
          >
            <Palette className="h-3.5 w-3.5 text-primary" />
            <span className="hidden lg:inline">Brand Kit</span>
          </Button>
          {openPopover === "brand-kit" && (
            <div className="absolute right-0 top-9 z-50 w-72 rounded-xl border border-border bg-card p-3.5 shadow-xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-foreground">
                  Saved Brand Kit
                </span>
                <button
                  type="button"
                  onClick={() => setOpenPopover(null)}
                  className="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { key: "primaryColor", label: "Primary" },
                    { key: "secondaryColor", label: "Secondary" },
                    { key: "accentColor", label: "Accent" },
                  ] as const
                ).map(({ key, label }) => (
                  <div key={key} className="space-y-1">
                    <span className="block text-[10px] text-muted-foreground">
                      {label}
                    </span>
                    <div className="flex items-center gap-1">
                      <input
                        type="color"
                        value={brandKit[key]}
                        onChange={(e) => updateBrandKit({ [key]: e.target.value })}
                        className="h-6 w-6 cursor-pointer rounded border border-border bg-transparent p-0"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setPrimaryColor(brandKit[key]);
                          toast.success(`Applied brand ${label.toLowerCase()} color`);
                        }}
                        className="rounded border border-border px-1.5 py-0.5 text-[10px] hover:bg-secondary cursor-pointer"
                      >
                        Use
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="space-y-1.5 border-t border-border/70 pt-2">
                <label className="block text-[10px] font-medium text-muted-foreground">
                  Company / Stamp Text
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={brandKit.stampText}
                    onChange={(e) => updateBrandKit({ stampText: e.target.value })}
                    placeholder="APPROVED"
                    className="h-7 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                  />
                  {onQuickPlaceStamp && (
                    <Button
                      type="button"
                      size="sm"
                      className="h-7 rounded-md px-2 text-[11px]"
                      onClick={() => {
                        onQuickPlaceStamp(
                          brandKit.stampText.trim() || "APPROVED",
                          brandKit.primaryColor,
                        );
                        setOpenPopover(null);
                      }}
                    >
                      Drop Stamp
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Selected Item Actions */}
        {selectedItem && (
          <div className="flex shrink-0 items-center gap-0.5 border-l border-border/70 pl-1.5">
            {selectedItem.type === "text-edit" && selectedItem.originalText && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 rounded-lg px-2 text-xs gap-1 whitespace-nowrap"
                title="Restore original PDF text"
                onClick={() => onUpdateSelected({ text: selectedItem.originalText })}
              >
                <RotateCcw className="h-3 w-3" />
                <span className="hidden xl:inline">Restore</span>
              </Button>
            )}
            {isSelectedGraphicOverlay && selectedItem.maskRect && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 rounded-lg px-2 text-xs gap-1 whitespace-nowrap"
                title="Remove replacement and restore original PDF graphic"
                onClick={onRestoreOriginalGraphic}
              >
                <RotateCcw className="h-3 w-3" />
                <span className="hidden xl:inline">Restore</span>
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 rounded-lg px-2 text-xs gap-1 whitespace-nowrap"
              title="Duplicate (Ctrl+D)"
              onClick={onDuplicateSelected}
            >
              <Copy className="h-3 w-3" />
              <span className="hidden 2xl:inline">Duplicate</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 rounded-lg px-2 text-xs gap-1 text-destructive hover:bg-destructive/10 hover:text-destructive whitespace-nowrap"
              title="Delete (Del)"
              onClick={onDeleteSelected}
            >
              <Trash2 className="h-3 w-3" />
              <span className="hidden 2xl:inline">Delete</span>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
