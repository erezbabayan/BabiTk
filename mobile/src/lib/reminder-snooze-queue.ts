/**
 * Snooze buttons on reminder notifications («עוד שעה» / «מחר 09:00») that are
 * never lost (21 Dec: «מחר 09:00» opened the app and did not snooze).
 *
 * Like «בוצע», every snooze tap is persisted first, attempted at once in the
 * background, and retried on the next JS wake (app start, return to foreground,
 * widget push, next reminder) until the server confirms the write. The target
 * instant is fixed at tap time, so a retry hours later still lands on the time
 * the user asked for.
 * Pure helpers, no React Native imports, so node tests can load them.
 */

export const PENDING_SNOOZE_STORAGE_KEY = "babitk.reminder.snooze.pending";
/** After this a stale snooze is dropped: applying it late would move the item unexpectedly. */
export const PENDING_SNOOZE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const PENDING_SNOOZE_MAX_ENTRIES = 50;

export type ReminderSnoozeKind = "hour" | "tomorrow";

export type PendingSnooze = {
  itemId: string;
  kind: ReminderSnoozeKind;
  /** ISO instant computed when the button was tapped. */
  dueAt: string;
  tappedAt: number;
  attempts: number;
};

/** applied = written now; no_change = item gone / completed / archived / deleted (nothing to do). */
export type SnoozeWriteResult = "applied" | "no_change";

export function parsePendingSnoozes(raw: unknown): PendingSnooze[] {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const out: PendingSnooze[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    if (typeof r.itemId !== "string" || !r.itemId.trim()) continue;
    if (r.kind !== "hour" && r.kind !== "tomorrow") continue;
    if (typeof r.dueAt !== "string" || !Number.isFinite(Date.parse(r.dueAt))) continue;
    if (typeof r.tappedAt !== "number" || !Number.isFinite(r.tappedAt)) continue;
    out.push({
      itemId: r.itemId.trim(),
      kind: r.kind,
      dueAt: r.dueAt,
      tappedAt: r.tappedAt,
      attempts: typeof r.attempts === "number" && r.attempts >= 0 ? Math.floor(r.attempts) : 0,
    });
  }
  return out;
}

/** One pending snooze per item: the latest tap wins (its kind, target and time). */
export function upsertPendingSnooze(
  list: readonly PendingSnooze[],
  entry: PendingSnooze,
): PendingSnooze[] {
  const existing = list.find((e) => e.itemId === entry.itemId);
  const keep = existing && existing.tappedAt > entry.tappedAt ? existing : { ...entry };
  const rest = list.filter((e) => e.itemId !== entry.itemId);
  return [...rest, keep].slice(-PENDING_SNOOZE_MAX_ENTRIES);
}

/** Remove only the exact tap (a newer tap for the same item stored meanwhile stays). */
export function removePendingSnooze(
  list: readonly PendingSnooze[],
  entry: Pick<PendingSnooze, "itemId" | "tappedAt">,
): PendingSnooze[] {
  return list.filter((e) => !(e.itemId === entry.itemId && e.tappedAt === entry.tappedAt));
}

export function bumpPendingSnooze(
  list: readonly PendingSnooze[],
  entry: Pick<PendingSnooze, "itemId" | "tappedAt">,
): PendingSnooze[] {
  return list.map((e) =>
    e.itemId === entry.itemId && e.tappedAt === entry.tappedAt ? { ...e, attempts: e.attempts + 1 } : e,
  );
}

export function isPendingSnoozeStale(entry: PendingSnooze, now: number): boolean {
  return now - entry.tappedAt > PENDING_SNOOZE_MAX_AGE_MS;
}

export type SnoozeAttemptDeps = {
  /** Read the item and write the snooze patch for entry.dueAt. Throws when it cannot (no session / network). */
  write: (entry: PendingSnooze) => Promise<SnoozeWriteResult>;
  log?: (event: string) => void;
};

/**
 * One attempt. "settled" = confirmed by the server (applied, or nothing to do);
 * "retry" = no answer, keep for the next wake.
 */
export async function attemptPendingSnooze(
  entry: PendingSnooze,
  deps: SnoozeAttemptDeps,
): Promise<"settled" | "retry"> {
  try {
    const result = await deps.write(entry);
    deps.log?.(`snooze_${entry.kind}_${result}`);
    return "settled";
  } catch (error) {
    const label = error instanceof Error && error.message ? error.message.slice(0, 60) : "unknown";
    deps.log?.(`snooze_${entry.kind}_error:${label}`);
    return "retry";
  }
}
