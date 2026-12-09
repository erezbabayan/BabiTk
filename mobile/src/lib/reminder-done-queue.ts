/**
 * «בוצע» that is never lost and never falsely reported (9 Dec).
 *
 * Every tap is persisted as a pending entry, attempted right away (signed
 * request first, then the session PATCH), and retried on the next JS wake
 * (app start, widget push, next reminder) until the server confirms.
 * The failure notice is shown ONLY from a live process and ONLY when a read
 * of the item proves it is still open — never pre-scheduled in the OS, which
 * fired falsely when Android froze the process after a successful write.
 * Pure helpers, no React Native imports, so node tests can load them.
 */

export const PENDING_DONE_STORAGE_KEY = "babitk.reminderDone.pending.v1";
export const DONE_LOG_STORAGE_KEY = "babitk.reminderDone.log.v1";
/** Same as the signed token lifetime; after this a stale entry is dropped. */
export const PENDING_DONE_MAX_AGE_MS = 72 * 60 * 60 * 1000;
export const PENDING_DONE_MAX_ENTRIES = 50;
export const DONE_LOG_MAX_ENTRIES = 40;

export type PendingDone = {
  itemId: string;
  token: string | null;
  tappedAt: number;
  attempts: number;
  notified?: boolean;
};

export type SignedOutcome = "applied" | "no_change" | null;
/** Session conditional PATCH: true = this write completed it, false = 0 rows (already not open). */
export type SessionWrite = boolean;
export type ItemState = "open" | "settled";

/** confirmed = the item is done/gone on the server; still_open = proven open; unknown = no answer. */
export type AttemptResult = "confirmed" | "still_open" | "unknown";

export type DoneLogEntry = { at: number; item: string; event: string };

export function parsePendingDones(raw: unknown): PendingDone[] {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const out: PendingDone[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    if (typeof r.itemId !== "string" || !r.itemId.trim()) continue;
    if (typeof r.tappedAt !== "number" || !Number.isFinite(r.tappedAt)) continue;
    out.push({
      itemId: r.itemId.trim(),
      token: typeof r.token === "string" && r.token ? r.token : null,
      tappedAt: r.tappedAt,
      attempts: typeof r.attempts === "number" && r.attempts >= 0 ? Math.floor(r.attempts) : 0,
      ...(r.notified === true ? { notified: true } : {}),
    });
  }
  return out;
}

/** One entry per item: a newer tap refreshes the token and keeps the earliest tap time. */
export function upsertPendingDone(list: readonly PendingDone[], entry: PendingDone): PendingDone[] {
  const existing = list.find((e) => e.itemId === entry.itemId);
  const merged: PendingDone = existing
    ? {
        ...existing,
        token: entry.token ?? existing.token,
        tappedAt: Math.min(existing.tappedAt, entry.tappedAt),
      }
    : { ...entry };
  const rest = list.filter((e) => e.itemId !== entry.itemId);
  return [...rest, merged].slice(-PENDING_DONE_MAX_ENTRIES);
}

export function removePendingDone(list: readonly PendingDone[], itemId: string): PendingDone[] {
  return list.filter((e) => e.itemId !== itemId);
}

export function replacePendingDone(list: readonly PendingDone[], entry: PendingDone): PendingDone[] {
  return list.map((e) => (e.itemId === entry.itemId ? entry : e));
}

export type PendingDecision =
  | { action: "clear" }
  | { action: "keep"; entry: PendingDone }
  | { action: "notify_keep"; entry: PendingDone }
  | { action: "drop"; notify: boolean };

/**
 * After one attempt. Notice only when the item is PROVEN still open (read
 * succeeded), at most once per entry. No answer (offline / frozen / no session)
 * keeps the entry for the next wake; a stale entry is dropped (notice once if
 * it never got one, since the press really did not land).
 */
export function decideAfterAttempt(
  entry: PendingDone,
  result: AttemptResult,
  now: number,
): PendingDecision {
  if (result === "confirmed") return { action: "clear" };
  const next: PendingDone = { ...entry, attempts: entry.attempts + 1 };
  const stale = now - entry.tappedAt > PENDING_DONE_MAX_AGE_MS;
  if (stale) return { action: "drop", notify: !entry.notified };
  if (result === "still_open" && !entry.notified) {
    return { action: "notify_keep", entry: { ...next, notified: true } };
  }
  return { action: "keep", entry: next };
}

export type AttemptDeps = {
  /** Signed one-request write (no session). Must start the request synchronously. */
  signed: (token: string) => Promise<SignedOutcome>;
  /** Session conditional PATCH. Throws when there is no session / network. */
  session: () => Promise<SessionWrite>;
  /** Read the item with the session. Throws when it cannot answer. */
  readState: () => Promise<ItemState>;
  log?: (event: string) => void;
};

function errorLabel(error: unknown): string {
  if (error instanceof Error && error.message) return error.message.slice(0, 60);
  return "unknown";
}

/**
 * One attempt for one pending entry. The signed request is started before the
 * first await, so a tap that is frozen a moment later has still sent it.
 */
export async function attemptPendingDone(entry: PendingDone, deps: AttemptDeps): Promise<AttemptResult> {
  const log = deps.log ?? (() => undefined);
  const signedPending = entry.token ? deps.signed(entry.token) : null;
  if (signedPending) {
    try {
      const signed = await signedPending;
      if (signed === "applied" || signed === "no_change") {
        log(`signed_${signed}`);
        return "confirmed";
      }
      log("signed_unconfirmed");
    } catch (error) {
      log(`signed_error:${errorLabel(error)}`);
    }
  }
  try {
    const wrote = await deps.session();
    // 0 rows on the conditional PATCH means the item is no longer an open task: done.
    log(wrote ? "session_applied" : "session_no_change");
    return "confirmed";
  } catch (error) {
    log(`session_error:${errorLabel(error)}`);
  }
  try {
    const state = await deps.readState();
    log(`readback_${state}`);
    return state === "settled" ? "confirmed" : "still_open";
  } catch (error) {
    log(`readback_error:${errorLabel(error)}`);
    return "unknown";
  }
}

export function appendDoneLog(
  log: readonly DoneLogEntry[],
  entry: DoneLogEntry,
  max: number = DONE_LOG_MAX_ENTRIES,
): DoneLogEntry[] {
  return [...log, { at: entry.at, item: entry.item.slice(0, 8), event: entry.event.slice(0, 80) }].slice(-max);
}

export function parseDoneLog(raw: unknown): DoneLogEntry[] {
  if (typeof raw !== "string") return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter(
      (e): e is DoneLogEntry =>
        Boolean(e) &&
        typeof (e as DoneLogEntry).at === "number" &&
        typeof (e as DoneLogEntry).item === "string" &&
        typeof (e as DoneLogEntry).event === "string",
    );
  } catch {
    return [];
  }
}

/**
 * Serialize async work (storage read-modify-write) inside one JS runtime, so a
 * tap and a background flush cannot overwrite each other's update.
 */
export function createSerialQueue(): <T>(job: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job);
    tail = run.catch(() => undefined);
    return run;
  };
}
