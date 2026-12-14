"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

type Edge = "left" | "right";

interface ResizablePanelProps {
  /** localStorage key for persisting width */
  storageKey: string;
  defaultWidth: number;
  minWidth?: number;
  maxWidth?: number;
  /** Which edge the resize handle sits on */
  edge: Edge;
  className?: string;
  children: ReactNode;
  /** Extra props forwarded to the outer aside */
  "aria-label"?: string;
}

function loadWidth(key: string, fallback: number): number {
  try {
    const v = localStorage.getItem(key);
    if (v) return Math.max(0, Number(v));
  } catch {}
  return fallback;
}

export function ResizablePanel({
  storageKey,
  defaultWidth,
  minWidth = 180,
  maxWidth = 480,
  edge,
  className = "",
  children,
  "aria-label": ariaLabel,
}: ResizablePanelProps) {
  const [width, setWidth] = useState(() => loadWidth(storageKey, defaultWidth));
  const dragging = useRef(false);
  const startX = useRef(0);
  const startW = useRef(0);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      dragging.current = true;
      startX.current = e.clientX;
      startW.current = width;
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    },
    [width],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!dragging.current) return;
      const delta = e.clientX - startX.current;
      const raw = edge === "right" ? startW.current - delta : startW.current + delta;
      setWidth(Math.min(maxWidth, Math.max(minWidth, raw)));
    },
    [edge, minWidth, maxWidth],
  );

  const onPointerUp = useCallback(() => {
    dragging.current = false;
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, String(Math.round(width)));
    } catch {}
  }, [storageKey, width]);

  const handle = (
    <div
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      className={`absolute top-0 ${edge === "left" ? "left-0 -translate-x-1/2" : "right-0 translate-x-1/2"} z-10 h-full w-1 cursor-col-resize hover:bg-primary/30 active:bg-primary/50`}
    />
  );

  return (
    <aside
      aria-label={ariaLabel}
      className={`relative shrink-0 overflow-y-auto ${className}`}
      style={{ width }}
    >
      {handle}
      {children}
    </aside>
  );
}
