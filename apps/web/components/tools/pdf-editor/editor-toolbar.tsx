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
  Maximize2,
  MessageSquarePlus,
  Minimize2,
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
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onExport: () => void;
  submitting: boolean;
}

interface ToolButtonDef {
  id: EditorToolMode;
  label: string;
  title: string;
  icon: React.ComponentType<{ className?: string }>;
}

const TOOL_GROUPS: ToolButtonDef[][] = [
  [
    {
      id: "select",
      label: "Select",
      title: "Select, move, resize items — or double-click PDF text to edit (Esc)",
      icon: MousePointer2,
    },
    {
      id: "edit-text",
      label: "Edit Text",
      title: "Click any existing text in the PDF to edit it in-place",
      icon: FilePenLine,
    },
    {
      id: "text",
      label: "Add Text",
      title: "Click anywhere on the page to add a new text box",
      icon: Type,
    },
  ],
  [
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
  [
    { id: "rect", label: "Rect", title: "Drag to draw a rectangle", icon: Square },
    { id: "ellipse", label: "Ellipse", title: "Drag to draw an ellipse or circle", icon: Circle },
    { id: "line", label: "Line", title: "Drag to draw a straight line", icon: Minus },
    { id: "arrow", label: "Arrow", title: "Drag to draw an arrow", icon: ArrowUpRight },
    { id: "freehand", label: "Draw", title: "Freehand pen drawing", icon: PenLine },
  ],
  [
    { id: "stamp", label: "Stamp", title: "Click to place a stamp", icon: Stamp },
    { id: "comment", label: "Note", title: "Click to add a sticky note comment", icon: MessageSquarePlus },
  ],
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
  isFullscreen,
  onToggleFullscreen,
  onExport,
  submitting,
}: EditorToolbarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card/95 px-3 py-2 backdrop-blur-md shadow-2xs">
      {/* Left: Sidebar Toggle + Tool Groups */}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant={showSidebar ? "secondary" : "ghost"}
          size="icon"
          className={cn(
            "h-8 w-8 rounded-lg transition-colors",
            showSidebar && "bg-primary/10 text-primary hover:bg-primary/15",
          )}
          onClick={onToggleSidebar}
          title="Toggle page thumbnails"
        >
          <PanelLeft className="h-4 w-4" />
        </Button>

        <div className="mx-0.5 h-5 w-px bg-border/70" />

        {TOOL_GROUPS.map((group, gIdx) => (
          <div
            key={gIdx}
            className="flex items-center gap-0.5 rounded-xl border border-border/60 bg-secondary/50 dark:bg-secondary/40 p-0.5"
          >
            {group.map((tool) => {
              const Icon = tool.icon;
              const isActive = activeMode === tool.id;
              return (
                <Button
                  key={tool.id}
                  type="button"
                  size="sm"
                  variant={isActive ? "default" : "ghost"}
                  title={tool.title}
                  onClick={() => onSelectMode(tool.id)}
                  className={cn(
                    "h-7 rounded-lg px-2 text-xs gap-1.5 transition-all duration-150",
                    isActive
                      ? "shadow-xs"
                      : "text-muted-foreground hover:bg-background/80 hover:text-foreground",
                  )}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden xl:inline">{tool.label}</span>
                </Button>
              );
            })}
          </div>
        ))}

        {/* Insert Image & Signature */}
        <div className="flex items-center gap-0.5 rounded-xl border border-border/60 bg-secondary/50 dark:bg-secondary/40 p-0.5">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            title="Insert PNG or JPG image"
            onClick={onPickImage}
            className="h-7 rounded-lg px-2 text-xs gap-1.5 text-muted-foreground hover:bg-background/80 hover:text-foreground transition-all duration-150"
          >
            <ImagePlus className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span className="hidden xl:inline">Image</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            title="Draw or type a signature"
            onClick={onOpenSignature}
            className="h-7 rounded-lg px-2 text-xs gap-1.5 text-muted-foreground hover:bg-background/80 hover:text-foreground transition-all duration-150"
          >
            <PenTool className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span className="hidden xl:inline">Sign</span>
          </Button>
        </div>
      </div>

      {/* Right: History, Page Nav, Zoom, Export */}
      <div className="flex flex-wrap items-center gap-1.5">
        {/* Undo / Redo / Clear Page */}
        <div className="flex items-center gap-0.5 rounded-xl border border-border/60 bg-secondary/40 p-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-lg"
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
            className="h-7 w-7 rounded-lg"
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
            className="h-7 w-7 rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={onClearPage}
            disabled={pageOverlayCount === 0}
            title="Clear all edits on this page"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* Page Nav */}
        <div className="flex items-center gap-0.5 rounded-xl border border-border/60 bg-background/70 p-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-lg"
            disabled={currentPage <= 1}
            onClick={onPrevPage}
            title="Previous page"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <span className="min-w-[46px] text-center text-xs font-medium tabular-nums text-foreground">
            {currentPage} / {pageCount || 1}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-lg"
            disabled={currentPage >= pageCount}
            onClick={onNextPage}
            title="Next page"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-0.5 rounded-xl border border-border/60 bg-background/70 p-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-lg"
            onClick={onZoomOut}
            title="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </Button>
          <button
            type="button"
            onClick={onFitWidth}
            title="Fit page to width"
            className="rounded-md px-1.5 py-1 text-xs font-medium tabular-nums hover:bg-secondary cursor-pointer transition-colors"
          >
            {Math.round(zoom * 100)}%
          </button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-lg"
            onClick={onZoomIn}
            title="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 rounded-lg px-2 text-xs hidden md:inline-flex"
            onClick={onFitWidth}
            title="Fit page width"
          >
            Fit
          </Button>
        </div>

        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-8 w-8 rounded-lg"
          onClick={onToggleFullscreen}
          title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
        >
          {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </Button>

        <Button
          type="button"
          size="sm"
          onClick={onExport}
          disabled={submitting}
          className="h-8 gap-1.5 rounded-lg px-3.5 shadow-xs hover:shadow-sm transition-all"
        >
          <Save className="h-3.5 w-3.5" />
          <span>{submitting ? "Saving..." : "Save & Download PDF"}</span>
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
