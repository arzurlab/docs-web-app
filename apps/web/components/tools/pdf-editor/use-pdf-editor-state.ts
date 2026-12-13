"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_TOOL_STYLES,
  type EditorOverlayItem,
  type EditorToolMode,
  type ToolStyleDefaults,
} from "./types";

const MAX_HISTORY = 60;

export function createOverlayId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function usePdfEditorState() {
  const [overlays, setOverlays] = useState<EditorOverlayItem[]>([]);
  const [past, setPast] = useState<EditorOverlayItem[][]>([]);
  const [future, setFuture] = useState<EditorOverlayItem[][]>([]);

  const [activeMode, setActiveMode] = useState<EditorToolMode>("select");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [styleDefaults, setStyleDefaults] = useState<ToolStyleDefaults>(DEFAULT_TOOL_STYLES);

  // Snapshot captured before a continuous drag/resize gesture so the whole gesture is 1 undo step
  const interactionSnapshotRef = useRef<EditorOverlayItem[] | null>(null);
  const clipboardRef = useRef<EditorOverlayItem | null>(null);
  const overlaysRef = useRef<EditorOverlayItem[]>(overlays);
  useEffect(() => {
    overlaysRef.current = overlays;
  }, [overlays]);

  const pushHistory = useCallback((snapshot: EditorOverlayItem[]) => {
    setPast((prev) => {
      const next = [...prev, snapshot];
      return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
    });
    setFuture([]);
  }, []);

  const addOverlay = useCallback(
    (item: EditorOverlayItem, opts?: { select?: boolean; edit?: boolean }) => {
      pushHistory(overlaysRef.current);
      setOverlays((prev) => [...prev, item]);
      if (opts?.select !== false) {
        setSelectedId(item.id);
      }
      if (opts?.edit) {
        setEditingId(item.id);
      }
    },
    [pushHistory],
  );

  const updateOverlay = useCallback(
    (id: string, patch: Partial<EditorOverlayItem>, opts?: { recordHistory?: boolean }) => {
      if (opts?.recordHistory !== false) {
        pushHistory(overlaysRef.current);
      }
      setOverlays((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      );
    },
    [pushHistory],
  );

  const updateOverlayLive = useCallback((id: string, patch: Partial<EditorOverlayItem>) => {
    setOverlays((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  }, []);

  const beginInteraction = useCallback(() => {
    interactionSnapshotRef.current = overlaysRef.current.map((item) => ({ ...item }));
  }, []);

  const commitInteraction = useCallback(
    (changed: boolean) => {
      const snap = interactionSnapshotRef.current;
      interactionSnapshotRef.current = null;
      if (changed && snap) {
        pushHistory(snap);
      }
    },
    [pushHistory],
  );

  const deleteOverlay = useCallback(
    (id: string, opts?: { recordHistory?: boolean }) => {
      if (opts?.recordHistory !== false) {
        pushHistory(overlaysRef.current);
      }
      setOverlays((prev) => prev.filter((item) => item.id !== id));
      setSelectedId((cur) => (cur === id ? null : cur));
      setEditingId((cur) => (cur === id ? null : cur));
    },
    [pushHistory],
  );

  const duplicateOverlay = useCallback(
    (id: string) => {
      const target = overlaysRef.current.find((item) => item.id === id);
      if (!target) return;
      const offset = 14;
      const clone: EditorOverlayItem = {
        ...target,
        id: createOverlayId(target.type),
        x: target.x + offset,
        y: target.y + offset,
        ...(typeof target.x2 === "number" ? { x2: target.x2 + offset } : {}),
        ...(typeof target.y2 === "number" ? { y2: target.y2 + offset } : {}),
        ...(target.points
          ? { points: target.points.map((p) => ({ x: p.x + offset, y: p.y + offset })) }
          : {}),
      };
      pushHistory(overlaysRef.current);
      setOverlays((prev) => [...prev, clone]);
      setSelectedId(clone.id);
      setEditingId(null);
    },
    [pushHistory],
  );

  const clearPage = useCallback(
    (pageNumber: number) => {
      const hasAny = overlaysRef.current.some((item) => item.page === pageNumber);
      if (!hasAny) return;
      pushHistory(overlaysRef.current);
      setOverlays((prev) => prev.filter((item) => item.page !== pageNumber));
      setSelectedId(null);
      setEditingId(null);
    },
    [pushHistory],
  );

  const copySelected = useCallback((): boolean => {
    if (!selectedId) return false;
    const target = overlaysRef.current.find((item) => item.id === selectedId);
    if (!target) return false;
    clipboardRef.current = {
      ...target,
      ...(target.points ? { points: target.points.map((p) => ({ ...p })) } : {}),
      ...(target.maskRect ? { maskRect: { ...target.maskRect } } : {}),
    };
    return true;
  }, [selectedId]);

  const pasteClipboard = useCallback(
    (targetPage?: number): boolean => {
      const source = clipboardRef.current;
      if (!source) return false;
      const offset = 14;
      const clone: EditorOverlayItem = {
        ...source,
        id: createOverlayId(source.type),
        page: targetPage ?? source.page,
        x: source.x + offset,
        y: source.y + offset,
        ...(typeof source.x2 === "number" ? { x2: source.x2 + offset } : {}),
        ...(typeof source.y2 === "number" ? { y2: source.y2 + offset } : {}),
        ...(source.points
          ? { points: source.points.map((p) => ({ x: p.x + offset, y: p.y + offset })) }
          : {}),
        ...(source.maskRect ? { maskRect: { ...source.maskRect } } : {}),
      };
      clipboardRef.current = clone;
      pushHistory(overlaysRef.current);
      setOverlays((prev) => [...prev, clone]);
      setSelectedId(clone.id);
      setEditingId(null);
      return true;
    },
    [pushHistory],
  );

  const nudgeOverlay = useCallback(
    (id: string, dx: number, dy: number) => {
      const target = overlaysRef.current.find((item) => item.id === id);
      if (!target) return;
      pushHistory(overlaysRef.current);
      setOverlays((prev) =>
        prev.map((item) => {
          if (item.id !== id) return item;
          return {
            ...item,
            x: Math.max(0, Math.round((item.x + dx) * 10) / 10),
            y: Math.max(0, Math.round((item.y + dy) * 10) / 10),
            ...(typeof item.x2 === "number"
              ? { x2: Math.max(0, Math.round((item.x2 + dx) * 10) / 10) }
              : {}),
            ...(typeof item.y2 === "number"
              ? { y2: Math.max(0, Math.round((item.y2 + dy) * 10) / 10) }
              : {}),
            ...(item.points
              ? {
                  points: item.points.map((p) => ({
                    x: Math.max(0, Math.round((p.x + dx) * 10) / 10),
                    y: Math.max(0, Math.round((p.y + dy) * 10) / 10),
                  })),
                }
              : {}),
          };
        }),
      );
    },
    [pushHistory],
  );

  const undo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previous = prevPast[prevPast.length - 1]!;
      setFuture((prevFuture) => [...prevFuture, overlaysRef.current]);
      setOverlays(previous);
      setEditingId(null);
      setSelectedId((cur) => (cur && previous.some((o) => o.id === cur) ? cur : null));
      return prevPast.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const next = prevFuture[prevFuture.length - 1]!;
      setPast((prevPast) => [...prevPast, overlaysRef.current]);
      setOverlays(next);
      setEditingId(null);
      setSelectedId((cur) => (cur && next.some((o) => o.id === cur) ? cur : null));
      return prevFuture.slice(0, -1);
    });
  }, []);

  const resetAll = useCallback(() => {
    setOverlays([]);
    setPast([]);
    setFuture([]);
    setSelectedId(null);
    setEditingId(null);
    setActiveMode("select");
  }, []);

  const updateStyleDefaults = useCallback((patch: Partial<ToolStyleDefaults>) => {
    setStyleDefaults((prev) => ({ ...prev, ...patch }));
  }, []);

  const selectedItem = selectedId
    ? overlays.find((item) => item.id === selectedId) ?? null
    : null;

  return {
    overlays,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    activeMode,
    setActiveMode,
    selectedId,
    setSelectedId,
    selectedItem,
    editingId,
    setEditingId,
    styleDefaults,
    updateStyleDefaults,
    addOverlay,
    updateOverlay,
    updateOverlayLive,
    beginInteraction,
    commitInteraction,
    deleteOverlay,
    duplicateOverlay,
    copySelected,
    pasteClipboard,
    nudgeOverlay,
    clearPage,
    undo,
    redo,
    resetAll,
  };
}
