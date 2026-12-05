/**
 * POST /functions/v1/reminder-action — the reminder «בוצע» button, one request.
 * Body: { action: "done", itemId, token }. Auth = the signed token (see
 * reminder-action-token.ts); verify_jwt is off because the phone deliberately
 * does not use its (possibly expired) session here.
 *
 * Writes the same patch as the app's «בוצע» (status, completed_at,
 * last_interacted_at), filtered to the token's user and an open task, so DB
 * triggers (updated_at, completed_at sync, activity, widget refresh push) run
 * as for any other completion. Idempotent: already done / deleted / missing is
 * a success, so a repeated tap never shows a failure.
 */
import { verifyReminderActionToken } from "./reminder-action-token.ts";

export const REMINDER_ACTION_OPEN_STATUSES = ["inbox", "pending"] as const;

export type ReminderActionResult = "completed" | "already_done";

export interface ReminderActionDeps {
  /** Derived signing key, or null when the server secret is missing (fail closed). */
  key: Uint8Array | null;
  now?: () => Date;
  /** Conditional update; returns how many rows changed (0 or 1). */
  completeOpenTask(args: { userId: string; itemId: string; nowIso: string }): Promise<number>;
}

export function reminderActionJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export function reminderDonePatch(nowIso: string) {
  return { status: "completed" as const, completed_at: nowIso, last_interacted_at: nowIso };
}

export async function handleReminderAction(req: Request, deps: ReminderActionDeps): Promise<Response> {
  if (req.method !== "POST") return reminderActionJson({ ok: false, error: "method not allowed" }, 405);
  if (!deps.key) return reminderActionJson({ ok: false, error: "not configured" }, 503);
  let body: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = await req.json();
    body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    body = null;
  }
  if (!body || body.action !== "done") return reminderActionJson({ ok: false, error: "bad request" }, 400);
  const now = deps.now?.() ?? new Date();
  const check = await verifyReminderActionToken(
    deps.key,
    body.token,
    { action: "done", itemId: body.itemId },
    Math.floor(now.getTime() / 1000),
  );
  if (!check.ok) {
    const status = check.reason === "malformed" ? 400 : 401;
    return reminderActionJson({ ok: false, error: check.reason }, status);
  }
  const changed = await deps.completeOpenTask({
    userId: check.userId,
    itemId: check.itemId,
    nowIso: now.toISOString(),
  });
  const result: ReminderActionResult = changed > 0 ? "completed" : "already_done";
  return reminderActionJson({ ok: true, result });
}
