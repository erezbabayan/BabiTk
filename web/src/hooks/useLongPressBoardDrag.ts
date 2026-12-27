import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  BOARD_DROP_COLUMN_ATTR,
  BOARD_DROP_ITEM_ATTR,
  BOARD_DROP_TAB_ATTR,
  boardDropHitFromAttributes,
  canStartLongPress,
  longPressHoldMs,
  movedBeyondDrift,
  vibrateOnTouchActivation,
  type LongPressDropHit,
} from "../lib/long-press-drag";
import type { DashboardColumn } from "../lib/item-columns";

export type LongPressGhost = {
  itemId: string;
  x: number;
  y: number;
  width: number;
  offsetX: number;
  offsetY: number;
};

type Pending = {
  itemId: string;
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
  width: number;
  timer: number;
};

interface Options {
  enabled: boolean;
  onDrop: (itemId: string, hit: LongPressDropHit | null) => void;
  onHover: (column: DashboardColumn | null) => void;
}

export function hitTestBoardDrop(x: number, y: number): LongPressDropHit | null {
  const el = document.elementFromPoint(x, y);
  if (!(el instanceof Element)) return null;
  const tab = el.closest(`[${BOARD_DROP_TAB_ATTR}]`);
  const zone = el.closest(`[${BOARD_DROP_COLUMN_ATTR}]`);
  const cell = zone ? el.closest(`[${BOARD_DROP_ITEM_ATTR}]`) : null;
  return boardDropHitFromAttributes({
    tabColumn: tab ? tab.getAttribute(BOARD_DROP_TAB_ATTR) : null,
    zoneColumn: zone ? zone.getAttribute(BOARD_DROP_COLUMN_ATTR) : null,
    itemId: cell && zone && zone.contains(cell) ? cell.getAttribute(BOARD_DROP_ITEM_ATTR) : null,
  });
}

const DRAG_ACTIVE_BODY_ATTR = "data-babitk-board-drag-active";

/**
 * Long-press drag from the card body (desktop mouse/pen, and narrow/touch web). Before activation nothing is
 * intercepted (text selection, swipe and click behave as before). After the
 * hold, pointer moves are captured on window until release / Escape.
 */
export function useLongPressBoardDrag({ enabled, onDrop, onHover }: Options) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [ghost, setGhost] = useState<LongPressGhost | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const activeRef = useRef<string | null>(null);
  const suppressClickRef = useRef(false);
  const hoverRef = useRef<DashboardColumn | null>(null);
  const callbacks = useRef({ onDrop, onHover });
  callbacks.current = { onDrop, onHover };

  const clearPending = useCallback(() => {
    const pending = pendingRef.current;
    if (pending) window.clearTimeout(pending.timer);
    pendingRef.current = null;
  }, []);

  const finishActive = useCallback((commit: boolean, x: number, y: number) => {
    const id = activeRef.current;
    activeRef.current = null;
    hoverRef.current = null;
    setActiveId(null);
    setGhost(null);
    callbacks.current.onHover(null);
    document.body.style.userSelect = "";
    document.body.removeAttribute(DRAG_ACTIVE_BODY_ATTR);
    if (!id) return;
    callbacks.current.onDrop(id, commit ? hitTestBoardDrop(x, y) : null);
  }, []);

  useEffect(() => {
    function onMove(event: PointerEvent) {
      const pending = pendingRef.current;
      if (pending && event.pointerId === pending.pointerId && !activeRef.current) {
        if (movedBeyondDrift(pending.startX, pending.startY, event.clientX, event.clientY)) {
          clearPending();
        }
        return;
      }
      const id = activeRef.current;
      if (!id) return;
      event.preventDefault();
      event.stopPropagation();
      setGhost((prev) => (prev ? { ...prev, x: event.clientX, y: event.clientY } : prev));
      const hit = hitTestBoardDrop(event.clientX, event.clientY);
      const column = hit?.column ?? null;
      if (column !== hoverRef.current) {
        hoverRef.current = column;
        callbacks.current.onHover(column);
      }
    }

    function onUp(event: PointerEvent) {
      const pending = pendingRef.current;
      if (pending && event.pointerId === pending.pointerId && !activeRef.current) {
        clearPending();
        return;
      }
      if (!activeRef.current) return;
      event.preventDefault();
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

    // A long-press that activated must not turn into a click (open editor) on release.
    function onClickCapture(event: MouseEvent) {
      if (!suppressClickRef.current) return;
      suppressClickRef.current = false;
      event.preventDefault();
      event.stopPropagation();
    }

    // Native mobile long-press menu must not appear during a hold or an active drag.
    function onContextMenu(event: MouseEvent) {
      if (activeRef.current) event.preventDefault();
      else if (pendingRef.current?.pointerType === "touch") event.preventDefault();
    }

    // Touch: once the hold activated, stop scrolling / pull-to-refresh.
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
      document.body.removeAttribute(DRAG_ACTIVE_BODY_ATTR);
    };
  }, [clearPending, finishActive]);

  useEffect(() => {
    if (!enabled) {
      clearPending();
      if (activeRef.current) finishActive(false, 0, 0);
    }
  }, [enabled, clearPending, finishActive]);

  const onPointerDown = useCallback(
    (itemId: string, event: ReactPointerEvent<HTMLElement>) => {
      if (
        !canStartLongPress({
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
      const card = (event.currentTarget.querySelector("article[data-item-drag-root]") ??
        event.currentTarget) as HTMLElement;
      const rect = card.getBoundingClientRect();
      const startX = event.clientX;
      const startY = event.clientY;
      const pending: Pending = {
        itemId,
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        startX,
        startY,
        offsetX: startX - rect.left,
        offsetY: startY - rect.top,
        width: rect.width,
        timer: 0,
      };
      pending.timer = window.setTimeout(() => {
        if (pendingRef.current !== pending) return;
        pendingRef.current = null;
        activeRef.current = itemId;
        suppressClickRef.current = true;
        document.body.style.userSelect = "none";
        document.body.setAttribute(DRAG_ACTIVE_BODY_ATTR, "true");
        if (pending.pointerType === "touch") {
          vibrateOnTouchActivation(typeof navigator === "undefined" ? null : navigator);
        }
        window.getSelection?.()?.removeAllRanges();
        setActiveId(itemId);
        setGhost({
          itemId,
          x: pending.startX,
          y: pending.startY,
          width: pending.width,
          offsetX: pending.offsetX,
          offsetY: pending.offsetY,
        });
        const hit = hitTestBoardDrop(pending.startX, pending.startY);
        hoverRef.current = hit?.column ?? null;
        callbacks.current.onHover(hoverRef.current);
      }, longPressHoldMs(pending.pointerType));
      pendingRef.current = pending;
    },
    [enabled, clearPending],
  );

  return { activeId, ghost, onPointerDown };
}
