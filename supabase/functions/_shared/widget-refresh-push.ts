/**
 * Silent "refresh your widget" push, requested by the database trigger
 * public.request_widget_refresh() (pg_net) whenever a user's board item is
 * created or changes board/title/date. The phone's background task then
 * re-fetches the boards with its own session; this push carries no item data.
 *
 * Auth: Bearer REMINDER_CRON_SECRET (same vault secret the reminder cron uses)
 * or the service role. Fails closed when neither is configured.
 */
import {
  buildWidgetRefreshPushMessages,
  type ExpoPushMessage,
  widgetRefreshPushTokens,
} from "./expo-push.ts";
import { matchesAnySecret } from "./safe-compare.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WidgetRefreshPushDeps {
  secrets: Array<string | null | undefined>;
  loadTokenRows(userId: string): Promise<unknown[]>;
  send(messages: readonly ExpoPushMessage[]): Promise<{ delivered: number; invalidTokens: string[] }>;
}

export function widgetRefreshJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function bearer(req: Request): string {
  const auth = req.headers.get("Authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return m?.[1]?.trim() ?? "";
}

export async function handleWidgetRefreshPush(req: Request, deps: WidgetRefreshPushDeps): Promise<Response> {
  if (req.method !== "POST") return widgetRefreshJson({ ok: false, error: "method not allowed" }, 405);
  if (!deps.secrets.some((s) => typeof s === "string" && s.trim().length >= 16)) {
    return widgetRefreshJson({ ok: false, error: "not configured" }, 503);
  }
  if (!matchesAnySecret(bearer(req), deps.secrets.map((s) => s?.trim()))) {
    return widgetRefreshJson({ ok: false, error: "unauthorized" }, 401);
  }
  let userId = "";
  try {
    const body = (await req.json()) as { user_id?: unknown } | null;
    userId = typeof body?.user_id === "string" ? body.user_id.trim() : "";
  } catch {
    userId = "";
  }
  if (!UUID_RE.test(userId)) return widgetRefreshJson({ ok: false, error: "bad user_id" }, 400);

  const tokens = widgetRefreshPushTokens(await deps.loadTokenRows(userId));
  if (tokens.length === 0) return widgetRefreshJson({ ok: true, sent: 0 });
  const result = await deps.send(buildWidgetRefreshPushMessages(tokens));
  return widgetRefreshJson({ ok: true, sent: result.delivered });
}
