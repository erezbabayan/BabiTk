import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildWidgetSnapshot,
  formatDueBadge,
  formatWidgetUpdated,
  isWidgetSnapshotStale,
  nextWidgetBoard,
  parseWidgetLink,
  parseWidgetSnapshot,
  shouldBackgroundRefresh,
  signedOutSnapshot,
  snapshotsEqualIgnoringTime,
  toWidgetItem,
  visibleWidgetItems,
  widgetAddUri,
  widgetBoardUri,
  widgetItemUri,
  widgetOrder,
  widgetSizeForHeight,
  WIDGET_HEADER_BUTTON_DP,
  WIDGET_HEADER_ICON_DP,
  WIDGET_HEADER_TOUCH_DP,
  WIDGET_MAX_ITEMS,
  WIDGET_BACKGROUND_MIN_MS,
  WIDGET_STALE_MS,
} from "./widget-model.ts";
import { isWidgetRefreshPushPayload } from "./widget-push.ts";
import { redrawAllWidgets } from "./widget-draw.ts";

const item = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: `פריט ${id}`,
  content: "",
  is_actionable: false,
  due_date: null,
  ...extra,
});

describe("widget board switching", () => {
  it("wraps around in app order both ways", () => {
    assert.equal(nextWidgetBoard("inbox", 1), "today");
    assert.equal(nextWidgetBoard("today", 1), "notes");
    assert.equal(nextWidgetBoard("notes", 1), "inbox");
    assert.equal(nextWidgetBoard("inbox", -1), "notes");
    assert.equal(nextWidgetBoard("notes", -1), "today");
  });
});

describe("widget snapshot", () => {
  it("keeps full counts but caps stored items", () => {
    const many = Array.from({ length: 40 }, (_, i) => item(`n${i}`));
    const snap = buildWidgetSnapshot({ inbox: [item("a")], today: [], notes: many }, 1000);
    assert.equal(snap.boards.notes.count, 40);
    assert.equal(snap.boards.notes.items.length, WIDGET_MAX_ITEMS);
    assert.equal(snap.boards.inbox.items[0].title, "פריט a");
    assert.equal(snap.signedIn, true);
    assert.equal(snap.updatedAt, 1000);
  });

  it("round-trips through JSON and rejects junk", () => {
    const snap = buildWidgetSnapshot({ inbox: [], today: [item("t")], notes: [] });
    assert.deepEqual(parseWidgetSnapshot(JSON.stringify(snap)), snap);
    assert.equal(parseWidgetSnapshot("not json"), null);
    assert.equal(parseWidgetSnapshot(JSON.stringify({ version: 99 })), null);
    assert.equal(parseWidgetSnapshot(null), null);
  });

  it("compares content without the timestamp", () => {
    const a = buildWidgetSnapshot({ inbox: [item("a")], today: [], notes: [] }, 1);
    const b = buildWidgetSnapshot({ inbox: [item("a")], today: [], notes: [] }, 2);
    assert.equal(snapshotsEqualIgnoringTime(a, b), true);
    assert.equal(snapshotsEqualIgnoringTime(a, signedOutSnapshot()), false);
    assert.equal(snapshotsEqualIgnoringTime(null, b), false);
  });

  it("uses content when the title is empty and shows due time for tasks", () => {
    const due = new Date(2026, 10, 23, 9, 5).toISOString();
    const w = toWidgetItem(item("x", { title: "", content: "שורה ראשונה\nשנייה", is_actionable: true, due_date: due }));
    assert.equal(w.title, "שורה ראשונה");
    assert.equal(w.subtitle, "23.11 · 09:05");
    assert.equal(w.isTask, true);
  });

  it("marks stale snapshots", () => {
    const snap = buildWidgetSnapshot({ inbox: [], today: [], notes: [] }, 0);
    assert.equal(isWidgetSnapshotStale(snap, WIDGET_STALE_MS - 1), false);
    assert.equal(isWidgetSnapshotStale(snap, WIDGET_STALE_MS + 1), true);
  });
});

describe("widget sizes", () => {
  it("medium shows 3 items and the rest as a count", () => {
    const snap = buildWidgetSnapshot(
      { inbox: Array.from({ length: 7 }, (_, i) => item(`i${i}`)), today: [], notes: [] },
    );
    const medium = visibleWidgetItems(snap.boards.inbox, "medium");
    assert.equal(medium.items.length, 3);
    assert.equal(medium.moreCount, 4);
    assert.equal(visibleWidgetItems(snap.boards.inbox, "large").moreCount, 0);
    assert.equal(widgetSizeForHeight(150), "medium");
    assert.equal(widgetSizeForHeight(300), "large");
  });

  it("formats the updated label in Hebrew", () => {
    assert.equal(formatWidgetUpdated(0, 30_000), "עודכן עכשיו");
    assert.equal(formatWidgetUpdated(0, 5 * 60_000), "עודכן לפני 5 דק׳");
    assert.equal(formatWidgetUpdated(0, 3 * 3600_000), "עודכן לפני 3 שעות");
  });
});

describe("widget deep links", () => {
  it("round-trips item, board and add links", () => {
    const id = "3f2a9c1e-1111-4abc-9def-123456789abc";
    assert.deepEqual(parseWidgetLink(widgetItemUri(id)), { kind: "item", id });
    assert.deepEqual(parseWidgetLink(widgetBoardUri("notes")), { kind: "board", board: "notes" });
    assert.deepEqual(parseWidgetLink(widgetAddUri("today")), { kind: "add", board: "today" });
  });

  it("ignores other app links and bad input", () => {
    assert.equal(parseWidgetLink("mindtasker://auth-callback?code=x"), null);
    assert.equal(parseWidgetLink("https://example.com/item/1"), null);
    assert.equal(parseWidgetLink("mindtasker://board/archive"), null);
    assert.equal(parseWidgetLink("mindtasker://item/..%2F..%2Fx"), null);
    assert.equal(parseWidgetLink("mindtasker://item/a/b"), null);
    assert.equal(parseWidgetLink(null), null);
  });
});

describe("widget due badge", () => {
  const now = new Date(2026, 10, 22, 10, 0).getTime();
  const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();

  it("labels today, tomorrow and this week", () => {
    assert.deepEqual(formatDueBadge(at(22, 18, 30), now), { text: "היום 18:30", overdue: false });
    assert.deepEqual(formatDueBadge(at(23, 9), now), { text: "מחר 09:00", overdue: false });
    assert.deepEqual(formatDueBadge(at(24, 12), now), { text: "שלישי 12:00", overdue: false });
    assert.deepEqual(formatDueBadge(at(5 + 30, 12), now)?.overdue, false);
  });

  it("turns red once the time passed", () => {
    assert.deepEqual(formatDueBadge(at(22, 9), now), { text: "היום 09:00", overdue: true });
    assert.deepEqual(formatDueBadge(at(21, 17), now), { text: "אתמול", overdue: true });
    assert.deepEqual(formatDueBadge(at(10, 8), now), { text: "10.11", overdue: true });
  });

  it("returns null without a due time and stores dueAt only for tasks", () => {
    assert.equal(formatDueBadge(null, now), null);
    const due = new Date(2026, 10, 23, 9, 0).toISOString();
    assert.equal(toWidgetItem(item("t", { is_actionable: true, due_date: due })).dueAt, new Date(due).getTime());
    assert.equal(toWidgetItem(item("n", { due_date: due })).dueAt, null);
  });
});

describe("widget order", () => {
  it("shows the newest items first even when the app order puts them last", () => {
    const boards = {
      inbox: [],
      today: [
        item("old", { is_actionable: true, created_at: "2026-06-18T13:46:56Z" }),
        item("mid", { is_actionable: true, created_at: "2026-11-22T10:17:14Z" }),
        item("new", { is_actionable: true, created_at: "2026-11-24T18:36:04Z" }),
      ],
      notes: [],
    };
    const snap = buildWidgetSnapshot(boards, 0);
    assert.deepEqual(snap.boards.today.items.map((i) => i.id), ["new", "mid", "old"]);
    assert.equal(snap.boards.today.count, 3);
  });
  it("keeps the incoming order for items without created_at", () => {
    assert.deepEqual(widgetOrder([item("a"), item("b")]).map((i) => i.id), ["a", "b"]);
  });
});

describe("widget background refresh throttle", () => {
  it("refreshes when there is no snapshot yet", () => {
    assert.equal(shouldBackgroundRefresh(null, 1_000), true);
  });
  it("skips a fresh snapshot and refreshes an old one", () => {
    const now = 10 * WIDGET_BACKGROUND_MIN_MS;
    assert.equal(shouldBackgroundRefresh({ signedIn: true, updatedAt: now - 60_000 }, now), false);
    assert.equal(shouldBackgroundRefresh({ signedIn: true, updatedAt: now - WIDGET_BACKGROUND_MIN_MS }, now), true);
  });
  it("never refreshes after sign-out", () => {
    assert.equal(shouldBackgroundRefresh({ signedIn: false, updatedAt: 0 }, 10 * WIDGET_BACKGROUND_MIN_MS), false);
  });
});

describe("widget refresh push", () => {
  it("forces a refresh of a fresh snapshot, but never after sign-out", () => {
    const now = 10 * WIDGET_BACKGROUND_MIN_MS;
    assert.equal(shouldBackgroundRefresh({ signedIn: true, updatedAt: now - 1_000 }, now, { force: true }), true);
    assert.equal(shouldBackgroundRefresh({ signedIn: false, updatedAt: 0 }, now, { force: true }), false);
  });
  it("recognises the silent push in the Android task payload shape", () => {
    const data = { source: "server_push", kind: "widget_refresh" };
    assert.equal(isWidgetRefreshPushPayload({ data: { dataString: JSON.stringify(data) } }), true);
    assert.equal(isWidgetRefreshPushPayload({ data }), true);
  });
  it("ignores reminders, taps and junk", () => {
    const reminder = { source: "server_push", kind: "item_reminder", itemId: "x", fireAt: "y" };
    assert.equal(isWidgetRefreshPushPayload({ data: { dataString: JSON.stringify(reminder) } }), false);
    assert.equal(isWidgetRefreshPushPayload({ actionIdentifier: "x", notification: {}, data: {} }), false);
    assert.equal(isWidgetRefreshPushPayload({ data: { dataString: "{" } }), false);
    assert.equal(isWidgetRefreshPushPayload(null), false);
  });
});

describe("widget redraw (background tasks)", () => {
  it("draws every widget and only returns after all draws and a native barrier", async () => {
    const log: string[] = [];
    const n = await redrawAllWidgets({
      listWidgets: async () => {
        log.push("list");
        return [{ widgetId: 1 }, { widgetId: 2 }];
      },
      drawOne: async (info) => {
        await new Promise((r) => setTimeout(r, 5));
        log.push(`draw${info.widgetId}`);
      },
    });
    assert.equal(n, 2);
    assert.deepEqual(log, ["list", "draw1", "draw2", "list"]);
  });
  it("keeps drawing the other widgets when one fails, and skips the barrier with no widgets", async () => {
    const drawn: number[] = [];
    let lists = 0;
    const n = await redrawAllWidgets({
      listWidgets: async () => {
        lists += 1;
        return [{ widgetId: 1 }, { widgetId: 2 }];
      },
      drawOne: async (info) => {
        if (info.widgetId === 1) throw new Error("boom");
        drawn.push(info.widgetId);
      },
    });
    assert.equal(n, 1);
    assert.deepEqual(drawn, [2]);
    let empty = 0;
    assert.equal(await redrawAllWidgets({ listWidgets: async () => (empty++, []), drawOne: async () => undefined }), 0);
    assert.equal(empty, 1);
    assert.equal(lists, 2);
  });
});

describe("widget header buttons", () => {
  it("meet the 48dp touch target and keep the icon inside the visible circle", () => {
    assert.ok(WIDGET_HEADER_TOUCH_DP >= 48);
    assert.ok(WIDGET_HEADER_BUTTON_DP <= WIDGET_HEADER_TOUCH_DP);
    assert.ok(WIDGET_HEADER_ICON_DP >= 20 && WIDGET_HEADER_ICON_DP < WIDGET_HEADER_BUTTON_DP);
  });
});
