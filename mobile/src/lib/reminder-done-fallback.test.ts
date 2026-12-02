import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildReminderDoneFallbackNotification,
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
});
