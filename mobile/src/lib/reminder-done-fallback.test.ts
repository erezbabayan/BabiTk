import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildReminderDoneFallbackNotification,
  confirmReminderDoneOutcome,
  reminderDoneItemState,
  REMINDER_DONE_FALLBACK_DELAY_SECONDS,
  REMINDER_DONE_VERIFY_TIMEOUT_MS,
  REMINDER_DONE_WRITE_TIMEOUT_MS,
  reminderDoneFallbackAfterWrite,
  reminderDoneFallbackIdentifier,
  reminderDoneWriteOutcomeFromError,
  REMINDER_DONE_FAILED_BODY,
  REMINDER_DONE_FAILED_TITLE,
  REMINDER_DONE_FALLBACK_SOURCE,
  ReminderDoneWriteTimeoutError,
  withDeadline,
} from "./reminder-done-fallback.ts";

const ITEM = "fc6d05ff-5749-44e8-92db-2328b4eccc55";

describe("reminder done fallback (background «בוצע»)", () => {
  it("builds a local notice whose tap can open the item", () => {
    const notice = buildReminderDoneFallbackNotification(ITEM);
    assert.equal(notice.identifier, reminderDoneFallbackIdentifier(ITEM));
    assert.equal(notice.title, REMINDER_DONE_FAILED_TITLE);
    assert.equal(notice.body, REMINDER_DONE_FAILED_BODY);
    assert.equal(notice.title, "לא הצלחנו לסמן כבוצע");
    assert.equal(notice.body, "לחץ לפתיחה");
    assert.deepEqual(notice.data, { source: REMINDER_DONE_FALLBACK_SOURCE, itemId: ITEM });
    assert.ok(notice.data.itemId);
  });

  it("cancels the safety notice after a successful write or a no-op", () => {
    assert.equal(reminderDoneFallbackAfterWrite("applied"), "cancel");
    assert.equal(reminderDoneFallbackAfterWrite("no_change"), "cancel");
  });

  it("presents the safety notice after a failed or timed-out write", () => {
    assert.equal(reminderDoneFallbackAfterWrite("failed"), "present");
    assert.equal(reminderDoneFallbackAfterWrite("timeout"), "present");
    assert.equal(reminderDoneWriteOutcomeFromError(new ReminderDoneWriteTimeoutError()), "timeout");
    assert.equal(reminderDoneWriteOutcomeFromError(new Error("network")), "failed");
  });

  it("withDeadline resolves when the write finishes in time (success path)", async () => {
    const value = await withDeadline(Promise.resolve("applied"), 50);
    assert.equal(value, "applied");
  });

  it("withDeadline times out when the write does not finish (failure path)", async () => {
    const hung = new Promise<string>(() => {
      /* never settles */
    });
    await assert.rejects(() => withDeadline(hung, 20), ReminderDoneWriteTimeoutError);
  });

  it("keeps the OS safety notice later than write + read-back, so it cannot race a landing write", () => {
    assert.ok(
      REMINDER_DONE_FALLBACK_DELAY_SECONDS * 1000 >
        REMINDER_DONE_WRITE_TIMEOUT_MS + REMINDER_DONE_VERIFY_TIMEOUT_MS,
    );
  });

  it("classifies the item state: gone, deleted, note, completed are settled; inbox/pending task is open", () => {
    assert.equal(reminderDoneItemState(null), "settled");
    assert.equal(reminderDoneItemState({ status: "pending", is_actionable: true, deleted_at: "2026-12-03T10:00:00Z" }), "settled");
    assert.equal(reminderDoneItemState({ status: "pending", is_actionable: false, deleted_at: null }), "settled");
    assert.equal(reminderDoneItemState({ status: "completed", is_actionable: true, deleted_at: null }), "settled");
    assert.equal(reminderDoneItemState({ status: "archived", is_actionable: true, deleted_at: null }), "settled");
    assert.equal(reminderDoneItemState({ status: "pending", is_actionable: true, deleted_at: null }), "open");
    assert.equal(reminderDoneItemState({ status: "inbox", is_actionable: true, deleted_at: null }), "open");
  });

  it("a timed-out write whose item is already completed is not reported as a failure", async () => {
    const outcome = await confirmReminderDoneOutcome("timeout", async () => "settled");
    assert.equal(outcome, "no_change");
    assert.equal(reminderDoneFallbackAfterWrite(outcome), "cancel");
  });

  it("a failed write whose item was completed/deleted elsewhere is treated as success", async () => {
    const outcome = await confirmReminderDoneOutcome("failed", async () => reminderDoneItemState(null));
    assert.equal(reminderDoneFallbackAfterWrite(outcome), "cancel");
  });

  it("still reports a failure when the item is really still open", async () => {
    const outcome = await confirmReminderDoneOutcome("failed", async () => "open");
    assert.equal(outcome, "failed");
    assert.equal(reminderDoneFallbackAfterWrite(outcome), "present");
  });

  it("still reports a failure when the read-back errors or hangs (offline / no session)", async () => {
    const offline = await confirmReminderDoneOutcome("failed", async () => {
      throw new Error("network");
    });
    assert.equal(offline, "failed");
    const hung = await confirmReminderDoneOutcome(
      "timeout",
      () => new Promise(() => undefined),
      20,
    );
    assert.equal(hung, "timeout");
  });

  it("does not read back after a successful write or a no-op", async () => {
    let reads = 0;
    const read = async () => {
      reads += 1;
      return "open" as const;
    };
    assert.equal(await confirmReminderDoneOutcome("applied", read), "applied");
    assert.equal(await confirmReminderDoneOutcome("no_change", read), "no_change");
    assert.equal(reads, 0);
  });
});
