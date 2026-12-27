import { BOARD_TAB_LABELS } from "./board-labels.ts";
import type { DashboardColumn } from "./item-columns";
import type { MindtaskerItem } from "../types";

/**
 * Long-press drag: hold the card body ~400ms (mouse/pen) or ~450ms (touch)
 * without moving more than 8px to pick the item up, then drag it to another
 * board. Phase 1: desktop columns. Phase 3: narrow/touch web drops onto the
 * board tabs (BoardMobileTabs).
 * Pure helpers — DOM wiring lives in hooks/useLongPressBoardDrag.ts.
 */
export const LONG_PRESS_DRAG_MS = 400;
export const LONG_PRESS_TOUCH_DRAG_MS = 450;
export const LONG_PRESS_DRAG_DRIFT_PX = 8;

export const BOARD_DROP_COLUMN_ATTR = "data-board-drop-column";
export const BOARD_DROP_ITEM_ATTR = "data-board-drop-item";
/** Board tab (narrow/touch web). Value is the column; a tab drop always appends. */
export const BOARD_DROP_TAB_ATTR = "data-board-drop-tab";

/** Touch holds a little longer (~450ms) so a normal scroll/swipe is not mistaken for a hold. */
export function longPressHoldMs(pointerType: string): number {
  return pointerType === "touch" ? LONG_PRESS_TOUCH_DRAG_MS : LONG_PRESS_DRAG_MS;
}

/** Same interactive children the card tap / swipe logic ignores, plus the grip handle. */
export const LONG_PRESS_IGNORE_SELECTOR = [
  "button",
  "input",
  "textarea",
  "label",
  "select",
  "a",
  "audio",
  "[role='button']",
  "[role='checkbox']",
  "[contenteditable='true']",
  "[data-item-drag-handle]",
  "[data-item-action]",
].join(", ");

export function isLongPressIgnoredTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== "function") return false;
  return Boolean((target as Element).closest(LONG_PRESS_IGNORE_SELECTOR));
}

/**
 * A primary mouse/pen press, or a touch, starts the hold. Before the hold
 * activates nothing is intercepted, so touch scrolling and row swipes continue.
 */
export function canStartLongPress(input: {
  enabled: boolean;
  button: number;
  pointerType: string;
  isPrimary?: boolean;
  target: EventTarget | null;
}): boolean {
  if (!input.enabled) return false;
  if (input.isPrimary === false) return false;
  if (input.pointerType !== "touch" && input.button !== 0) return false;
  if (isLongPressIgnoredTarget(input.target)) return false;
  return true;
}

export function movedBeyondDrift(
  startX: number,
  startY: number,
  x: number,
  y: number,
  driftPx = LONG_PRESS_DRAG_DRIFT_PX,
): boolean {
  const dx = x - startX;
  const dy = y - startY;
  return Math.sqrt(dx * dx + dy * dy) > driftPx;
}

export type LongPressDropHit = {
  column: DashboardColumn;
  /** Item under the pointer (insert before it); null = end of the board. */
  beforeId: string | null;
  /** True when the pointer is over a board tab (narrow/touch web). */
  tab?: boolean;
};

const DROP_COLUMNS: readonly string[] = ["inbox", "today", "notes"];

/**
 * Build a drop hit from the attributes of the zone under the pointer.
 * `tabColumn` is the data-board-drop-tab value (takes priority), `zoneColumn`
 * the data-board-drop-column value, `itemId` the data-board-drop-item value.
 */
export function boardDropHitFromAttributes(input: {
  tabColumn: string | null;
  zoneColumn: string | null;
  itemId: string | null;
}): LongPressDropHit | null {
  if (input.tabColumn && DROP_COLUMNS.includes(input.tabColumn)) {
    return { column: input.tabColumn as DashboardColumn, beforeId: null, tab: true };
  }
  if (!input.zoneColumn || !DROP_COLUMNS.includes(input.zoneColumn)) return null;
  return { column: input.zoneColumn as DashboardColumn, beforeId: input.itemId || null };
}

/** Safe optional haptic on touch activation; never throws. */
export function vibrateOnTouchActivation(
  nav: { vibrate?: (pattern: number) => boolean } | undefined | null,
  ms = 12,
): void {
  try {
    if (nav && typeof nav.vibrate === "function") nav.vibrate(ms);
  } catch {
    // Unsupported or blocked — ignore.
  }
}

export type LongPressDropDecision =
  | { kind: "cancel" }
  | { kind: "move"; column: DashboardColumn; beforeId: string | null }
  | { kind: "reorder"; column: DashboardColumn; beforeId: string | null };

/**
 * Resolve a release:
 * - outside any board → cancel
 * - another board → move there (append when reorder is disabled by filters)
 * - same board → reorder only when the order would change and reorder is allowed; else cancel
 * - board tab of the current board → cancel; another board's tab → move there (append)
 */
export function resolveLongPressDrop(input: {
  itemId: string;
  sourceColumn: DashboardColumn | null;
  hit: LongPressDropHit | null;
  reorderDisabled: boolean;
  /** Current ordered ids of the source board (only used for same-board drops). */
  sourceOrder?: string[];
}): LongPressDropDecision {
  const { hit } = input;
  if (!hit) return { kind: "cancel" };
  if (hit.tab) {
    if (hit.column === input.sourceColumn) return { kind: "cancel" };
    return { kind: "move", column: hit.column, beforeId: null };
  }
  if (hit.beforeId === input.itemId) return { kind: "cancel" };
  if (hit.column !== input.sourceColumn) {
    return {
      kind: "move",
      column: hit.column,
      beforeId: input.reorderDisabled ? null : hit.beforeId,
    };
  }
  if (input.reorderDisabled) return { kind: "cancel" };
  if (input.sourceOrder && !sameBoardReorderChangesOrder(input.sourceOrder, input.itemId, hit.beforeId)) {
    return { kind: "cancel" };
  }
  return { kind: "reorder", column: hit.column, beforeId: hit.beforeId };
}

export function sameBoardReorderChangesOrder(
  order: string[],
  itemId: string,
  beforeId: string | null,
): boolean {
  const from = order.indexOf(itemId);
  if (from < 0) return false;
  const rest = order.filter((id) => id !== itemId);
  let insertAt = beforeId ? rest.indexOf(beforeId) : rest.length;
  if (insertAt < 0) insertAt = rest.length;
  const next = [...rest];
  next.splice(insertAt, 0, itemId);
  return next.join("|") !== order.join("|");
}

export type ItemMoveSnapshot = {
  id: string;
  title: string;
  status: MindtaskerItem["status"];
  is_actionable: boolean;
  due_date: string | null;
  completed_at: string | null;
  metadata: Record<string, unknown> | null;
  sort_order: number;
};

export function snapshotItemForUndo(item: MindtaskerItem): ItemMoveSnapshot {
  return {
    id: item.id,
    title: item.title,
    status: item.status,
    is_actionable: item.is_actionable,
    due_date: item.due_date ?? null,
    completed_at: item.completed_at ?? null,
    metadata: item.metadata ? { ...item.metadata } : (item.metadata ?? null),
    sort_order: item.sort_order ?? 0,
  };
}

/** Exact previous board fields; due_date/is_actionable included so Google Calendar re-syncs. */
export function buildUndoMovePatch(snapshot: ItemMoveSnapshot): Record<string, unknown> {
  return {
    status: snapshot.status,
    is_actionable: snapshot.is_actionable,
    due_date: snapshot.due_date,
    completed_at: snapshot.completed_at,
    metadata: snapshot.metadata ? { ...snapshot.metadata } : snapshot.metadata,
    sort_order: snapshot.sort_order,
    last_interacted_at: new Date().toISOString(),
  };
}

export function boardMoveToastText(column: DashboardColumn): string {
  return `הועבר ל«${BOARD_TAB_LABELS[column]}»`;
}

export const BOARD_MOVE_UNDO_MS = 5000;
