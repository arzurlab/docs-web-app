"use client";

import {
  PDF_EDITOR_FONT_OPTIONS_BY_VALUE,
  type PdfEditorFontFamily,
} from "@ekasaar/shared";

const loadedGoogleFonts = new Set<string>();

/**
 * Lazily injects a Google Fonts stylesheet `<link>` into `document.head` for the
 * requested PDF editor font family so it renders accurately in the live canvas preview.
 * Standard PDF / system fonts without a `googleFontSpec` are no-ops.
 */
export function ensureEditorFontLoaded(family?: PdfEditorFontFamily): void {
  if (!family || typeof document === "undefined") return;
  const option = PDF_EDITOR_FONT_OPTIONS_BY_VALUE[family];
  if (!option?.googleFontSpec) return;
  if (loadedGoogleFonts.has(family)) return;

  const existing = document.head.querySelector<HTMLLinkElement>(
    `link[data-ekasaar-font="${family}"]`,
  );
  if (existing) {
    loadedGoogleFonts.add(family);
    return;
  }

  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = `https://fonts.googleapis.com/css2?family=${option.googleFontSpec}&display=swap`;
  link.dataset.ekasaarFont = family;
  document.head.appendChild(link);
  loadedGoogleFonts.add(family);
}
