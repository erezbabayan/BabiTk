/**
 * «בוצע» in ONE request: the headless server reminder carries a signed token
 * (doneToken); the tray handler posts it to the reminder-action edge function
 * without touching the Supabase session (no getSession, no token refresh, no
 * SecureStore). That refresh round trip in a frozen background process is what
 * made «בוצע» fail after the phone sat idle (3 Dec). Pure helpers, no RN imports.
 */

export const REMINDER_DONE_FAST_TIMEOUT_MS = 10_000;
export const REMINDER_ACTION_FUNCTION = "reminder-action";

function tokenFromRecord(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const value = (data as Record<string, unknown>).doneToken;
  return typeof value === "string" && value.trim() && value.length <= 512 ? value.trim() : null;
}

/** Token from notification content: parsed data (live listener) or raw dataString (background task). */
export function reminderDoneTokenFromContent(content: unknown): string | null {
  if (!content || typeof content !== "object") return null;
  const record = content as Record<string, unknown>;
  const fromData = tokenFromRecord(record.data);
  if (fromData) return fromData;
  const dataString = record.dataString;
  if (typeof dataString !== "string" || !dataString.trim()) return null;
  try {
    return tokenFromRecord(JSON.parse(dataString));
  } catch {
    return null;
  }
}

export function buildReminderDoneServerRequest(
  supabaseUrl: string,
  itemId: string,
  token: string,
  anonKey?: string,
): { url: string; init: { method: "POST"; headers: Record<string, string>; body: string } } {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  // Public anon key only (never the user's session token).
  if (anonKey) headers.apikey = anonKey;
  return {
    url: `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/${REMINDER_ACTION_FUNCTION}`,
    init: { method: "POST", headers, body: JSON.stringify({ action: "done", itemId, token }) },
  };
}

/**
 * Server answer → write outcome. Null means «not confirmed»: the caller falls
 * back to the session path (expired/bad token, 5xx, function not deployed yet).
 */
export function reminderDoneOutcomeFromServer(
  status: number,
  body: unknown,
): "applied" | "no_change" | null {
  if (status !== 200 || !body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  if (record.ok !== true) return null;
  if (record.result === "completed") return "applied";
  if (record.result === "already_done") return "no_change";
  return null;
}

export type ReminderDoneFinalOutcome = "applied" | "no_change" | "failed" | "timeout";

class FastPathTimeout extends Error {}

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new FastPathTimeout("reminder_done_fast_timeout")), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/**
 * «בוצע» orchestration: signed one-request path first when the reminder has a
 * token; anything unconfirmed (no token, network error, timeout, 401, 5xx)
 * falls back to the session path, which owns the failure notice decision.
 *
 * `beforeSession` (schedule the OS safety notice) runs ONLY when we fall back.
 * The signed path never pre-schedules it: Android freezes the background
 * process seconds after the button broadcast returns, often right after the
 * write lands and before we could cancel — so a pre-scheduled «לא הצלחנו»
 * fired even though the task was done (3 Dec 12:03 and 4 Dec 00:03).
 */
export async function completeReminderDone(deps: {
  token: string | null;
  fast: (token: string) => Promise<"applied" | "no_change" | null>;
  session: () => Promise<ReminderDoneFinalOutcome>;
  beforeSession?: () => Promise<void>;
  fastTimeoutMs?: number;
  onFastError?: (error: unknown) => void;
}): Promise<{ outcome: ReminderDoneFinalOutcome; via: "signed" | "session" }> {
  if (deps.token) {
    try {
      const fast = await within(deps.fast(deps.token), deps.fastTimeoutMs ?? REMINDER_DONE_FAST_TIMEOUT_MS);
      if (fast) return { outcome: fast, via: "signed" };
    } catch (error) {
      deps.onFastError?.(error);
    }
  }
  if (deps.beforeSession) await deps.beforeSession().catch(() => undefined);
  return { outcome: await deps.session(), via: "session" };
}

/**
 * Tap order for «בוצע»: start the write FIRST (the request leaves before any
 * other await), then dismiss the reminder right away so the tap visibly does
 * something, then wait for the result. Android freezes the background process
 * a few seconds after the tap — on 6 Dec the write landed (200) but the
 * dismiss queued after it never ran, so «nothing happened» on screen.
 */
export async function reminderDoneTap<T>(deps: {
  start: () => Promise<T>;
  dismiss: () => Promise<unknown>;
}): Promise<T> {
  const pending = deps.start();
  // Keep a rejection from surfacing as unhandled while we dismiss.
  pending.catch(() => undefined);
  await deps.dismiss().catch(() => undefined);
  return pending;
}
