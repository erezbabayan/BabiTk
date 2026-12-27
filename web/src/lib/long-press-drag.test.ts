import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BOARD_DROP_TAB_ATTR,
  BOARD_MOVE_UNDO_MS,
  LONG_PRESS_TOUCH_DRAG_MS,
  LONG_PRESS_DRAG_DRIFT_PX,
  LONG_PRESS_DRAG_MS,
  boardDropHitFromAttributes,
  boardMoveToastText,
  buildUndoMovePatch,
  canStartLongPress,
  isLongPressIgnoredTarget,
  longPressHoldMs,
  movedBeyondDrift,
  resolveLongPressDrop,
  sameBoardReorderChangesOrder,
  snapshotItemForUndo,
  vibrateOnTouchActivation,
} from "./long-press-drag.ts";
import { buildColumnMovePatch, getItemColumn } from "./item-columns.ts";
import type { MindtaskerItem } from "../types";

function fakeTarget(matches: string[]): EventTarget {
  return {
    closest(selector: string) {
      const parts = selector.split(",").map((part) => part.trim());
      return matches.some((m) => parts.includes(m)) ? {} : null;
    },
  } as unknown as EventTarget;
}

function item(overrides: Partial<MindtaskerItem> = {}): MindtaskerItem {
  return {
    id: "a",
    user_id: "u",
    source_material_id: null,
    title: "להתקשר לרואה חשבון",
    content: "",
    is_actionable: true,
    status: "pending",
    due_date: "2026-12-28T07:00:00.000Z",
    completed_at: null,
    tags: [],
    metadata: { reminder_manual: true, board_column: undefined },
    sort_order: 20,
    last_interacted_at: "2026-12-27T00:00:00.000Z",
    created_at: "2026-12-27T00:00:00.000Z",
    updated_at: "2026-12-27T00:00:00.000Z",
    ...overrides,
  };
}

describe("long-press drag thresholds", () => {
  it("uses ~400ms hold, 8px drift and a 5s undo toast", () => {
    assert.equal(LONG_PRESS_DRAG_MS, 400);
    assert.equal(LONG_PRESS_DRAG_DRIFT_PX, 8);
    assert.equal(BOARD_MOVE_UNDO_MS, 5000);
  });

  it("drift within 8px keeps the hold; beyond cancels it", () => {
    assert.equal(movedBeyondDrift(0, 0, 5, 5), false); // ~7.07px
    assert.equal(movedBeyondDrift(0, 0, 8, 0), false);
    assert.equal(movedBeyondDrift(0, 0, 9, 0), true);
    assert.equal(movedBeyondDrift(100, 100, 94, 94), true);
  });
});

describe("long-press start eligibility", () => {
  const body = fakeTarget([]);

  it("starts on the card body with the primary mouse button on desktop", () => {
    assert.equal(
      canStartLongPress({ enabled: true, button: 0, pointerType: "mouse", isPrimary: true, target: body }),
      true,
    );
  });

  it("does not start when disabled (mobile layout or selection mode)", () => {
    assert.equal(
      canStartLongPress({ enabled: false, button: 0, pointerType: "mouse", target: body }),
      false,
    );
  });

  it("ignores right/middle buttons and non-primary pointers", () => {
    assert.equal(canStartLongPress({ enabled: true, button: 2, pointerType: "mouse", target: body }), false);
    assert.equal(
      canStartLongPress({ enabled: true, button: 0, pointerType: "mouse", isPrimary: false, target: body }),
      false,
    );
  });

  it("excludes interactive children: buttons, inputs, links, checkbox, grip handle", () => {
    for (const sel of ["button", "input", "textarea", "a", "select", "label", "[data-item-drag-handle]", "[role='checkbox']"]) {
      const target = fakeTarget([sel]);
      assert.equal(isLongPressIgnoredTarget(target), true, sel);
      assert.equal(
        canStartLongPress({ enabled: true, button: 0, pointerType: "mouse", target }),
        false,
        sel,
      );
    }
    assert.equal(isLongPressIgnoredTarget(body), false);
    assert.equal(isLongPressIgnoredTarget(null), false);
  });
});

describe("drop resolution", () => {
  it("outside any board cancels", () => {
    assert.deepEqual(
      resolveLongPressDrop({ itemId: "a", sourceColumn: "today", hit: null, reorderDisabled: false }),
      { kind: "cancel" },
    );
  });

  it("dropping onto another board moves there (tasks → notes, notes → inbox, inbox → tasks)", () => {
    assert.deepEqual(
      resolveLongPressDrop({
        itemId: "a",
        sourceColumn: "today",
        hit: { column: "notes", beforeId: "n1" },
        reorderDisabled: false,
      }),
      { kind: "move", column: "notes", beforeId: "n1" },
    );
    assert.deepEqual(
      resolveLongPressDrop({
        itemId: "a",
        sourceColumn: "notes",
        hit: { column: "inbox", beforeId: null },
        reorderDisabled: false,
      }),
      { kind: "move", column: "inbox", beforeId: null },
    );
    assert.deepEqual(
      resolveLongPressDrop({
        itemId: "a",
        sourceColumn: "inbox",
        hit: { column: "today", beforeId: null },
        reorderDisabled: false,
      }),
      { kind: "move", column: "today", beforeId: null },
    );
  });

  it("cross-board drop while filters disable reorder appends (beforeId null)", () => {
    assert.deepEqual(
      resolveLongPressDrop({
        itemId: "a",
        sourceColumn: "today",
        hit: { column: "notes", beforeId: "n1" },
        reorderDisabled: true,
      }),
      { kind: "move", column: "notes", beforeId: null },
    );
  });

  it("same board: reorders only when the order changes", () => {
    const order = ["a", "b", "c"];
    assert.deepEqual(
      resolveLongPressDrop({
        itemId: "a",
        sourceColumn: "today",
        hit: { column: "today", beforeId: "c" },
        reorderDisabled: false,
        sourceOrder: order,
      }),
      { kind: "reorder", column: "today", beforeId: "c" },
    );
    // Dropping before the next item (b) leaves order unchanged → cancel.
    assert.deepEqual(
      resolveLongPressDrop({
        itemId: "a",
        sourceColumn: "today",
        hit: { column: "today", beforeId: "b" },
        reorderDisabled: false,
        sourceOrder: order,
      }),
      { kind: "cancel" },
    );
    // Dropping onto itself → cancel.
    assert.deepEqual(
      resolveLongPressDrop({
        itemId: "a",
        sourceColumn: "today",
        hit: { column: "today", beforeId: "a" },
        reorderDisabled: false,
        sourceOrder: order,
      }),
      { kind: "cancel" },
    );
  });

  it("same board with reorder disabled cancels", () => {
    assert.deepEqual(
      resolveLongPressDrop({
        itemId: "c",
        sourceColumn: "notes",
        hit: { column: "notes", beforeId: "a" },
        reorderDisabled: true,
        sourceOrder: ["a", "b", "c"],
      }),
      { kind: "cancel" },
    );
  });

  it("sameBoardReorderChangesOrder detects end-of-list moves", () => {
    assert.equal(sameBoardReorderChangesOrder(["a", "b", "c"], "a", null), true);
    assert.equal(sameBoardReorderChangesOrder(["a", "b", "c"], "c", null), false);
    assert.equal(sameBoardReorderChangesOrder(["a", "b", "c"], "b", "c"), false);
  });
});

describe("undo snapshot restoration", () => {
  it("restores exact status, is_actionable, due_date, completed_at, metadata and sort_order", () => {
    const task = item({
      metadata: { reminder_manual: true, reminder_recurrence: "weekly" },
      completed_at: null,
    });
    const snapshot = snapshotItemForUndo(task);
    // Simulate task → notes move: due_date cleared, type flipped.
    const moved = { ...task, ...buildColumnMovePatch("notes", task.metadata) } as MindtaskerItem;
    assert.equal(getItemColumn(moved), "notes");
    assert.equal(moved.due_date, null);

    const patch = buildUndoMovePatch(snapshot);
    assert.equal(patch.status, "pending");
    assert.equal(patch.is_actionable, true);
    assert.equal(patch.due_date, "2026-12-28T07:00:00.000Z");
    assert.equal(patch.completed_at, null);
    assert.deepEqual(patch.metadata, { reminder_manual: true, reminder_recurrence: "weekly" });
    assert.equal(patch.sort_order, 20);
    const restored = { ...moved, ...patch } as MindtaskerItem;
    assert.equal(getItemColumn(restored), "today");
  });

  it("snapshot is detached from later metadata mutations", () => {
    const note = item({ is_actionable: false, status: "inbox", due_date: null, metadata: { a: 1 } });
    const snapshot = snapshotItemForUndo(note);
    (note.metadata as Record<string, unknown>).a = 2;
    assert.deepEqual(snapshot.metadata, { a: 1 });
    const patch = buildUndoMovePatch(snapshot);
    assert.equal(patch.status, "inbox");
    assert.equal(patch.is_actionable, false);
    assert.equal(patch.due_date, null);
  });

  it("Hebrew toast names the destination board", () => {
    assert.equal(boardMoveToastText("notes"), "הועבר ל«הערות»");
    assert.equal(boardMoveToastText("today"), "הועבר ל«משימות לביצוע»");
    assert.equal(boardMoveToastText("inbox"), "הועבר ל«המחברת»");
  });
});

describe("Phase 3: narrow / touch web long-press drag to board tabs", () => {
  const body = fakeTarget([]);

  it("touch pointers are eligible when enabled (narrow web / touch devices)", () => {
    assert.equal(
      canStartLongPress({ enabled: true, button: 0, pointerType: "touch", isPrimary: true, target: body }),
      true,
    );
    // Touch pointerdown may report button -1 or 0 depending on the browser.
    assert.equal(canStartLongPress({ enabled: true, button: -1, pointerType: "touch", target: body }), true);
  });

  it("touch is blocked in selection mode and on interactive children / secondary touches", () => {
    assert.equal(canStartLongPress({ enabled: false, button: 0, pointerType: "touch", target: body }), false);
    assert.equal(
      canStartLongPress({ enabled: true, button: 0, pointerType: "touch", isPrimary: false, target: body }),
      false,
    );
    for (const sel of ["button", "input", "a", "[data-item-drag-handle]", "[data-item-action]"]) {
      assert.equal(
        canStartLongPress({ enabled: true, button: 0, pointerType: "touch", target: fakeTarget([sel]) }),
        false,
        sel,
      );
    }
  });

  it("desktop regression: mouse and pen still start, right click still blocked", () => {
    assert.equal(canStartLongPress({ enabled: true, button: 0, pointerType: "mouse", target: body }), true);
    assert.equal(canStartLongPress({ enabled: true, button: 0, pointerType: "pen", target: body }), true);
    assert.equal(canStartLongPress({ enabled: true, button: 2, pointerType: "pen", target: body }), false);
  });

  it("touch hold is ~450ms; mouse/pen stay ~400ms", () => {
    assert.equal(LONG_PRESS_TOUCH_DRAG_MS, 450);
    assert.equal(longPressHoldMs("touch"), 450);
    assert.equal(longPressHoldMs("mouse"), 400);
    assert.equal(longPressHoldMs("pen"), 400);
    assert.equal(longPressHoldMs(""), LONG_PRESS_DRAG_MS);
  });

  it("tab drop attribute is dedicated and tabs resolve to an append hit", () => {
    assert.equal(BOARD_DROP_TAB_ATTR, "data-board-drop-tab");
    assert.deepEqual(
      boardDropHitFromAttributes({ tabColumn: "notes", zoneColumn: null, itemId: null }),
      { column: "notes", beforeId: null, tab: true },
    );
    // Tab wins even if a column zone is also an ancestor.
    assert.deepEqual(
      boardDropHitFromAttributes({ tabColumn: "inbox", zoneColumn: "today", itemId: "x" }),
      { column: "inbox", beforeId: null, tab: true },
    );
  });

  it("desktop column hit-testing is unchanged; unknown or missing zones are no hit", () => {
    assert.deepEqual(
      boardDropHitFromAttributes({ tabColumn: null, zoneColumn: "today", itemId: "t2" }),
      { column: "today", beforeId: "t2" },
    );
    assert.deepEqual(
      boardDropHitFromAttributes({ tabColumn: null, zoneColumn: "notes", itemId: null }),
      { column: "notes", beforeId: null },
    );
    assert.equal(boardDropHitFromAttributes({ tabColumn: null, zoneColumn: null, itemId: null }), null);
    assert.equal(boardDropHitFromAttributes({ tabColumn: "bogus", zoneColumn: "other", itemId: null }), null);
  });

  it("dropping on another board's tab moves there and appends", () => {
    const hit = boardDropHitFromAttributes({ tabColumn: "notes", zoneColumn: null, itemId: null });
    assert.deepEqual(
      resolveLongPressDrop({ itemId: "a", sourceColumn: "today", hit, reorderDisabled: false }),
      { kind: "move", column: "notes", beforeId: null },
    );
    const inboxTab = boardDropHitFromAttributes({ tabColumn: "inbox", zoneColumn: null, itemId: null });
    assert.deepEqual(
      resolveLongPressDrop({ itemId: "n", sourceColumn: "notes", hit: inboxTab, reorderDisabled: true }),
      { kind: "move", column: "inbox", beforeId: null },
    );
  });

  it("dropping on the current tab is a no-op, even when reorder would be allowed", () => {
    const hit = boardDropHitFromAttributes({ tabColumn: "today", zoneColumn: null, itemId: null });
    assert.deepEqual(
      resolveLongPressDrop({
        itemId: "a",
        sourceColumn: "today",
        hit,
        reorderDisabled: false,
        sourceOrder: ["a", "b", "c"],
      }),
      { kind: "cancel" },
    );
  });

  it("releasing outside the tabs cancels", () => {
    const hit = boardDropHitFromAttributes({ tabColumn: null, zoneColumn: null, itemId: null });
    assert.deepEqual(
      resolveLongPressDrop({ itemId: "a", sourceColumn: "inbox", hit, reorderDisabled: false }),
      { kind: "cancel" },
    );
  });

  it("desktop same-board column drops still reorder (regression)", () => {
    const hit = boardDropHitFromAttributes({ tabColumn: null, zoneColumn: "today", itemId: "c" });
    assert.deepEqual(
      resolveLongPressDrop({
        itemId: "a",
        sourceColumn: "today",
        hit,
        reorderDisabled: false,
        sourceOrder: ["a", "b", "c"],
      }),
      { kind: "reorder", column: "today", beforeId: "c" },
    );
  });

  it("vibrate is optional and never throws", () => {
    const calls: number[] = [];
    vibrateOnTouchActivation({ vibrate: (ms) => (calls.push(ms), true) });
    assert.deepEqual(calls, [12]);
    vibrateOnTouchActivation({});
    vibrateOnTouchActivation(undefined);
    vibrateOnTouchActivation(null);
    vibrateOnTouchActivation({
      vibrate: () => {
        throw new Error("blocked");
      },
    });
  });
});
