import {
  PDF_EDITOR_FONT_CATEGORIES,
  PDF_EDITOR_FONT_OPTIONS,
  PDF_EDITOR_FONT_OPTIONS_BY_VALUE,
  type PdfEditorActionType,
  type PdfEditorFontCategory,
  type PdfEditorFontFamily,
  type PdfEditorMaskRect,
  type PdfEditorOverlayAction,
  type PdfEditorTextAlign,
} from "@ekasaar/shared";

export {
  PDF_EDITOR_FONT_CATEGORIES,
  PDF_EDITOR_FONT_OPTIONS,
  PDF_EDITOR_FONT_OPTIONS_BY_VALUE,
  type PdfEditorActionType,
  type PdfEditorFontCategory,
  type PdfEditorFontFamily,
  type PdfEditorMaskRect,
  type PdfEditorOverlayAction,
  type PdfEditorTextAlign,
};

export type EditorToolMode =
  | "select"
  | "edit-text"
  | "text"
  | "whiteout"
  | "highlight"
  | "underline"
  | "strikethrough"
  | "rect"
  | "ellipse"
  | "line"
  | "arrow"
  | "freehand"
  | "comment"
  | "stamp"
  | "image"
  | "signature";

export interface CustomLoadedFont {
  id: string;
  name: string;
  cssFamily: string;
}

export interface BrandKitConfig {
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  companyName: string;
  stampText: string;
}

export const DEFAULT_BRAND_KIT: BrandKitConfig = {
  primaryColor: "#1e3a8a",
  secondaryColor: "#475569",
  accentColor: "#0d9488",
  companyName: "EKASAAR",
  stampText: "APPROVED",
};

export interface EditorOverlayItem extends PdfEditorOverlayAction {
  id: string;
  customFontCss?: string;
}

export interface DetectedTextBlock {
  id: string;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  fontSize: number;
  fontFamily: PdfEditorFontFamily;
  bold: boolean;
  italic: boolean;
  color?: string;
  fillColor?: string;
}

export interface DetectedGraphicBlock {
  id: string;
  page: number;
  kind: "image" | "vector";
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ToolStyleDefaults {
  fontFamily: PdfEditorFontFamily;
  customFontCss?: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  uppercase: boolean;
  letterSpacing: number;
  align: PdfEditorTextAlign;
  color: string;
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
  opacity: number;
  whiteoutColor: string;
  stampLabel: string;
}

export const DEFAULT_TOOL_STYLES: ToolStyleDefaults = {
  fontFamily: "helvetica",
  fontSize: 12,
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
  uppercase: false,
  letterSpacing: 0,
  align: "left",
  color: "#111827",
  fillColor: "",
  strokeColor: "#1d4ed8",
  strokeWidth: 2,
  opacity: 1,
  whiteoutColor: "#ffffff",
  stampLabel: "APPROVED",
};

export const STAMP_PRESETS = [
  "APPROVED",
  "CONFIDENTIAL",
  "DRAFT",
  "REVIEWED",
  "PAID",
  "COPY",
  "VOID",
] as const;

export const STAMP_PRESET_COLORS: Record<(typeof STAMP_PRESETS)[number], string> = {
  APPROVED: "#16a34a",
  CONFIDENTIAL: "#dc2626",
  DRAFT: "#d97706",
  REVIEWED: "#2563eb",
  PAID: "#0d9488",
  COPY: "#4f46e5",
  VOID: "#4b5563",
};

export const COLOR_SWATCHES = [
  "#111827",
  "#4b5563",
  "#6b7280",
  "#dc2626",
  "#e11d48",
  "#ea580c",
  "#d97706",
  "#16a34a",
  "#0d9488",
  "#2563eb",
  "#4f46e5",
  "#7c3aed",
  "#fde047",
  "#ffffff",
] as const;

export const BG_COLOR_SWATCHES = [
  "#ffffff",
  "#f3f4f6",
  "#fef3c7",
  "#dbeafe",
  "#dcfce7",
  "#111827",
] as const;

export interface TextStylePreset {
  id: string;
  label: string;
  patch: Partial<
    Pick<
      ToolStyleDefaults,
      "fontFamily" | "fontSize" | "bold" | "italic" | "underline" | "strikethrough" | "uppercase" | "letterSpacing" | "color" | "fillColor"
    >
  >;
}

export const TEXT_STYLE_PRESETS: readonly TextStylePreset[] = [
  {
    id: "body",
    label: "Body",
    patch: { bold: false, italic: false, underline: false, strikethrough: false, uppercase: false, letterSpacing: 0 },
  },
  {
    id: "heading",
    label: "Heading",
    patch: { fontFamily: "inter", fontSize: 16, bold: true, italic: false, uppercase: false, letterSpacing: 0 },
  },
  {
    id: "label",
    label: "Caps Label",
    patch: { fontFamily: "inter", fontSize: 10, bold: true, uppercase: true, letterSpacing: 0.8 },
  },
  {
    id: "quote",
    label: "Classic Italic",
    patch: { fontFamily: "georgia", italic: true, bold: false, uppercase: false, letterSpacing: 0 },
  },
  {
    id: "badge",
    label: "Highlight Tag",
    patch: { fontFamily: "inter", fontSize: 10, bold: true, uppercase: true, letterSpacing: 0.6, color: "#1e3a8a", fillColor: "#dbeafe" },
  },
] as const;

export function fontFamilyToCss(family?: PdfEditorFontFamily, customFontCss?: string): string {
  if (customFontCss) return customFontCss;
  const found = PDF_EDITOR_FONT_OPTIONS.find((opt) => opt.value === family);
  return found ? found.cssFamily : PDF_EDITOR_FONT_OPTIONS[0]!.cssFamily;
}

export function isDragDrawTool(mode: EditorToolMode): boolean {
  return (
    mode === "whiteout" ||
    mode === "rect" ||
    mode === "ellipse" ||
    mode === "line" ||
    mode === "arrow" ||
    mode === "highlight" ||
    mode === "underline" ||
    mode === "strikethrough"
  );
}

export function isTextLikeType(type: PdfEditorActionType): boolean {
  return type === "text" || type === "text-edit" || type === "comment";
}
