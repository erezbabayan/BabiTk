/**
 * Pure helpers for «בוצע» on the Android reminder tray button:
 * the write runs in the background (opensAppToForeground: false) and a delayed
 * local notification is the safety net if the process is frozen mid-update
 * (the #243 failure). No React Native imports, so tests can load it.
 */

export const REMINDER_DONE_WRITE_TIMEOUT_MS = 15_000;
/** Read-back after a failed/timed-out write: «did it land anyway?». */
export const REMINDER_DONE_VERIFY_TIMEOUT_MS = 5_000;
/** OS-scheduled delay so the notice still appears if the JS task is killed. */
/** Must stay above write deadline + verify deadline, or the notice races a write that is still landing. */
export const REMINDER_DONE_FALLBACK_DELAY_SECONDS = 30;

export const REMINDER_DONE_FALLBACK_SOURCE = "reminder_done_fallback";
export const REMINDER_DONE_FAILED_TITLE = "לא הצלחנו לסמן כבוצע";
export const REMINDER_DONE_FAILED_BODY = "לחץ לפתיחה";

export class ReminderDoneWriteTimeoutError extends Error {
  constructor() {
    super("reminder_done_write_timeout");
    this.name = "ReminderDoneWriteTimeoutError";
  }
}

export function reminderDoneFallbackIdentifier(itemId: string): string {
  return `reminder_done_fallback_${itemId}`;
}

export type ReminderDoneFallbackNotification = {
  identifier: string;
  title: string;
  body: string;
  data: { source: typeof REMINDER_DONE_FALLBACK_SOURCE; itemId: string };
};

/** Local notice: body tap opens the item (DEFAULT action + itemId in data). */
export function buildReminderDoneFallbackNotification(
  itemId: string,
): ReminderDoneFallbackNotification {
  return {
    identifier: reminderDoneFallbackIdentifier(itemId),
    title: REMINDER_DONE_FAILED_TITLE,
    body: REMINDER_DONE_FAILED_BODY,
    data: { source: REMINDER_DONE_FALLBACK_SOURCE, itemId },
  };
}

export type ReminderDoneWriteOutcome = "applied" | "no_change" | "failed" | "timeout";

export function reminderDoneWriteOutcomeFromError(error: unknown): "failed" | "timeout" {
  return error instanceof ReminderDoneWriteTimeoutError ? "timeout" : "failed";
}

/**
 * After the write attempt: cancel the delayed safety notice, or show it now.
 * «no_change» (already done / not a task) is not a failure — drop the notice.
 */
export function reminderDoneFallbackAfterWrite(
  outcome: ReminderDoneWriteOutcome,
): "cancel" | "present" {
  return outcome === "applied" || outcome === "no_change" ? "cancel" : "present";
}

/** Reject after `ms` if `promise` has not settled. The original promise is not cancelled. */
export function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ReminderDoneWriteTimeoutError()), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export type ReminderDoneItemState = "open" | "settled";

/**
 * Is there still something to mark? A missing row, a deleted row, a note, or a
 * task that is already completed/archived is «settled»: the user's goal («בוצע»)
 * already holds, so it must never be reported as a failure.
 */
export function reminderDoneItemState(
  row: { status?: string | null; is_actionable?: boolean | null; deleted_at?: string | null } | null | undefined,
): ReminderDoneItemState {
  if (!row) return "settled";
  if (row.deleted_at) return "settled";
  if (row.is_actionable === false) return "settled";
  return row.status === "inbox" || row.status === "pending" ? "open" : "settled";
}

/**
 * A failed or timed-out write is not proof the item is still open: the request
 * may have landed after our deadline, or the item was completed elsewhere
 * (WhatsApp, web). Read it back before telling the user we failed. If the
 * read-back itself fails the original outcome stands (notice is shown).
 */
export async function confirmReminderDoneOutcome(
  outcome: ReminderDoneWriteOutcome,
  readState: () => Promise<ReminderDoneItemState>,
  verifyTimeoutMs: number = REMINDER_DONE_VERIFY_TIMEOUT_MS,
): Promise<ReminderDoneWriteOutcome> {
  if (outcome !== "failed" && outcome !== "timeout") return outcome;
  try {
    const state = await withDeadline(readState(), verifyTimeoutMs);
    return state === "settled" ? "no_change" : outcome;
  } catch {
    return outcome;
  }
}
