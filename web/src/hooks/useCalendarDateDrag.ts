import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  LONG_PRESS_DRAG_MS,
  isLongPressIgnoredTarget,
  movedBeyondDrift,
} from "../lib/long-press-drag.ts";
import {
  CALENDAR_DAY_ATTR,
  CALENDAR_NAV_ATTR,
  CALENDAR_NAV_HOVER_MS,
  type CalendarNavDirection,
} from "../lib/calendar-date-drag.ts";

export type CalendarDragGhost = {
  itemId: string;
  x: number;
  y: number;
  width: number;
};

type Pending = {
  itemId: string;
  occurrenceYmd: string;
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  width: number;
  timer: number;
};

type Hover =
  | { kind: "day"; ymd: string }
  | { kind: "nav"; nav: CalendarNavDirection }
  | null;

interface Options {
  enabled: boolean;
  /** Drop on a day cell. targetYmd null = released outside any day / cancelled. */
  onDrop: (itemId: string, occurrenceYmd: string, targetYmd: string | null) => void;
  onNavHover: (nav: CalendarNavDirection) => void;
}

/** Mouse/pen primary button, or touch. Interactive children never start a hold. */
export function canStartCalendarDrag(input: {
  enabled: boolean;
  button: number;
  pointerType: string;
  isPrimary?: boolean;
  target: EventTarget | null;
}): boolean {
  if (!input.enabled) return false;
  if (input.isPrimary === false) return false;
  if (input.pointerType !== "touch" && input.button !== 0) return false;
  if (isCalendarDragIgnoredTarget(input.target)) return false;
  return true;
}

/**
 * Interactive children (checkbox, buttons, links…) never start a hold — except
 * the task row itself, which renders as a <button> when swipe is unavailable.
 */
export function isCalendarDragIgnoredTarget(target: EventTarget | null): boolean {
  if (!isLongPressIgnoredTarget(target)) return false;
  const el = target as Element;
  const interactive = el.closest(
    "button, input, textarea, label, select, a, audio, [role='button'], [role='checkbox'], [contenteditable='true'], [data-item-drag-handle], [data-item-action]",
  );
  return !(
    interactive &&
    typeof interactive.hasAttribute === "function" &&
    interactive.hasAttribute("data-babitk-calendar-task")
  );
}

function hitTest(x: number, y: number): Hover {
  const el = document.elementFromPoint(x, y);
  if (!(el instanceof Element)) return null;
  const nav = el.closest("[" + CALENDAR_NAV_ATTR + "]");
  if (nav) {
    const value = nav.getAttribute(CALENDAR_NAV_ATTR);
    if (value === "prev" || value === "next") return { kind: "nav", nav: value };
  }
  const day = el.closest("[" + CALENDAR_DAY_ATTR + "]");
  const ymd = day?.getAttribute(CALENDAR_DAY_ATTR);
  return ymd ? { kind: "day", ymd } : null;
}

/**
 * Long-press (~400ms, <8px drift) on a calendar task row, then drag onto a day
 * cell. Before activation nothing is intercepted, so scrolling, month swipe and
 * row swipe behave as before. Touch that moves before the hold cancels it.
 */
export function useCalendarDateDrag({ enabled, onDrop, onNavHover }: Options) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [ghost, setGhost] = useState<CalendarDragGhost | null>(null);
  const [hoverYmd, setHoverYmd] = useState<string | null>(null);
  const [hoverNav, setHoverNav] = useState<CalendarNavDirection | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const activeRef = useRef<{ itemId: string; occurrenceYmd: string } | null>(null);
  const hoverRef = useRef<Hover>(null);
  const navTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const callbacks = useRef({ onDrop, onNavHover });
  callbacks.current = { onDrop, onNavHover };

  const clearPending = useCallback(() => {
    const pending = pendingRef.current;
    if (pending) window.clearTimeout(pending.timer);
    pendingRef.current = null;
  }, []);

  const clearNavTimer = useCallback(() => {
    if (navTimerRef.current !== null) window.clearTimeout(navTimerRef.current);
    navTimerRef.current = null;
  }, []);

  const finishActive = useCallback(
    (commit: boolean, x: number, y: number) => {
      const active = activeRef.current;
      activeRef.current = null;
      hoverRef.current = null;
      clearNavTimer();
      setActiveId(null);
      setGhost(null);
      setHoverYmd(null);
      setHoverNav(null);
      document.body.style.userSelect = "";
      if (!active) return;
      const hit = commit ? hitTest(x, y) : null;
      callbacks.current.onDrop(
        active.itemId,
        active.occurrenceYmd,
        hit && hit.kind === "day" ? hit.ymd : null,
      );
    },
    [clearNavTimer],
  );

  const updateHover = useCallback(
    (x: number, y: number) => {
      const hit = hitTest(x, y);
      const prev = hoverRef.current;
      const same =
        (hit === null && prev === null) ||
        (hit?.kind === "day" && prev?.kind === "day" && hit.ymd === prev.ymd) ||
        (hit?.kind === "nav" && prev?.kind === "nav" && hit.nav === prev.nav);
      if (same) return;
      hoverRef.current = hit;
      setHoverYmd(hit?.kind === "day" ? hit.ymd : null);
      setHoverNav(hit?.kind === "nav" ? hit.nav : null);
      clearNavTimer();
      if (hit?.kind === "nav") {
        const nav = hit.nav;
        navTimerRef.current = window.setTimeout(() => {
          navTimerRef.current = null;
          if (!activeRef.current) return;
          callbacks.current.onNavHover(nav);
          // Keep paging while the pointer stays on the button.
          navTimerRef.current = window.setTimeout(function repeat() {
            navTimerRef.current = null;
            if (!activeRef.current) return;
            const current = hoverRef.current;
            if (current?.kind !== "nav" || current.nav !== nav) return;
            callbacks.current.onNavHover(nav);
            navTimerRef.current = window.setTimeout(repeat, CALENDAR_NAV_HOVER_MS);
          }, CALENDAR_NAV_HOVER_MS);
        }, CALENDAR_NAV_HOVER_MS);
      }
    },
    [clearNavTimer],
  );

  useEffect(() => {
    function onMove(event: PointerEvent) {
      const pending = pendingRef.current;
      if (pending && event.pointerId === pending.pointerId && !activeRef.current) {
        if (movedBeyondDrift(pending.startX, pending.startY, event.clientX, event.clientY)) {
          clearPending();
        }
        return;
      }
      if (!activeRef.current) return;
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      setGhost((prev) => (prev ? { ...prev, x: event.clientX, y: event.clientY } : prev));
      updateHover(event.clientX, event.clientY);
    }

    function onUp(event: PointerEvent) {
      const pending = pendingRef.current;
      if (pending && event.pointerId === pending.pointerId && !activeRef.current) {
        clearPending();
        return;
      }
      if (!activeRef.current) return;
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      finishActive(true, event.clientX, event.clientY);
    }

    function onCancel() {
      clearPending();
      if (activeRef.current) finishActive(false, 0, 0);
    }

    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      clearPending();
      if (activeRef.current) {
        event.preventDefault();
        finishActive(false, 0, 0);
      }
    }

    function onClickCapture(event: MouseEvent) {
      if (!suppressClickRef.current) return;
      suppressClickRef.current = false;
      event.preventDefault();
      event.stopPropagation();
    }

    function onContextMenu(event: MouseEvent) {
      if (activeRef.current || pendingRef.current?.pointerType === "touch") {
        event.preventDefault();
      }
    }

    // Touch: once the hold activated, stop the browser from scrolling/panning.
    function onTouchMove(event: TouchEvent) {
      if (activeRef.current && event.cancelable) event.preventDefault();
    }

    window.addEventListener("pointermove", onMove, { capture: true, passive: false });
    window.addEventListener("pointerup", onUp, { capture: true });
    window.addEventListener("pointercancel", onCancel, { capture: true });
    window.addEventListener("keydown", onKey, { capture: true });
    window.addEventListener("click", onClickCapture, { capture: true });
    window.addEventListener("contextmenu", onContextMenu, { capture: true });
    window.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });
    window.addEventListener("blur", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove, { capture: true });
      window.removeEventListener("pointerup", onUp, { capture: true });
      window.removeEventListener("pointercancel", onCancel, { capture: true });
      window.removeEventListener("keydown", onKey, { capture: true });
      window.removeEventListener("click", onClickCapture, { capture: true });
      window.removeEventListener("contextmenu", onContextMenu, { capture: true });
      window.removeEventListener("touchmove", onTouchMove, { capture: true });
      window.removeEventListener("blur", onCancel);
      clearPending();
      clearNavTimer();
    };
  }, [clearPending, clearNavTimer, finishActive, updateHover]);

  useEffect(() => {
    if (!enabled) {
      clearPending();
      if (activeRef.current) finishActive(false, 0, 0);
    }
  }, [enabled, clearPending, finishActive]);

  const onPointerDown = useCallback(
    (itemId: string, occurrenceYmd: string, event: ReactPointerEvent<HTMLElement>) => {
      if (
        !canStartCalendarDrag({
          enabled,
          button: event.button,
          pointerType: event.pointerType,
          isPrimary: event.isPrimary,
          target: event.target,
        })
      ) {
        return;
      }
      clearPending();
      suppressClickRef.current = false;
      const rect = event.currentTarget.getBoundingClientRect();
      const pending: Pending = {
        itemId,
        occurrenceYmd,
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        startX: event.clientX,
        startY: event.clientY,
        width: rect.width,
        timer: 0,
      };
      pending.timer = window.setTimeout(() => {
        if (pendingRef.current !== pending) return;
        pendingRef.current = null;
        activeRef.current = { itemId, occurrenceYmd };
        suppressClickRef.current = true;
        document.body.style.userSelect = "none";
        window.getSelection?.()?.removeAllRanges();
        setActiveId(itemId);
        setGhost({ itemId, x: pending.startX, y: pending.startY, width: pending.width });
        updateHover(pending.startX, pending.startY);
      }, LONG_PRESS_DRAG_MS);
      pendingRef.current = pending;
    },
    [enabled, clearPending, updateHover],
  );

  return {
    activeId,
    dragging: activeId !== null,
    ghost,
    hoverYmd,
    hoverNav,
    onPointerDown,
  };
}
