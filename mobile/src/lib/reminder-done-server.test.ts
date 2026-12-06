import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildReminderDoneServerRequest,
  completeReminderDone,
  REMINDER_DONE_FAST_TIMEOUT_MS,
  reminderDoneOutcomeFromServer,
  reminderDoneTap,
  reminderDoneTokenFromContent,
} from "./reminder-done-server.ts";
import {
  REMINDER_DONE_FALLBACK_DELAY_SECONDS,
  REMINDER_DONE_VERIFY_TIMEOUT_MS,
  REMINDER_DONE_WRITE_TIMEOUT_MS,
} from "./reminder-done-fallback.ts";

const ITEM = "20bda073-ce97-4b2e-98ca-486635210fda";
const TOKEN = "v1.bf7471b3-1864-44c5-aeb7-3e168571d5b4.1765000000.sig";

describe("signed one-request «בוצע» (mobile)", () => {
  it("reads the token from parsed data and from the raw background dataString", () => {
    assert.equal(reminderDoneTokenFromContent({ data: { itemId: ITEM, doneToken: TOKEN } }), TOKEN);
    assert.equal(
      reminderDoneTokenFromContent({ dataString: JSON.stringify({ itemId: ITEM, doneToken: TOKEN }) }),
      TOKEN,
    );
    assert.equal(reminderDoneTokenFromContent({ data: { itemId: ITEM } }), null);
    assert.equal(reminderDoneTokenFromContent({ dataString: "{bad" }), null);
    assert.equal(reminderDoneTokenFromContent(null), null);
  });

  it("posts action+itemId+token to the reminder-action function, never a session token", () => {
    const { url, init } = buildReminderDoneServerRequest("https://x.supabase.co/", ITEM, TOKEN, "anon");
    assert.equal(url, "https://x.supabase.co/functions/v1/reminder-action");
    assert.equal(init.method, "POST");
    assert.deepEqual(JSON.parse(init.body), { action: "done", itemId: ITEM, token: TOKEN });
    assert.equal(init.headers.apikey, "anon");
    assert.equal("Authorization" in init.headers, false);
  });

  it("maps server answers: completed / already_done confirm; anything else is unconfirmed", () => {
    assert.equal(reminderDoneOutcomeFromServer(200, { ok: true, result: "completed" }), "applied");
    assert.equal(reminderDoneOutcomeFromServer(200, { ok: true, result: "already_done" }), "no_change");
    assert.equal(reminderDoneOutcomeFromServer(401, { ok: false, error: "expired" }), null);
    assert.equal(reminderDoneOutcomeFromServer(404, null), null);
    assert.equal(reminderDoneOutcomeFromServer(500, { ok: false }), null);
  });

  it("fast path confirms without touching the session path", async () => {
    let sessionCalls = 0;
    const result = await completeReminderDone({
      token: TOKEN,
      fast: async () => "applied",
      session: async () => {
        sessionCalls += 1;
        return "failed";
      },
    });
    assert.deepEqual(result, { outcome: "applied", via: "signed" });
    assert.equal(sessionCalls, 0);
  });

  it("already done via the server is a success (no notice)", async () => {
    const result = await completeReminderDone({
      token: TOKEN,
      fast: async () => "no_change",
      session: async () => "failed",
    });
    assert.equal(result.outcome, "no_change");
  });

  it("falls back to the session path on network error, unconfirmed answer, or timeout", async () => {
    const errors: unknown[] = [];
    const net = await completeReminderDone({
      token: TOKEN,
      fast: async () => {
        throw new Error("Network request failed");
      },
      session: async () => "applied",
      onFastError: (e) => errors.push(e),
    });
    assert.deepEqual(net, { outcome: "applied", via: "session" });
    assert.equal(errors.length, 1);

    const unconfirmed = await completeReminderDone({
      token: TOKEN,
      fast: async () => null,
      session: async () => "failed",
    });
    assert.deepEqual(unconfirmed, { outcome: "failed", via: "session" });

    const hung = await completeReminderDone({
      token: TOKEN,
      fast: () => new Promise(() => undefined),
      session: async () => "timeout",
      fastTimeoutMs: 20,
    });
    assert.deepEqual(hung, { outcome: "timeout", via: "session" });
  });

  it("old reminders without a token use the session path only", async () => {
    let fastCalls = 0;
    const result = await completeReminderDone({
      token: null,
      fast: async () => {
        fastCalls += 1;
        return "applied";
      },
      session: async () => "applied",
    });
    assert.deepEqual(result, { outcome: "applied", via: "session" });
    assert.equal(fastCalls, 0);
  });

  it("OS safety notice stays later than fast path + session write + read-back", () => {
    assert.ok(
      REMINDER_DONE_FALLBACK_DELAY_SECONDS * 1000 >
        REMINDER_DONE_FAST_TIMEOUT_MS + REMINDER_DONE_WRITE_TIMEOUT_MS + REMINDER_DONE_VERIFY_TIMEOUT_MS,
    );
  });

  it("signed success never schedules the OS safety notice (no false «לא הצלחנו» if frozen after the write)", async () => {
    let scheduled = 0;
    const result = await completeReminderDone({
      token: TOKEN,
      fast: async () => "applied",
      beforeSession: async () => {
        scheduled += 1;
      },
      session: async () => "applied",
    });
    assert.deepEqual(result, { outcome: "applied", via: "signed" });
    assert.equal(scheduled, 0);
    const again = await completeReminderDone({
      token: TOKEN,
      fast: async () => "no_change",
      beforeSession: async () => {
        scheduled += 1;
      },
      session: async () => "applied",
    });
    assert.equal(again.via, "signed");
    assert.equal(scheduled, 0);
  });

  it("the safety notice is scheduled once, before the session path, when falling back or with no token", async () => {
    const order: string[] = [];
    await completeReminderDone({
      token: TOKEN,
      fast: async () => null,
      beforeSession: async () => {
        order.push("schedule");
      },
      session: async () => {
        order.push("session");
        return "applied";
      },
    });
    await completeReminderDone({
      token: null,
      fast: async () => "applied",
      beforeSession: async () => {
        order.push("schedule");
      },
      session: async () => {
        order.push("session");
        return "failed";
      },
    });
    assert.deepEqual(order, ["schedule", "session", "schedule", "session"]);
  });

  it("a failing beforeSession does not block the session write", async () => {
    const result = await completeReminderDone({
      token: null,
      fast: async () => null,
      beforeSession: async () => {
        throw new Error("schedule failed");
      },
      session: async () => "applied",
    });
    assert.deepEqual(result, { outcome: "applied", via: "session" });
  });

  it("tap order: the request starts before the reminder is dismissed, and the dismiss does not wait for the answer", async () => {
    const order: string[] = [];
    let release: (v: string) => void = () => undefined;
    const answer = new Promise<string>((resolve) => {
      release = resolve;
    });
    const tap = reminderDoneTap({
      start: () => {
        order.push("request");
        return answer;
      },
      dismiss: async () => {
        order.push("dismiss");
      },
    });
    await new Promise((r) => setTimeout(r, 5));
    // Answer still pending, reminder already gone (6 Dec: frozen after the write, dismiss never ran).
    assert.deepEqual(order, ["request", "dismiss"]);
    release("applied");
    assert.equal(await tap, "applied");
  });

  it("the signed request leaves synchronously, before any await in the orchestrator", () => {
    let sent = false;
    void completeReminderDone({
      token: TOKEN,
      fast: async () => {
        sent = true;
        return "applied";
      },
      session: async () => "applied",
    });
    assert.equal(sent, true);
  });

  it("a failing dismiss does not lose the write result; a failing write still reaches the caller", async () => {
    assert.equal(
      await reminderDoneTap({
        start: async () => "applied",
        dismiss: async () => {
          throw new Error("dismiss failed");
        },
      }),
      "applied",
    );
    await assert.rejects(() =>
      reminderDoneTap({
        start: async () => {
          throw new Error("boom");
        },
        dismiss: async () => undefined,
      }),
    );
  });
});

