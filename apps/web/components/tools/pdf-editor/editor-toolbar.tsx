"use client";

import React from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Circle,
  Eraser,
  FilePenLine,
  Highlighter,
  ImagePlus,
  MessageSquarePlus,
  Minus,
  MousePointer2,
  PanelLeft,
  PenLine,
  PenTool,
  Redo2,
  Save,
  Square,
  Stamp,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { EditorToolMode } from "./types";

interface EditorToolbarProps {
  activeMode: EditorToolMode;
  onSelectMode: (mode: EditorToolMode) => void;
  onPickImage: () => void;
  onOpenSignature: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onClearPage: () => void;
  pageOverlayCount: number;
  totalOverlayCount: number;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitWidth: () => void;
  currentPage: number;
  pageCount: number;
  onPrevPage: () => void;
  onNextPage: () => void;
  showSidebar: boolean;
  onToggleSidebar: () => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onExport: () => void;
  submitting: boolean;
}

interface ToolButtonDef {
  id: EditorToolMode;
  label: string;
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  showPrimaryLabel?: boolean;
}

const TOOL_GROUPS: { name: string; items: ToolButtonDef[] }[] = [
  {
    name: "Selection & Text",
    items: [
      {
        id: "select",
        label: "Select",
        title: "Select, move, resize items — or double-click PDF text to edit (Esc)",
        icon: MousePointer2,
        showPrimaryLabel: true,
      },
      {
        id: "edit-text",
        label: "Edit Text",
        title: "Click any existing text in the PDF to edit it in-place",
        icon: FilePenLine,
        showPrimaryLabel: true,
      },
      {
        id: "text",
        label: "Add Text",
        title: "Click anywhere on the page to add a new text box",
        icon: Type,
        showPrimaryLabel: true,
      },
    ],
  },
  {
    name: "Markup",
    items: [
      {
        id: "whiteout",
        label: "Whiteout",
        title: "Drag to cover or redact content (white or black fill)",
        icon: Eraser,
      },
      {
        id: "highlight",
        label: "Highlight",
        title: "Drag to highlight text or regions",
        icon: Highlighter,
      },
      {
        id: "underline",
        label: "Underline",
        title: "Drag to draw an underline",
        icon: Underline,
      },
      {
        id: "strikethrough",
        label: "Strike",
        title: "Drag to draw a strikethrough",
        icon: Strikethrough,
      },
    ],
  },
  {
    name: "Shapes & Draw",
    items: [
      { id: "rect", label: "Rect", title: "Drag to draw a rectangle", icon: Square },
      { id: "ellipse", label: "Ellipse", title: "Drag to draw an ellipse or circle", icon: Circle },
      { id: "line", label: "Line", title: "Drag to draw a straight line", icon: Minus },
      { id: "arrow", label: "Arrow", title: "Drag to draw an arrow", icon: ArrowUpRight },
      { id: "freehand", label: "Draw", title: "Freehand pen drawing", icon: PenLine },
    ],
  },
  {
    name: "Insert",
    items: [
      { id: "stamp", label: "Stamp", title: "Click to place a stamp", icon: Stamp },
      { id: "comment", label: "Note", title: "Click to add a sticky note comment", icon: MessageSquarePlus },
    ],
  },
];

export function EditorToolbar({
  activeMode,
  onSelectMode,
  onPickImage,
  onOpenSignature,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onClearPage,
  pageOverlayCount,
  totalOverlayCount,
  zoom,
  onZoomIn,
  onZoomOut,
  onFitWidth,
  currentPage,
  pageCount,
  onPrevPage,
  onNextPage,
  showSidebar,
  onToggleSidebar,
  onExport,
  submitting,
}: EditorToolbarProps) {
  return (
    <div className="flex h-11 shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden border-b border-border bg-card/95 px-3 backdrop-blur-md shadow-2xs">
      {/* Left: Sidebar Toggle + Segmented Tool Groups */}
      <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
        <Button
          type="button"
          variant={showSidebar ? "secondary" : "ghost"}
          size="icon"
          className={cn(
            "h-7 w-7 shrink-0 rounded-lg transition-colors",
            showSidebar && "bg-primary/10 text-primary hover:bg-primary/15",
          )}
          onClick={onToggleSidebar}
          title="Toggle page thumbnails"
        >
          <PanelLeft className="h-3.5 w-3.5" />
        </Button>

        <div className="h-4 w-px shrink-0 bg-border/70" />

        {TOOL_GROUPS.map((group, gIdx) => (
          <React.Fragment key={group.name}>
            {gIdx > 0 && <div className="h-4 w-px shrink-0 bg-border/60" />}
            <div
              role="group"
              aria-label={group.name}
              className="flex shrink-0 items-center gap-0.5 rounded-lg border border-border/60 bg-secondary/50 dark:bg-secondary/40 p-0.5"
            >
              {group.items.map((tool) => {
                const Icon = tool.icon;
                const isActive = activeMode === tool.id;
                return (
                  <Button
                    key={tool.id}
                    type="button"
                    size="sm"
                    variant={isActive ? "default" : "ghost"}
                    title={tool.title}
                    aria-label={tool.label}
                    onClick={() => onSelectMode(tool.id)}
                    className={cn(
                      "h-7 rounded-md text-xs transition-all duration-150",
                      tool.showPrimaryLabel ? "px-2 2xl:px-2.5 gap-1.5" : "w-7 px-0",
                      isActive
                        ? "shadow-xs"
                        : "text-muted-foreground hover:bg-background/80 hover:text-foreground",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    {tool.showPrimaryLabel && (
                      <span className="hidden 2xl:inline whitespace-nowrap">{tool.label}</span>
                    )}
                  </Button>
                );
              })}

              {/* Append Image & Signature buttons into the Insert group */}
              {group.name === "Insert" && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    title="Insert PNG or JPG image"
                    aria-label="Insert image"
                    onClick={onPickImage}
                    className="h-7 w-7 rounded-md px-0 text-muted-foreground hover:bg-background/80 hover:text-foreground transition-all duration-150"
                  >
                    <ImagePlus className="h-3.5 w-3.5 shrink-0 text-primary" />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    title="Draw or type a signature"
                    aria-label="Insert signature"
                    onClick={onOpenSignature}
                    className="h-7 w-7 rounded-md px-0 text-muted-foreground hover:bg-background/80 hover:text-foreground transition-all duration-150"
                  >
                    <PenTool className="h-3.5 w-3.5 shrink-0 text-primary" />
                  </Button>
                </>
              )}
            </div>
          </React.Fragment>
        ))}
      </div>

      {/* Right: History, Page Nav, Zoom, Save PDF */}
      <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
        {/* Undo / Redo / Clear Page */}
        <div className="flex shrink-0 items-center gap-0.5 rounded-lg border border-border/60 bg-secondary/40 p-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-md"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-md"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Shift+Z)"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={onClearPage}
            disabled={pageOverlayCount === 0}
            title="Clear all edits on this page"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* Page Nav */}
        <div className="flex shrink-0 items-center gap-0.5 rounded-lg border border-border/60 bg-background/70 p-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-md"
            disabled={currentPage <= 1}
            onClick={onPrevPage}
            title="Previous page"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <span className="min-w-[42px] text-center text-xs font-medium tabular-nums text-foreground whitespace-nowrap">
            {currentPage} / {pageCount || 1}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-md"
            disabled={currentPage >= pageCount}
            onClick={onNextPage}
            title="Next page"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* Zoom Controls */}
        <div className="flex shrink-0 items-center gap-0.5 rounded-lg border border-border/60 bg-background/70 p-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-md"
            onClick={onZoomOut}
            title="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </Button>
          <button
            type="button"
            onClick={onFitWidth}
            title="Fit page to width"
            className="rounded-md px-1.5 py-1 text-xs font-medium tabular-nums hover:bg-secondary cursor-pointer transition-colors whitespace-nowrap"
          >
            {Math.round(zoom * 100)}%
          </button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-md"
            onClick={onZoomIn}
            title="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 rounded-md px-2 text-xs hidden sm:inline-flex"
            onClick={onFitWidth}
            title="Fit page width"
          >
            Fit
          </Button>
        </div>

        <Button
          type="button"
          size="sm"
          onClick={onExport}
          disabled={submitting}
          className="h-8 shrink-0 gap-1.5 rounded-lg px-3 shadow-xs hover:shadow-sm transition-all whitespace-nowrap"
        >
          <Save className="h-3.5 w-3.5 shrink-0" />
          <span>{submitting ? "Saving..." : "Save PDF"}</span>
          {totalOverlayCount > 0 && !submitting && (
            <Badge
              variant="secondary"
              className="ml-0.5 h-4 min-w-4 px-1 text-[10px] bg-primary-foreground/20 text-primary-foreground"
            >
              {totalOverlayCount}
            </Badge>
          )}
        </Button>
      </div>
    </div>
  );
}
