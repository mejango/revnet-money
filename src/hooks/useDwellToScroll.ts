"use client";

import { useEffect, useRef, type TouchEvent } from "react";

/** Hold this long without moving before the feed takes over touch scrolling. */
const DWELL_MS = 200;
/** Movement within this many pixels still counts as holding still. */
const DWELL_SLOP_PX = 8;
/** An armed feed hands scrolling back to the page after this long untouched. */
const ARMED_IDLE_MS = 4000;

/**
 * On narrow screens the Latest feed is a box inside the page, so a swipe scrolls the page until a
 * short hold arms the feed. iOS picks a touch's scroller when the touch starts, so arming only
 * takes hold on the next swipe: it stays armed across swipes (outlined), and disarms on a touch
 * outside it or after a few idle seconds.
 */
export function useDwellToScroll<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T>(null);
  const dwell = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const start = useRef<{ x: number; y: number } | null>(null);
  const cancel = () => {
    clearTimeout(dwell.current);
    start.current = null;
  };
  // Listens only while armed: a touch outside the feed hands scrolling back to the page.
  const outside = useRef((event: globalThis.TouchEvent) => {
    if (ref.current && !ref.current.contains(event.target as Node)) disarm.current();
  });
  const disarm = useRef(() => {
    clearTimeout(idle.current);
    document.removeEventListener("touchstart", outside.current);
    if (ref.current) delete ref.current.dataset.armed;
  });
  useEffect(
    () => () => {
      clearTimeout(dwell.current);
      clearTimeout(idle.current);
      if (typeof document !== "undefined")
        document.removeEventListener("touchstart", outside.current);
    },
    [],
  );
  return {
    ref,
    onTouchStart: (event: TouchEvent<HTMLElement>) => {
      const element = event.currentTarget;
      const touch = event.touches[0];
      cancel();
      clearTimeout(idle.current);
      if ("armed" in element.dataset) return;
      start.current = { x: touch.clientX, y: touch.clientY };
      dwell.current = setTimeout(() => {
        element.dataset.armed = "";
        document.addEventListener("touchstart", outside.current, { passive: true });
        navigator.vibrate?.(8);
      }, DWELL_MS);
    },
    onTouchMove: (event: TouchEvent<HTMLElement>) => {
      const touch = event.touches[0];
      if (
        start.current &&
        Math.hypot(touch.clientX - start.current.x, touch.clientY - start.current.y) > DWELL_SLOP_PX
      )
        cancel();
    },
    onTouchEnd: () => {
      cancel();
      if (ref.current && "armed" in ref.current.dataset)
        idle.current = setTimeout(disarm.current, ARMED_IDLE_MS);
    },
    onTouchCancel: cancel,
  };
}
