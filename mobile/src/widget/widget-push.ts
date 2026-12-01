// Pure (no React Native imports): shared by the notification task and tests.

/**
 * True for the server's silent widget push (supabase/functions/_shared/expo-push.ts
 * buildWidgetRefreshPushMessages). Android hands the Expo `data` to the
 * notification task as JSON in data.dataString; a plain object is accepted too.
 */
export function isWidgetRefreshPushPayload(payload: unknown): boolean {
  if (!payload || typeof payload !== "object" || "actionIdentifier" in payload) return false;
  const raw = (payload as { data?: unknown }).data;
  if (!raw || typeof raw !== "object") return false;
  let data: unknown = raw;
  const dataString = (raw as { dataString?: unknown }).dataString;
  if (typeof dataString === "string") {
    try {
      data = JSON.parse(dataString);
    } catch {
      return false;
    }
  }
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  return d.source === "server_push" && d.kind === "widget_refresh";
}
