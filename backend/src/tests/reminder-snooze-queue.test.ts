import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  attemptPendingSnooze,
  bumpPendingSnooze,
  isPendingSnoozeStale,
  parsePendingSnoozes,
  PENDING_SNOOZE_MAX_AGE_MS,
  removePendingSnooze,
  upsertPendingSnooze,
  type PendingSnooze,
} from "../../../mobile/src/lib/reminder-snooze-queue.ts";
import {
  buildReminderActionPatch,
  parseReminderAction,
  REMINDER_ACTION_DONE,
  REMINDER_ACTION_SNOOZE_HOUR,
  REMINDER_ACTION_SNOOZE_TOMORROW,
  DEFAULT_NOTIFICATION_ACTION,
  reminderSnoozeDueAt,
  type ReminderActionItem,
} from "../../../mobile/src/lib/reminder-notification-actions.ts";
import { getZonedParts } from "../../../shared/ingest/timezone.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function entry(overrides: Partial<PendingSnooze> = {}): PendingSnooze {
  return {
    itemId: "item-1",
    kind: "tomorrow",
    dueAt: "2026-12-22T07:00:00.000Z",
    tappedAt: 1_766_318_400_000,
    attempts: 0,
    ...overrides,
  };
}

function task(overrides: Partial<ReminderActionItem> = {}): ReminderActionItem {
  return {
    id: "item-1",
    title: "להתקשר לרואה חשבון",
    content: "",
    is_actionable: true,
    status: "pending",
    due_date: "2026-12-21T10:00:00.000Z",
    metadata: { reminder_manual: true, reminder_sent: true },
    deleted_at: null,
    ...overrides,
  };
}

/** Simulated phone: persisted queue + a server that can be unreachable / session not ready. */
function phone() {
  let stored: PendingSnooze[] = [];
  const writes: { itemId: string; dueAt: string }[] = [];
  let online = true;
  return {
    writes,
    setOnline(v: boolean) {
      online = v;
    },
    pending: () => stored,
    async tap(itemId: string, kind: "hour" | "tomorrow", at: Date) {
      const e: PendingSnooze = {
        itemId,
        kind,
        dueAt: reminderSnoozeDueAt(kind, at),
        tappedAt: at.getTime(),
        attempts: 0,
      };
      stored = upsertPendingSnooze(stored, e);
      await this.attempt(e);
    },
    async attempt(e: PendingSnooze) {
      const result = await attemptPendingSnooze(e, {
        write: async (x) => {
          if (!online) throw new Error("reminder_snooze_no_session");
          const patch = buildReminderActionPatch(task({ id: x.itemId }), x.kind, new Date(), x.dueAt);
          if (!patch) return "no_change";
          writes.push({ itemId: x.itemId, dueAt: patch.due_date ?? "" });
          return "applied";
        },
      });
      stored = result === "settled" ? removePendingSnooze(stored, e) : bumpPendingSnooze(stored, e);
    },
    async wake() {
      for (const e of [...stored]) await this.attempt(e);
    },
  };
}

describe("pending snooze storage", () => {
  it("parses valid entries and drops junk", () => {
    const raw = JSON.stringify([entry(), { itemId: "x", kind: "week", dueAt: "2026-01-01T00:00:00Z", tappedAt: 1 }, null, "a"]);
    assert.deepEqual(parsePendingSnoozes(raw), [entry()]);
    assert.deepEqual(parsePendingSnoozes("not json"), []);
    assert.deepEqual(parsePendingSnoozes(null), []);
  });

  it("one entry per item, latest tap wins", () => {
    const first = entry({ kind: "hour", tappedAt: 100 });
    const second = entry({ kind: "tomorrow", tappedAt: 200 });
    assert.deepEqual(upsertPendingSnooze([first], second), [second]);
    assert.deepEqual(upsertPendingSnooze([second], first), [second]);
    const other = entry({ itemId: "item-2" });
    assert.equal(upsertPendingSnooze([second], other).length, 2);
  });

  it("removing a settled tap keeps a newer tap for the same item", () => {
    const older = entry({ tappedAt: 100 });
    const newer = entry({ tappedAt: 200, kind: "hour" });
    assert.deepEqual(removePendingSnooze([newer], older), [newer]);
    assert.deepEqual(removePendingSnooze([older], older), []);
  });

  it("bumps attempts and expires after a day", () => {
    assert.equal(bumpPendingSnooze([entry()], entry())[0]?.attempts, 1);
    assert.equal(isPendingSnoozeStale(entry(), entry().tappedAt + PENDING_SNOOZE_MAX_AGE_MS + 1), true);
    assert.equal(isPendingSnoozeStale(entry(), entry().tappedAt + 60_000), false);
  });
});

describe("every reminder button end to end", () => {
  it("«מחר 09:00» writes tomorrow 09:00 Asia/Jerusalem and clears the pending entry", async () => {
    const p = phone();
    await p.tap("item-1", "tomorrow", new Date("2026-12-21T18:30:00.000Z")); // 20:30 IL, winter
    assert.equal(p.writes.length, 1);
    const parts = getZonedParts(new Date(p.writes[0]!.dueAt), "Asia/Jerusalem");
    assert.deepEqual([parts.day, parts.hour, parts.minute], [22, 9, 0]);
    assert.deepEqual(p.pending(), []);
  });

  it("«מחר 09:00» stays 09:00 local across the DST changes", async () => {
    for (const at of ["2026-03-26T20:00:00.000Z", "2026-10-24T20:00:00.000Z", "2026-07-01T10:00:00.000Z"]) {
      const p = phone();
      await p.tap("item-1", "tomorrow", new Date(at));
      const parts = getZonedParts(new Date(p.writes[0]!.dueAt), "Asia/Jerusalem");
      assert.deepEqual([parts.hour, parts.minute], [9, 0], at);
    }
  });

  it("«עוד שעה» writes one hour after the tap", async () => {
    const p = phone();
    await p.tap("item-1", "hour", new Date("2026-12-21T10:15:00.000Z"));
    assert.equal(Date.parse(p.writes[0]!.dueAt), Date.parse("2026-12-21T11:15:00.000Z"));
  });

  it("a snooze tapped before the session is ready is kept and applied on the next wake, at the tapped target", async () => {
    const p = phone();
    p.setOnline(false);
    await p.tap("item-1", "tomorrow", new Date("2026-12-21T21:50:00.000Z")); // 23:50 IL
    assert.equal(p.writes.length, 0);
    assert.equal(p.pending().length, 1);
    assert.equal(p.pending()[0]?.attempts, 1);
    p.setOnline(true);
    await p.wake(); // e.g. next morning after midnight: target must still be 22 Dec 09:00
    assert.equal(p.writes.length, 1);
    assert.equal(Date.parse(p.writes[0]!.dueAt), Date.parse("2026-12-22T07:00:00.000Z"));
    assert.deepEqual(p.pending(), []);
  });

  it("button identifiers and the body tap map to distinct actions", () => {
    assert.equal(parseReminderAction(REMINDER_ACTION_DONE), "done");
    assert.equal(parseReminderAction(REMINDER_ACTION_SNOOZE_HOUR), "hour");
    assert.equal(parseReminderAction(REMINDER_ACTION_SNOOZE_TOMORROW), "tomorrow");
    assert.equal(parseReminderAction(DEFAULT_NOTIFICATION_ACTION), "open");
  });
});

describe("handler wiring", () => {
  const handler = readFileSync(path.join(root, "mobile/src/lib/reminder-notification-handler.ts"), "utf8");
  const hook = readFileSync(path.join(root, "mobile/src/hooks/useReminderNotificationResponses.ts"), "utf8");

  it("persists every snooze tap before writing and retries unconfirmed ones", () => {
    assert.match(handler, /upsertPendingSnooze\(list, entry\)/);
    assert.match(handler, /flushPendingReminderSnoozes/);
  });

  it("a missing session makes a snooze retry instead of a silent no-op", () => {
    assert.ok(!/action === "done"\) throw new Error\("reminder_done_no_session"\);\s*return false;/.test(handler));
    assert.match(handler, /reminder_snooze_no_session/);
  });

  it("flushes pending snoozes on app start and on return to foreground", () => {
    assert.equal((hook.match(/flushPendingReminderSnoozes\(\)/g) ?? []).length, 2);
  });

  it("a body tap still opens the item", () => {
    assert.match(hook, /action === "open"/);
    assert.match(hook, /openRef\.current\(itemId\)/);
  });
});
