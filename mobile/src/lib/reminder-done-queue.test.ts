import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  appendDoneLog,
  attemptPendingDone,
  createSerialQueue,
  decideAfterAttempt,
  DONE_LOG_MAX_ENTRIES,
  parseDoneLog,
  parsePendingDones,
  PENDING_DONE_MAX_AGE_MS,
  removePendingDone,
  upsertPendingDone,
  type AttemptDeps,
  type PendingDone,
} from "./reminder-done-queue.ts";

const here = dirname(fileURLToPath(import.meta.url));
const ITEM = "8176434e-0000-4000-8000-000000000001";
const entry = (over: Partial<PendingDone> = {}): PendingDone => ({
  itemId: ITEM,
  token: "v1.u.1.sig",
  tappedAt: 1_000,
  attempts: 0,
  ...over,
});

function deps(over: Partial<AttemptDeps> & { calls?: string[] } = {}): AttemptDeps & { calls: string[] } {
  const calls = over.calls ?? [];
  return {
    calls,
    signed: over.signed ?? (async () => { calls.push("signed"); return "applied"; }),
    session: over.session ?? (async () => { calls.push("session"); return true; }),
    readState: over.readState ?? (async () => { calls.push("read"); return "open"; }),
    log: (e) => calls.push(`log:${e}`),
  };
}

describe("parsePendingDones", () => {
  it("parses a stored JSON list and skips junk", () => {
    const raw = JSON.stringify([entry(), { itemId: "" }, null, { itemId: "x" }, { ...entry({ itemId: "b", token: null }), notified: true }]);
    const list = parsePendingDones(raw);
    assert.equal(list.length, 2);
    assert.equal(list[1].token, null);
    assert.equal(list[1].notified, true);
  });
  it("returns [] for bad input", () => {
    assert.deepEqual(parsePendingDones("{"), []);
    assert.deepEqual(parsePendingDones(null), []);
    assert.deepEqual(parsePendingDones('{"a":1}'), []);
  });
});

describe("upsert / remove", () => {
  it("keeps one entry per item, earliest tap, newest token", () => {
    let list = upsertPendingDone([], entry({ token: null, tappedAt: 5 }));
    list = upsertPendingDone(list, entry({ token: "new", tappedAt: 9 }));
    assert.equal(list.length, 1);
    assert.equal(list[0].tappedAt, 5);
    assert.equal(list[0].token, "new");
    assert.deepEqual(removePendingDone(list, ITEM), []);
  });
});

describe("attemptPendingDone", () => {
  it("signed success: confirmed without touching the session", async () => {
    const d = deps();
    assert.equal(await attemptPendingDone(entry(), d), "confirmed");
    assert.ok(!d.calls.includes("session"));
  });

  it("starts the signed request before the first await", () => {
    const d = deps();
    void attemptPendingDone(entry(), d);
    assert.equal(d.calls[0], "signed");
  });

  it("9 Dec: signed answer lost in a freeze, session PATCH hits 0 rows → confirmed, no notice", async () => {
    const d = deps({
      signed: async () => { throw new Error("reminder_done_write_timeout"); },
      session: async () => false,
    });
    const result = await attemptPendingDone(entry(), d);
    assert.equal(result, "confirmed");
    assert.equal(decideAfterAttempt(entry(), result, 2_000).action, "clear");
  });

  it("no token (old push): goes straight to the session", async () => {
    const d = deps();
    assert.equal(await attemptPendingDone(entry({ token: null }), d), "confirmed");
    assert.ok(!d.calls.includes("signed"));
    assert.ok(d.calls.includes("session"));
  });

  it("both writes fail but the item reads as done → confirmed", async () => {
    const d = deps({
      signed: async () => null,
      session: async () => { throw new Error("net"); },
      readState: async () => "settled",
    });
    assert.equal(await attemptPendingDone(entry(), d), "confirmed");
  });

  it("both writes fail and the item reads open → still_open", async () => {
    const d = deps({
      signed: async () => null,
      session: async () => { throw new Error("net"); },
      readState: async () => "open",
    });
    assert.equal(await attemptPendingDone(entry(), d), "still_open");
  });

  it("offline: nothing answers → unknown (no notice, retried later)", async () => {
    const fail = async () => { throw new Error("Network request failed"); };
    const d = deps({ signed: fail, session: fail, readState: fail });
    const result = await attemptPendingDone(entry(), d);
    assert.equal(result, "unknown");
    const decision = decideAfterAttempt(entry(), result, 2_000);
    assert.equal(decision.action, "keep");
  });
});

describe("decideAfterAttempt", () => {
  it("notice only once, only when proven open", () => {
    const first = decideAfterAttempt(entry(), "still_open", 2_000);
    assert.equal(first.action, "notify_keep");
    assert.ok(first.action === "notify_keep" && first.entry.notified && first.entry.attempts === 1);
    const again = decideAfterAttempt(entry({ notified: true }), "still_open", 3_000);
    assert.equal(again.action, "keep");
  });
  it("drops a stale entry, notifying only if it never did", () => {
    const late = 1_000 + PENDING_DONE_MAX_AGE_MS + 1;
    assert.deepEqual(decideAfterAttempt(entry(), "unknown", late), { action: "drop", notify: true });
    assert.deepEqual(decideAfterAttempt(entry({ notified: true }), "unknown", late), { action: "drop", notify: false });
  });
});

describe("done log", () => {
  it("is a bounded ring with short item ids", () => {
    let log = parseDoneLog(undefined);
    for (let i = 0; i < DONE_LOG_MAX_ENTRIES + 5; i++) log = appendDoneLog(log, { at: i, item: ITEM, event: `e${i}` });
    assert.equal(log.length, DONE_LOG_MAX_ENTRIES);
    assert.equal(log[0].event, "e5");
    assert.equal(log[0].item, "8176434e");
    assert.equal(parseDoneLog(JSON.stringify(log)).length, DONE_LOG_MAX_ENTRIES);
    assert.deepEqual(parseDoneLog("x"), []);
  });
});

describe("createSerialQueue", () => {
  it("runs jobs one after another, even after a failure", async () => {
    const serial = createSerialQueue();
    const order: string[] = [];
    const a = serial(async () => { await new Promise((r) => setTimeout(r, 10)); order.push("a"); });
    const b = serial(async () => { order.push("b"); throw new Error("x"); });
    const c = serial(async () => { order.push("c"); });
    await a; await b.catch(() => undefined); await c;
    assert.deepEqual(order, ["a", "b", "c"]);
  });
});

describe("handler wiring", () => {
  const handler = readFileSync(join(here, "reminder-notification-handler.ts"), "utf8");
  it("never pre-schedules the failure notice in the OS (false notices after a freeze)", () => {
    assert.ok(!handler.includes("TIME_INTERVAL"));
    assert.ok(!handler.includes("beforeSession"));
  });
  it("persists the tap and flushes pending dones on background wakes", () => {
    assert.match(handler, /attemptPendingDone/);
    assert.match(handler, /flushPendingReminderDones/);
  });
});
