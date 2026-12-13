export const PDF_EDITOR_FONT_CATEGORIES = [
  { id: "sans-serif", label: "Sans-Serif" },
  { id: "serif", label: "Serif" },
  { id: "display", label: "Display & Script" },
  { id: "monospace", label: "Monospace" },
  { id: "khmer", label: "Khmer & Multilingual" },
] as const;
export type PdfEditorFontCategory = (typeof PDF_EDITOR_FONT_CATEGORIES)[number]["id"];

export const PDF_EDITOR_FONT_FAMILIES = [
  // Sans-Serif
  "helvetica",
  "inter",
  "roboto",
  "open-sans",
  "lato",
  "poppins",
  "montserrat",
  "plus-jakarta-sans",
  "nunito",
  "source-sans-3",
  // Serif
  "times",
  "georgia",
  "merriweather",
  "playfair-display",
  "lora",
  "pt-serif",
  // Display & Script
  "oswald",
  "dancing-script",
  "pacifico",
  // Monospace
  "courier",
  "jetbrains-mono",
  "fira-code",
  // Khmer & Multilingual
  "noto-sans-khmer",
  "kantumruy-pro",
  "battambang",
] as const;
export type PdfEditorFontFamily = (typeof PDF_EDITOR_FONT_FAMILIES)[number];

export interface PdfEditorFontOption {
  value: PdfEditorFontFamily;
  label: string;
  category: PdfEditorFontCategory;
  cssFamily: string;
  /** Google Fonts CSS2 family query value (omitted for built-in/system fonts) */
  googleFontSpec?: string;
  /** Standard PDF font fallback group used when offline or for built-in PDF fonts */
  pdfFallback: "helvetica" | "times" | "courier";
}

export const PDF_EDITOR_FONT_OPTIONS: readonly PdfEditorFontOption[] = [
  // Sans-Serif
  {
    value: "helvetica",
    label: "Helvetica (Standard)",
    category: "sans-serif",
    cssFamily: "Helvetica, Arial, ui-sans-serif, system-ui, sans-serif",
    pdfFallback: "helvetica",
  },
  {
    value: "inter",
    label: "Inter",
    category: "sans-serif",
    cssFamily: '"Inter", "Segoe UI", ui-sans-serif, system-ui, sans-serif',
    googleFontSpec: "Inter:ital,wght@0,400;0,700;1,400;1,700",
    pdfFallback: "helvetica",
  },
  {
    value: "roboto",
    label: "Roboto",
    category: "sans-serif",
    cssFamily: '"Roboto", "Helvetica Neue", Arial, sans-serif',
    googleFontSpec: "Roboto:ital,wght@0,400;0,700;1,400;1,700",
    pdfFallback: "helvetica",
  },
  {
    value: "open-sans",
    label: "Open Sans",
    category: "sans-serif",
    cssFamily: '"Open Sans", "Helvetica Neue", Arial, sans-serif',
    googleFontSpec: "Open+Sans:ital,wght@0,400;0,700;1,400;1,700",
    pdfFallback: "helvetica",
  },
  {
    value: "lato",
    label: "Lato",
    category: "sans-serif",
    cssFamily: '"Lato", "Helvetica Neue", Arial, sans-serif',
    googleFontSpec: "Lato:ital,wght@0,400;0,700;1,400;1,700",
    pdfFallback: "helvetica",
  },
  {
    value: "poppins",
    label: "Poppins",
    category: "sans-serif",
    cssFamily: '"Poppins", "Helvetica Neue", Arial, sans-serif',
    googleFontSpec: "Poppins:ital,wght@0,400;0,700;1,400;1,700",
    pdfFallback: "helvetica",
  },
  {
    value: "montserrat",
    label: "Montserrat",
    category: "sans-serif",
    cssFamily: '"Montserrat", "Helvetica Neue", Arial, sans-serif',
    googleFontSpec: "Montserrat:ital,wght@0,400;0,700;1,400;1,700",
    pdfFallback: "helvetica",
  },
  {
    value: "plus-jakarta-sans",
    label: "Plus Jakarta Sans",
    category: "sans-serif",
    cssFamily: '"Plus Jakarta Sans", "Segoe UI", Arial, sans-serif',
    googleFontSpec: "Plus+Jakarta+Sans:ital,wght@0,400;0,700;1,400;1,700",
    pdfFallback: "helvetica",
  },
  {
    value: "nunito",
    label: "Nunito",
    category: "sans-serif",
    cssFamily: '"Nunito", "Helvetica Neue", Arial, sans-serif',
    googleFontSpec: "Nunito:ital,wght@0,400;0,700;1,400;1,700",
    pdfFallback: "helvetica",
  },
  {
    value: "source-sans-3",
    label: "Source Sans 3",
    category: "sans-serif",
    cssFamily: '"Source Sans 3", "Helvetica Neue", Arial, sans-serif',
    googleFontSpec: "Source+Sans+3:ital,wght@0,400;0,700;1,400;1,700",
    pdfFallback: "helvetica",
  },

  // Serif
  {
    value: "times",
    label: "Times New Roman (Standard)",
    category: "serif",
    cssFamily: '"Times New Roman", Times, serif',
    pdfFallback: "times",
  },
  {
    value: "georgia",
    label: "Georgia",
    category: "serif",
    cssFamily: 'Georgia, Cambria, "Times New Roman", serif',
    pdfFallback: "times",
  },
  {
    value: "merriweather",
    label: "Merriweather",
    category: "serif",
    cssFamily: '"Merriweather", Georgia, "Times New Roman", serif',
    googleFontSpec: "Merriweather:ital,wght@0,400;0,700;1,400;1,700",
    pdfFallback: "times",
  },
  {
    value: "playfair-display",
    label: "Playfair Display",
    category: "serif",
    cssFamily: '"Playfair Display", Georgia, "Times New Roman", serif',
    googleFontSpec: "Playfair+Display:ital,wght@0,400;0,700;1,400;1,700",
    pdfFallback: "times",
  },
  {
    value: "lora",
    label: "Lora",
    category: "serif",
    cssFamily: '"Lora", Georgia, "Times New Roman", serif',
    googleFontSpec: "Lora:ital,wght@0,400;0,700;1,400;1,700",
    pdfFallback: "times",
  },
  {
    value: "pt-serif",
    label: "PT Serif",
    category: "serif",
    cssFamily: '"PT Serif", Georgia, "Times New Roman", serif',
    googleFontSpec: "PT+Serif:ital,wght@0,400;0,700;1,400;1,700",
    pdfFallback: "times",
  },

  // Display & Script
  {
    value: "oswald",
    label: "Oswald",
    category: "display",
    cssFamily: '"Oswald", Impact, "Arial Narrow", sans-serif',
    googleFontSpec: "Oswald:wght@400;700",
    pdfFallback: "helvetica",
  },
  {
    value: "dancing-script",
    label: "Dancing Script",
    category: "display",
    cssFamily: '"Dancing Script", "Brush Script MT", cursive',
    googleFontSpec: "Dancing+Script:wght@400;700",
    pdfFallback: "times",
  },
  {
    value: "pacifico",
    label: "Pacifico",
    category: "display",
    cssFamily: '"Pacifico", "Brush Script MT", cursive',
    googleFontSpec: "Pacifico",
    pdfFallback: "times",
  },

  // Monospace
  {
    value: "courier",
    label: "Courier (Standard)",
    category: "monospace",
    cssFamily: '"Courier New", Courier, ui-monospace, monospace',
    pdfFallback: "courier",
  },
  {
    value: "jetbrains-mono",
    label: "JetBrains Mono",
    category: "monospace",
    cssFamily: '"JetBrains Mono", "Courier New", ui-monospace, monospace',
    googleFontSpec: "JetBrains+Mono:ital,wght@0,400;0,700;1,400;1,700",
    pdfFallback: "courier",
  },
  {
    value: "fira-code",
    label: "Fira Code",
    category: "monospace",
    cssFamily: '"Fira Code", "Courier New", ui-monospace, monospace',
    googleFontSpec: "Fira+Code:wght@400;700",
    pdfFallback: "courier",
  },

  // Khmer & Multilingual
  {
    value: "noto-sans-khmer",
    label: "Noto Sans Khmer",
    category: "khmer",
    cssFamily: '"Noto Sans Khmer", "Khmer OS", "Leelawadee UI", sans-serif',
    googleFontSpec: "Noto+Sans+Khmer:wght@400;700",
    pdfFallback: "helvetica",
  },
  {
    value: "kantumruy-pro",
    label: "Kantumruy Pro",
    category: "khmer",
    cssFamily: '"Kantumruy Pro", "Noto Sans Khmer", "Khmer OS", sans-serif',
    googleFontSpec: "Kantumruy+Pro:ital,wght@0,400;0,700;1,400;1,700",
    pdfFallback: "helvetica",
  },
  {
    value: "battambang",
    label: "Battambang",
    category: "khmer",
    cssFamily: '"Battambang", "Noto Sans Khmer", "Khmer OS", serif',
    googleFontSpec: "Battambang:wght@400;700",
    pdfFallback: "helvetica",
  },
] as const;

export const PDF_EDITOR_FONT_OPTIONS_BY_VALUE: Readonly<
  Record<PdfEditorFontFamily, PdfEditorFontOption>
> = Object.fromEntries(
  PDF_EDITOR_FONT_OPTIONS.map((opt) => [opt.value, opt]),
) as Record<PdfEditorFontFamily, PdfEditorFontOption>;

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
