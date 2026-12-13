"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Lock, Star } from "lucide-react";
import { toast } from "sonner";
import type { ToolCategorySlug, ToolDefinition } from "@ekasaar/shared";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { DynamicToolIcon } from "@/components/ui/tool-icon";
import { useSessionStore } from "@/hooks/use-session-store";
import { cn } from "@/lib/utils";

export interface CategoryStyle {
  iconBg: string;
  iconHoverBg: string;
  cardHoverBorder: string;
  titleHoverText: string;
  arrowText: string;
  dotBg: string;
  pillActive: string;
  headerText: string;
  glowGradient: string;
  accentBar: string;
  cardHoverShadow: string;
}

export const CATEGORY_STYLES: Record<ToolCategorySlug, CategoryStyle> = {
  "pdf-organize": {
    iconBg: "bg-rose-500/12 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400",
    iconHoverBg: "group-hover:bg-rose-500 group-hover:text-white",
    cardHoverBorder: "hover:border-rose-500/45 dark:hover:border-rose-400/40",
    titleHoverText: "group-hover:text-rose-600 dark:group-hover:text-rose-400",
    arrowText: "text-rose-600 dark:text-rose-400",
    dotBg: "bg-rose-500",
    pillActive: "bg-rose-600 text-white border-rose-600 hover:bg-rose-600/90",
    headerText: "text-rose-600 dark:text-rose-400",
    glowGradient: "from-rose-500/12 via-rose-500/4 to-transparent dark:from-rose-500/16 dark:via-rose-500/5",
    accentBar: "bg-rose-500",
    cardHoverShadow: "hover:shadow-rose-500/10 dark:hover:shadow-rose-500/15",
  },
  "pdf-edit": {
    iconBg: "bg-violet-500/12 text-violet-600 dark:bg-violet-500/15 dark:text-violet-400",
    iconHoverBg: "group-hover:bg-violet-500 group-hover:text-white",
    cardHoverBorder: "hover:border-violet-500/45 dark:hover:border-violet-400/40",
    titleHoverText: "group-hover:text-violet-600 dark:group-hover:text-violet-400",
    arrowText: "text-violet-600 dark:text-violet-400",
    dotBg: "bg-violet-500",
    pillActive: "bg-violet-600 text-white border-violet-600 hover:bg-violet-600/90",
    headerText: "text-violet-600 dark:text-violet-400",
    glowGradient: "from-violet-500/12 via-violet-500/4 to-transparent dark:from-violet-500/16 dark:via-violet-500/5",
    accentBar: "bg-violet-500",
    cardHoverShadow: "hover:shadow-violet-500/10 dark:hover:shadow-violet-500/15",
  },
  "pdf-convert": {
    iconBg: "bg-sky-500/12 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400",
    iconHoverBg: "group-hover:bg-sky-500 group-hover:text-white",
    cardHoverBorder: "hover:border-sky-500/45 dark:hover:border-sky-400/40",
    titleHoverText: "group-hover:text-sky-600 dark:group-hover:text-sky-400",
    arrowText: "text-sky-600 dark:text-sky-400",
    dotBg: "bg-sky-500",
    pillActive: "bg-sky-600 text-white border-sky-600 hover:bg-sky-600/90",
    headerText: "text-sky-600 dark:text-sky-400",
    glowGradient: "from-sky-500/12 via-sky-500/4 to-transparent dark:from-sky-500/16 dark:via-sky-500/5",
    accentBar: "bg-sky-500",
    cardHoverShadow: "hover:shadow-sky-500/10 dark:hover:shadow-sky-500/15",
  },
  "pdf-security": {
    iconBg: "bg-amber-500/12 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400",
    iconHoverBg: "group-hover:bg-amber-500 group-hover:text-white",
    cardHoverBorder: "hover:border-amber-500/45 dark:hover:border-amber-400/40",
    titleHoverText: "group-hover:text-amber-600 dark:group-hover:text-amber-400",
    arrowText: "text-amber-600 dark:text-amber-400",
    dotBg: "bg-amber-500",
    pillActive: "bg-amber-600 text-white border-amber-600 hover:bg-amber-600/90",
    headerText: "text-amber-600 dark:text-amber-400",
    glowGradient: "from-amber-500/12 via-amber-500/4 to-transparent dark:from-amber-500/16 dark:via-amber-500/5",
    accentBar: "bg-amber-500",
    cardHoverShadow: "hover:shadow-amber-500/10 dark:hover:shadow-amber-500/15",
  },
  "pdf-optimize": {
    iconBg: "bg-emerald-500/12 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400",
    iconHoverBg: "group-hover:bg-emerald-500 group-hover:text-white",
    cardHoverBorder: "hover:border-emerald-500/45 dark:hover:border-emerald-400/40",
    titleHoverText: "group-hover:text-emerald-600 dark:group-hover:text-emerald-400",
    arrowText: "text-emerald-600 dark:text-emerald-400",
    dotBg: "bg-emerald-500",
    pillActive: "bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-600/90",
    headerText: "text-emerald-600 dark:text-emerald-400",
    glowGradient: "from-emerald-500/12 via-emerald-500/4 to-transparent dark:from-emerald-500/16 dark:via-emerald-500/5",
    accentBar: "bg-emerald-500",
    cardHoverShadow: "hover:shadow-emerald-500/10 dark:hover:shadow-emerald-500/15",
  },
  convert: {
    iconBg: "bg-cyan-500/12 text-cyan-600 dark:bg-cyan-500/15 dark:text-cyan-400",
    iconHoverBg: "group-hover:bg-cyan-500 group-hover:text-white",
    cardHoverBorder: "hover:border-cyan-500/45 dark:hover:border-cyan-400/40",
    titleHoverText: "group-hover:text-cyan-600 dark:group-hover:text-cyan-400",
    arrowText: "text-cyan-600 dark:text-cyan-400",
    dotBg: "bg-cyan-500",
    pillActive: "bg-cyan-600 text-white border-cyan-600 hover:bg-cyan-600/90",
    headerText: "text-cyan-600 dark:text-cyan-400",
    glowGradient: "from-cyan-500/12 via-cyan-500/4 to-transparent dark:from-cyan-500/16 dark:via-cyan-500/5",
    accentBar: "bg-cyan-500",
    cardHoverShadow: "hover:shadow-cyan-500/10 dark:hover:shadow-cyan-500/15",
  },
  images: {
    iconBg: "bg-fuchsia-500/12 text-fuchsia-600 dark:bg-fuchsia-500/15 dark:text-fuchsia-400",
    iconHoverBg: "group-hover:bg-fuchsia-500 group-hover:text-white",
    cardHoverBorder: "hover:border-fuchsia-500/45 dark:hover:border-fuchsia-400/40",
    titleHoverText: "group-hover:text-fuchsia-600 dark:group-hover:text-fuchsia-400",
    arrowText: "text-fuchsia-600 dark:text-fuchsia-400",
    dotBg: "bg-fuchsia-500",
    pillActive: "bg-fuchsia-600 text-white border-fuchsia-600 hover:bg-fuchsia-600/90",
    headerText: "text-fuchsia-600 dark:text-fuchsia-400",
    glowGradient: "from-fuchsia-500/12 via-fuchsia-500/4 to-transparent dark:from-fuchsia-500/16 dark:via-fuchsia-500/5",
    accentBar: "bg-fuchsia-500",
    cardHoverShadow: "hover:shadow-fuchsia-500/10 dark:hover:shadow-fuchsia-500/15",
  },
  ai: {
    iconBg: "bg-purple-500/12 text-purple-600 dark:bg-purple-500/15 dark:text-purple-400",
    iconHoverBg: "group-hover:bg-purple-500 group-hover:text-white",
    cardHoverBorder: "hover:border-purple-500/45 dark:hover:border-purple-400/40",
    titleHoverText: "group-hover:text-purple-600 dark:group-hover:text-purple-400",
    arrowText: "text-purple-600 dark:text-purple-400",
    dotBg: "bg-purple-500",
    pillActive: "bg-purple-600 text-white border-purple-600 hover:bg-purple-600/90",
    headerText: "text-purple-600 dark:text-purple-400",
    glowGradient: "from-purple-500/12 via-purple-500/4 to-transparent dark:from-purple-500/16 dark:via-purple-500/5",
    accentBar: "bg-purple-500",
    cardHoverShadow: "hover:shadow-purple-500/10 dark:hover:shadow-purple-500/15",
  },
  ocr: {
    iconBg: "bg-lime-500/15 text-lime-700 dark:bg-lime-500/15 dark:text-lime-400",
    iconHoverBg: "group-hover:bg-lime-600 group-hover:text-white",
    cardHoverBorder: "hover:border-lime-500/45 dark:hover:border-lime-400/40",
    titleHoverText: "group-hover:text-lime-700 dark:group-hover:text-lime-400",
    arrowText: "text-lime-700 dark:text-lime-400",
    dotBg: "bg-lime-500",
    pillActive: "bg-lime-600 text-white border-lime-600 hover:bg-lime-600/90",
    headerText: "text-lime-700 dark:text-lime-400",
    glowGradient: "from-lime-500/12 via-lime-500/4 to-transparent dark:from-lime-500/16 dark:via-lime-500/5",
    accentBar: "bg-lime-500",
    cardHoverShadow: "hover:shadow-lime-500/10 dark:hover:shadow-lime-500/15",
  },
};

export function getCategoryStyle(categorySlug: string): CategoryStyle {
  return (
    CATEGORY_STYLES[categorySlug as ToolCategorySlug] ?? CATEGORY_STYLES["pdf-convert"]
  );
}

export function ToolCard({
  tool,
}: {
  tool: ToolDefinition & { isEnabled?: boolean; guestEnabled?: boolean };
}) {
  const { isAuthenticated, favoriteToolSlugs, toggleFavoriteToolLocal } = useSessionStore();
  const isFav = favoriteToolSlugs.includes(tool.slug);
  const guestAllowed = tool.accessLevel === "PUBLIC_GUEST" && tool.guestEnabled !== false;
  const style = getCategoryStyle(tool.categorySlug);

  async function handleToggleFavorite(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!isAuthenticated) {
      toast.info("Sign in with AngkorGate to save favorite tools.");
      return;
    }
    toggleFavoriteToolLocal(tool.slug);
    try {
      await fetch("/api/favorites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolSlug: tool.slug }),
      });
    } catch {
      toggleFavoriteToolLocal(tool.slug);
    }
  }

  return (
    <Link
      href={`/tools/${tool.slug}`}
      className="group block h-full rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      <Card
        className={cn(
          "relative flex h-full flex-col justify-between overflow-hidden rounded-2xl border border-border/80 bg-card/90 p-5 shadow-xs backdrop-blur-sm transition-all duration-300 ease-out hover:-translate-y-1 hover:bg-card hover:shadow-lg dark:border-border/70 dark:bg-card/80 dark:hover:bg-card/95",
          style.cardHoverBorder,
          style.cardHoverShadow,
        )}
      >
        {/* Subtle category-colored ambient glow and top hairline on hover */}
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b opacity-0 transition-opacity duration-300 group-hover:opacity-100",
            style.glowGradient,
          )}
        />
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-x-0 top-0 h-[2px] origin-left scale-x-0 opacity-0 transition-all duration-300 ease-out group-hover:scale-x-100 group-hover:opacity-90",
            style.accentBar,
          )}
        />

        <div className="relative z-10">
          <div className="mb-3.5 flex items-start justify-between gap-2">
            <div
              className={cn(
                "flex h-11 w-11 items-center justify-center rounded-xl border border-black/5 shadow-xs transition-all duration-300 group-hover:scale-105 group-hover:shadow-sm dark:border-white/10",
                style.iconBg,
                style.iconHoverBg,
              )}
            >
              <DynamicToolIcon name={tool.icon} className="h-5 w-5 transition-transform duration-300 group-hover:scale-105" />
            </div>

            <div className="flex items-center gap-1.5">
              {!guestAllowed && (
                <Badge variant="warning" className="gap-1 px-2 py-0.5 text-[10px] font-medium">
                  <Lock className="h-2.5 w-2.5" />
                  Account
                </Badge>
              )}
              <button
                type="button"
                onClick={handleToggleFavorite}
                aria-label="Toggle favorite tool"
                aria-pressed={isFav}
                className={cn(
                  "rounded-lg p-1.5 text-muted-foreground transition-all duration-200 hover:scale-105 hover:bg-secondary/90 hover:text-amber-500 cursor-pointer",
                  !isFav && "opacity-45 group-hover:opacity-100",
                )}
              >
                <Star
                  className={cn(
                    "h-4 w-4 transition-transform duration-200",
                    isFav && "fill-amber-400 text-amber-400",
                  )}
                />
              </button>
            </div>
          </div>

          <h3
            className={cn(
              "text-[15px] font-semibold tracking-tight text-foreground transition-colors duration-200",
              style.titleHoverText,
            )}
          >
            {tool.name}
          </h3>
          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {tool.shortDescription}
          </p>
        </div>

        <div className="relative z-10 mt-5 flex items-center justify-between border-t border-border/55 pt-3.5">
          <div className="flex flex-wrap gap-1.5">
            {tool.outputFormats.slice(0, 3).map((fmt) => (
              <span
                key={fmt}
                className="rounded-md border border-border/60 bg-secondary/75 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-muted-foreground transition-colors duration-200 group-hover:border-border group-hover:text-foreground/80"
              >
                {fmt}
              </span>
            ))}
          </div>
          <span
            className={cn(
              "inline-flex items-center gap-1 text-xs font-semibold opacity-75 transition-all duration-200 group-hover:opacity-100",
              style.arrowText,
            )}
          >
            Open
            <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-1" />
          </span>
        </div>
      </Card>
    </Link>
  );
}
