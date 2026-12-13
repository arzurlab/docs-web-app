export const PDF_EDITOR_FONT_FAMILIES = [
  "helvetica",
  "inter",
  "roboto",
  "times",
  "georgia",
  "courier",
] as const;
export type PdfEditorFontFamily = (typeof PDF_EDITOR_FONT_FAMILIES)[number];

export interface PdfEditorFontOption {
  value: PdfEditorFontFamily;
  label: string;
  cssFamily: string;
}

export const PDF_EDITOR_FONT_OPTIONS: readonly PdfEditorFontOption[] = [
  {
    value: "helvetica",
    label: "Helvetica (Sans)",
    cssFamily: "Helvetica, Arial, ui-sans-serif, system-ui, sans-serif",
  },
  {
    value: "inter",
    label: "Inter (Modern Sans)",
    cssFamily: 'Inter, "Segoe UI", ui-sans-serif, system-ui, sans-serif',
  },
  {
    value: "roboto",
    label: "Roboto (Clean Sans)",
    cssFamily: 'Roboto, "Helvetica Neue", Arial, sans-serif',
  },
  {
    value: "times",
    label: "Times (Serif)",
    cssFamily: '"Times New Roman", Times, serif',
  },
  {
    value: "georgia",
    label: "Georgia (Classic Serif)",
    cssFamily: 'Georgia, Cambria, "Times New Roman", serif',
  },
  {
    value: "courier",
    label: "Courier (Mono)",
    cssFamily: '"Courier New", Courier, ui-monospace, monospace',
  },
] as const;

export const PDF_EDITOR_TEXT_ALIGNS = ["left", "center", "right"] as const;
export type PdfEditorTextAlign = (typeof PDF_EDITOR_TEXT_ALIGNS)[number];

export const PDF_EDITOR_ACTION_TYPES = [
  "text",
  "text-edit",
  "whiteout",
  "rect",
  "ellipse",
  "line",
  "arrow",
  "highlight",
  "underline",
  "strikethrough",
  "freehand",
  "comment",
  "stamp",
  "image",
  "signature",
] as const;
export type PdfEditorActionType = (typeof PDF_EDITOR_ACTION_TYPES)[number];

export interface PdfEditorPoint {
  x: number;
  y: number;
}

export interface PdfEditorMaskRect {
  x: number;
  y: number;
  width: number;
  height: number;
  fillColor?: string;
}

export interface PdfEditorOverlayAction {
  id?: string;
  type: PdfEditorActionType;
  /** 1-based page number */
  page: number;
  /** PDF points from left edge of visible CropBox */
  x: number;
  /** PDF points from top edge of visible CropBox when topOrigin !== false, or bottom edge if topOrigin === false */
  y: number;
  width?: number;
  height?: number;
  /** End coordinates for `line` and `arrow` actions */
  x2?: number;
  y2?: number;
  text?: string;
  /** Optional metadata storing the original detected text for `text-edit` */
  originalText?: string;
  fontFamily?: PdfEditorFontFamily;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  uppercase?: boolean;
  /** Extra tracking between characters in PDF points */
  letterSpacing?: number;
  align?: PdfEditorTextAlign;
  /** Line-height multiplier (default 1.2) */
  lineHeight?: number;
  /** Text or stroke color hex (default #111827) */
  color?: string;
  /** Shape fill or background mask color hex (for text-edit/whiteout default #ffffff) */
  fillColor?: string;
  /** Shape or border stroke color hex */
  strokeColor?: string;
  /** Stroke thickness in PDF points (default 2) */
  strokeWidth?: number;
  /** Opacity in range 0..1 */
  opacity?: number;
  /** Polyline points for `freehand` ink strokes */
  points?: PdfEditorPoint[];
  /** Base64 data URL (PNG/JPEG) for `image` and `signature` */
  imageDataUrl?: string;
  /** Optional bounding box to mask (e.g. cover original embedded image/signature before redrawing) */
  maskRect?: PdfEditorMaskRect;
  /** Default true for new editor actions; preserves sign-pdf compatibility */
  topOrigin?: boolean;
}

export interface PdfEditorOptions {
  overlays: PdfEditorOverlayAction[];
}
