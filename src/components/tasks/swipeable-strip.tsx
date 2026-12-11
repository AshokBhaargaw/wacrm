"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface SwipeableStripProps {
  children: ReactNode;
  className?: string;
  stripRef?: React.RefObject<HTMLDivElement | null>;
}

/**
 * Horizontally swipable container supporting native touch swipe,
 * mouse click-and-drag scrolling, and vertical-wheel horizontal scrolling.
 */
export function SwipeableStrip({
  children,
  className,
  stripRef,
}: SwipeableStripProps) {
  const internalRef = useRef<HTMLDivElement>(null);
  const containerRef = stripRef ?? internalRef;

  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startScrollLeft: number;
    moved: boolean;
  }>({ active: false, startX: 0, startScrollLeft: 0, moved: false });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        el.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [containerRef]);

  return (
    <div
      ref={containerRef}
      onPointerDown={(e) => {
        if (e.pointerType !== "mouse" || e.button !== 0) return;
        const el = containerRef.current;
        if (!el) return;
        dragStateRef.current = {
          active: true,
          startX: e.clientX,
          startScrollLeft: el.scrollLeft,
          moved: false,
        };
      }}
      onPointerMove={(e) => {
        const drag = dragStateRef.current;
        const el = containerRef.current;
        if (!drag.active || !el) return;
        if ((e.buttons & 1) === 0) {
          drag.active = false;
          return;
        }
        const dx = e.clientX - drag.startX;
        if (Math.abs(dx) > 5) {
          drag.moved = true;
          el.scrollLeft = drag.startScrollLeft - dx;
        }
      }}
      onPointerUp={() => {
        dragStateRef.current.active = false;
      }}
      onPointerCancel={() => {
        dragStateRef.current.active = false;
        dragStateRef.current.moved = false;
      }}
      onClickCapture={(e) => {
        if (dragStateRef.current.moved) {
          e.preventDefault();
          e.stopPropagation();
          dragStateRef.current.moved = false;
        }
      }}
      className={cn(
        "flex w-full min-w-0 cursor-grab items-center overflow-x-auto snap-x snap-mandatory touch-pan-x select-none active:cursor-grabbing [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      {children}
    </div>
  );
}
