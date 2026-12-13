"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Layers, RotateCcw, Search, SearchX, X } from "lucide-react";
import { TOOL_CATEGORIES, TOOL_REGISTRY, type ToolDefinition } from "@ekasaar/shared";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/primitives";
import { ToolCard, getCategoryStyle } from "@/components/tools/tool-card";
import { cn } from "@/lib/utils";

type RuntimeTool = ToolDefinition & { isEnabled?: boolean; guestEnabled?: boolean };

function ToolsDirectoryContent() {
  const searchParams = useSearchParams();
  const urlGroup = searchParams.get("group") ?? "all";

  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [prevUrlGroup, setPrevUrlGroup] = useState(urlGroup);
  if (urlGroup !== prevUrlGroup) {
    setPrevUrlGroup(urlGroup);
    setSelectedGroup(null);
  }
  const group = selectedGroup ?? urlGroup;
  const setGroup = (g: string) => setSelectedGroup(g);

  const [query, setQuery] = useState("");
  const [tools, setTools] = useState<RuntimeTool[]>(TOOL_REGISTRY);

  useEffect(() => {
    fetch("/api/tools")
      .then((r) => r.json())
      .then((json) => {
        if (json?.ok && Array.isArray(json.data.tools)) {
          setTools(json.data.tools);
        }
      })
      .catch(() => undefined);
  }, []);

  const enabledTools = useMemo(() => tools.filter((t) => t.isEnabled !== false), [tools]);

  const counts = useMemo(() => {
    const map: Record<string, number> = {
      all: enabledTools.length,
      pdf: 0,
    };
    for (const t of enabledTools) {
      if (t.categorySlug.startsWith("pdf-")) {
        map.pdf = (map.pdf ?? 0) + 1;
      }
      map[t.categorySlug] = (map[t.categorySlug] ?? 0) + 1;
    }
    return map;
  }, [enabledTools]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enabledTools.filter((t) => {
      if (group === "pdf") {
        if (!t.categorySlug.startsWith("pdf-")) return false;
      } else if (group === "convert") {
        if (t.categorySlug !== "convert" && t.categorySlug !== "pdf-convert") return false;
      } else if (group !== "all" && t.categorySlug !== group) {
        return false;
      }

      if (q) {
        return (
          t.name.toLowerCase().includes(q) ||
          t.shortDescription.toLowerCase().includes(q) ||
          t.inputFormats.some((f) => f.includes(q)) ||
          t.outputFormats.some((f) => f.includes(q))
        );
      }
      return true;
    });
  }, [enabledTools, group, query]);

  function handleResetFilters() {
    setQuery("");
    setGroup("all");
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 space-y-7">
      {/* Sleek Glassmorphic Directory Header */}
      <section className="relative overflow-hidden rounded-2xl border border-border/80 bg-card/85 p-6 shadow-xs backdrop-blur-md sm:p-8 dark:border-border/70 dark:bg-card/75">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-primary/10 blur-3xl dark:bg-primary/15"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-violet-500/8 blur-3xl dark:bg-violet-500/12"
        />

        <div className="relative z-10 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-2.5">
            <div className="inline-flex items-center gap-2 rounded-full border border-border/70 bg-secondary/70 px-3 py-1 text-xs font-medium text-muted-foreground backdrop-blur-xs">
              <Layers className="h-3.5 w-3.5 text-primary" />
              <span>EKASAAR Productivity Suite</span>
              <span className="h-1 w-1 rounded-full bg-border" aria-hidden="true" />
              <span className="font-semibold tabular-nums text-foreground">
                {filtered.length} of {enabledTools.length} tools
              </span>
            </div>

            <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              All Document &amp; AI Tools
            </h1>
            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
              Fast, privacy-first processing tools ready immediately in Guest Mode or your
              AngkorGate workspace.
            </p>
          </div>

          <div className="relative w-full lg:w-96 shrink-0">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Filter tools by name or format"
              placeholder="Filter by name or format (.pdf, .docx, .webp)..."
              className="h-11 rounded-xl border-border/80 bg-background/85 pl-10 pr-10 shadow-xs backdrop-blur-xs transition-colors focus-visible:bg-background"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search query"
                onClick={() => setQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Category Filter Pills with Counts & Color Dots */}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Tool categories">
        <button
          type="button"
          aria-pressed={group === "all"}
          onClick={() => setGroup("all")}
          className={cn(
            "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 cursor-pointer hover:-translate-y-0.5",
            group === "all"
              ? "border-primary bg-primary text-primary-foreground shadow-sm"
              : "border-border/80 bg-card/85 text-muted-foreground hover:border-foreground/25 hover:bg-card hover:text-foreground",
          )}
        >
          <span>All Tools</span>
          <span
            className={cn(
              "rounded-full px-1.5 py-0.5 text-[10px] tabular-nums",
              group === "all" ? "bg-white/20 text-white" : "bg-secondary text-muted-foreground",
            )}
          >
            {counts.all}
          </span>
        </button>

        <button
          type="button"
          aria-pressed={group === "pdf"}
          onClick={() => setGroup("pdf")}
          className={cn(
            "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 cursor-pointer hover:-translate-y-0.5",
            group === "pdf"
              ? "border-rose-600 bg-rose-600 text-white shadow-sm"
              : "border-border/80 bg-card/85 text-muted-foreground hover:border-foreground/25 hover:bg-card hover:text-foreground",
          )}
        >
          <span
            className={cn("h-2 w-2 rounded-full", group === "pdf" ? "bg-white" : "bg-rose-500")}
          />
          <span>All PDF Suite</span>
          <span
            className={cn(
              "rounded-full px-1.5 py-0.5 text-[10px] tabular-nums",
              group === "pdf" ? "bg-white/20 text-white" : "bg-secondary text-muted-foreground",
            )}
          >
            {counts.pdf}
          </span>
        </button>

        {TOOL_CATEGORIES.map((cat) => {
          const style = getCategoryStyle(cat.slug);
          const active = group === cat.slug;
          const count =
            cat.slug === "convert"
              ? (counts.convert ?? 0) + (counts["pdf-convert"] ?? 0)
              : (counts[cat.slug] ?? 0);
          return (
            <button
              key={cat.slug}
              type="button"
              aria-pressed={active}
              onClick={() => setGroup(cat.slug)}
              className={cn(
                "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 cursor-pointer hover:-translate-y-0.5",
                active
                  ? cn(style.pillActive, "shadow-sm")
                  : "border-border/80 bg-card/85 text-muted-foreground hover:border-foreground/25 hover:bg-card hover:text-foreground",
              )}
            >
              <span
                className={cn("h-2 w-2 rounded-full", active ? "bg-white" : style.dotBg)}
              />
              <span>{cat.name}</span>
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] tabular-nums",
                  active ? "bg-white/20 text-white" : "bg-secondary text-muted-foreground",
                )}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {filtered.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((tool) => (
            <ToolCard key={tool.slug} tool={tool} />
          ))}
        </div>
      ) : (
        <Card className="flex flex-col items-center justify-center rounded-2xl border-dashed border-border/80 bg-card/60 py-16 text-center backdrop-blur-xs">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-border/70 bg-secondary/70 text-muted-foreground">
            <SearchX className="h-5 w-5" />
          </div>
          <p className="text-base font-semibold text-foreground">No matching tools found</p>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            {query.trim()
              ? `No tools matched "${query.trim()}" in the current category.`
              : "No enabled tools are currently available in this category."}
          </p>
          <Button variant="outline" size="sm" className="mt-5 rounded-xl" onClick={handleResetFilters}>
            <RotateCcw className="h-3.5 w-3.5" />
            Reset filters
          </Button>
        </Card>
      )}
    </div>
  );
}

export default function AllToolsPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 space-y-7">
          <div className="h-36 w-full animate-pulse rounded-2xl border border-border/60 bg-card/70" />
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="h-8 w-28 animate-pulse rounded-full bg-secondary/80" />
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div
                key={idx}
                className="h-48 animate-pulse rounded-2xl border border-border/60 bg-card/60"
              />
            ))}
          </div>
        </div>
      }
    >
      <ToolsDirectoryContent />
    </Suspense>
  );
}
