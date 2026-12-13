"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ArrowRightLeft,
  CornerDownLeft,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { CONVERSION_REGISTRY, TOOL_REGISTRY } from "@ekasaar/shared";
import { DynamicToolIcon } from "@/components/ui/tool-icon";
import { getCategoryStyle } from "@/components/tools/tool-card";
import { cn } from "@/lib/utils";

interface PaletteItem {
  id: string;
  kind: "tool" | "conversion";
  title: string;
  subtitle: string;
  href: string;
  categorySlug: string;
  iconName: string;
  badges: string[];
}

function resolveConversionHref(sourceFormat: string, targetFormat: string): string {
  const directSlug = `${sourceFormat}-to-${targetFormat}`;
  const aliasMap: Record<string, string> = {
    "pdf-to-docx": "pdf-to-word",
    "docx-to-pdf": "word-to-pdf",
    "pdf-to-xlsx": "pdf-to-excel",
    "xlsx-to-pdf": "excel-to-pdf",
    "pdf-to-pptx": "pdf-to-ppt",
    "pptx-to-pdf": "ppt-to-pdf",
  };
  const candidate = aliasMap[directSlug] ?? directSlug;
  if (TOOL_REGISTRY.some((t) => t.slug === candidate)) {
    return `/tools/${candidate}`;
  }
  return "/tools/universal-converter";
}

export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const openPalette = useCallback(() => {
    setQuery("");
    setActiveIndex(0);
    setOpen(true);
  }, []);

  const closePalette = useCallback(() => {
    setOpen(false);
  }, []);

  useEffect(() => {
    window.addEventListener("popstate", closePalette);
    return () => window.removeEventListener("popstate", closePalette);
  }, [closePalette]);

  useEffect(() => {
    function handleGlobalKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((prev) => {
          if (!prev) {
            setQuery("");
            setActiveIndex(0);
          }
          return !prev;
        });
      }
    }
    document.addEventListener("keydown", handleGlobalKeyDown);
    return () => document.removeEventListener("keydown", handleGlobalKeyDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const results = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const normalizedQ = q.replace(/\s*->\s*|\s+to\s+/g, " to ").trim();

    const specialPages: PaletteItem[] = (
      [
        {
          id: "page:workflows",
          kind: "tool",
          title: "Visual Workflow Builder",
          subtitle: "Chain multiple PDF, image, and conversion tools into automated pipelines",
          href: "/workflows",
          categorySlug: "ai",
          iconName: "Workflow",
          badges: ["pipeline", "batch"],
        },
      ] satisfies PaletteItem[]
    ).filter((item) => {
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        "workflows".includes(q) ||
        "pipeline".includes(q)
      );
    });

    const toolMatches: PaletteItem[] = TOOL_REGISTRY.filter((t) => {
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.shortDescription.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        t.inputFormats.some((f) => f.toLowerCase().includes(q)) ||
        t.outputFormats.some((f) => f.toLowerCase().includes(q))
      );
    })
      .slice(0, q ? 10 : 8)
      .map((t) => ({
        id: `tool:${t.slug}`,
        kind: "tool",
        title: t.name,
        subtitle: t.shortDescription,
        href: `/tools/${t.slug}`,
        categorySlug: t.categorySlug,
        iconName: t.icon,
        badges: t.outputFormats.slice(0, 3),
      }));

    const conversionMatches: PaletteItem[] = CONVERSION_REGISTRY.filter((pair) => {
      if (!q) return false;
      const phrase = `${pair.sourceFormat} to ${pair.targetFormat}`;
      const colonPhrase = pair.pairKey.toLowerCase();
      return (
        phrase.includes(normalizedQ) ||
        colonPhrase.includes(q) ||
        pair.sourceFormat.includes(q) ||
        pair.targetFormat.includes(q)
      );
    })
      .slice(0, 6)
      .map((pair) => ({
        id: `conv:${pair.pairKey}`,
        kind: "conversion",
        title: `${pair.sourceFormat.toUpperCase()} to ${pair.targetFormat.toUpperCase()}`,
        subtitle: pair.processingEngine,
        href: resolveConversionHref(pair.sourceFormat, pair.targetFormat),
        categorySlug: "convert",
        iconName: "ArrowRightLeft",
        badges: [pair.sourceFormat, pair.targetFormat],
      }));

    return [...specialPages, ...toolMatches, ...conversionMatches];
  }, [query]);

  const clampedIndex = results.length > 0 ? Math.min(activeIndex, results.length - 1) : 0;

  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(
      `[data-palette-index="${clampedIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [clampedIndex, open]);

  function handleSelect(item: PaletteItem) {
    closePalette();
    router.push(item.href);
  }

  function handleInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      closePalette();
      return;
    }
    if (results.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const chosen = results[clampedIndex];
      if (chosen) handleSelect(chosen);
    }
  }

  return (
    <>
      {/* Navbar Trigger Button */}
      <button
        type="button"
        onClick={openPalette}
        aria-label="Open command palette (Ctrl+K)"
        className="inline-flex h-9 items-center gap-2 rounded-xl border border-border/80 bg-secondary/60 px-2.5 text-xs text-muted-foreground shadow-2xs transition-all hover:border-foreground/25 hover:bg-secondary hover:text-foreground cursor-pointer sm:px-3"
      >
        <Search className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden md:inline whitespace-nowrap">Search tools...</span>
        <kbd className="hidden md:inline-flex items-center gap-0.5 rounded-md border border-border/80 bg-card px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
          Ctrl+K
        </kbd>
      </button>

      {/* Modal */}
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-[11vh] backdrop-blur-xs"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) closePalette();
            }}
          >
            <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-border/80 bg-card/95 shadow-2xl backdrop-blur-xl">
            {/* Search Header */}
            <div className="flex items-center gap-3 border-b border-border/75 px-4 py-3.5">
              <Search className="h-4 w-4 shrink-0 text-primary" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleInputKeyDown}
                placeholder='Search 43 tools or conversions (e.g. "pdf to word", "png to webp", "redact")...'
                aria-label="Search tools and conversions"
                className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none focus:outline-none focus-visible:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setActiveIndex(0);
                    inputRef.current?.focus();
                  }}
                  aria-label="Clear search query"
                  className="rounded-lg p-1 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={closePalette}
                className="rounded-lg border border-border/80 bg-secondary/70 px-2 py-0.5 font-mono text-[10px] font-medium text-muted-foreground hover:text-foreground cursor-pointer"
              >
                ESC
              </button>
            </div>

            {/* Results List */}
            <div ref={listRef} className="max-h-[58vh] overflow-y-auto p-2 space-y-1">
              {results.length === 0 ? (
                <div className="py-12 text-center text-sm text-muted-foreground">
                  No tools or conversion pairs matched &ldquo;{query}&rdquo;.
                </div>
              ) : (
                results.map((item, idx) => {
                  const isActive = idx === clampedIndex;
                  const style = getCategoryStyle(item.categorySlug);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-palette-index={idx}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect(item)}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors cursor-pointer",
                        isActive ? "bg-primary/10 text-foreground" : "hover:bg-secondary/70",
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <div
                          className={cn(
                            "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-black/5 dark:border-white/10",
                            style.iconBg,
                          )}
                        >
                          {item.kind === "conversion" ? (
                            <ArrowRightLeft className="h-4 w-4" />
                          ) : (
                            <DynamicToolIcon name={item.iconName} className="h-4 w-4" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold">{item.title}</span>
                            {item.kind === "conversion" && (
                              <span className="shrink-0 rounded-md bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-cyan-700 dark:text-cyan-400">
                                Convert
                              </span>
                            )}
                          </div>
                          <p className="truncate text-xs text-muted-foreground">{item.subtitle}</p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {item.badges.map((b) => (
                          <span
                            key={b}
                            className="hidden sm:inline-block rounded-md border border-border/60 bg-secondary/75 px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted-foreground"
                          >
                            {b}
                          </span>
                        ))}
                        <ArrowRight
                          className={cn(
                            "h-3.5 w-3.5 transition-transform",
                            isActive ? "translate-x-0.5 text-primary" : "text-muted-foreground/50",
                          )}
                        />
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer Hints */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/75 bg-secondary/35 px-4 py-2 text-[11px] text-muted-foreground">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded border border-border bg-card px-1 py-0.5 font-mono text-[10px]">
                    ↑
                  </kbd>
                  <kbd className="rounded border border-border bg-card px-1 py-0.5 font-mono text-[10px]">
                    ↓
                  </kbd>
                  Navigate
                </span>
                <span className="inline-flex items-center gap-1">
                  <CornerDownLeft className="h-3 w-3" />
                  Open
                </span>
              </div>
              <span className="inline-flex items-center gap-1">
                <Sparkles className="h-3 w-3 text-primary" />
                {TOOL_REGISTRY.length} tools &bull; {CONVERSION_REGISTRY.length} conversions
              </span>
            </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
