import "jsr:@supabase/functions-js/edge-runtime.d.ts";

import { createClient } from "npm:@supabase/supabase-js@2";

import { sendExpoPushMessages } from "../_shared/expo-push.ts";
import { handleWidgetRefreshPush, widgetRefreshJson } from "../_shared/widget-refresh-push.ts";

// Called by the DB trigger public.request_widget_refresh() through pg_net.
// verify_jwt = false; the handler checks the Bearer secret (constant time).
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const CRON_SECRET = Deno.env.get("REMINDER_CRON_SECRET")?.trim() ?? "";

Deno.serve(async (req) => {
  if (!SUPABASE_URL || !SERVICE_ROLE) {
    return widgetRefreshJson({ ok: false, error: "missing server configuration" }, 500);
  }
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    return await handleWidgetRefreshPush(req, {
      secrets: [SERVICE_ROLE, CRON_SECRET],
      async loadTokenRows(userId) {
        const { data, error } = await admin
          .from("user_push_tokens")
          .select("token, platform, push_format")
          .eq("user_id", userId);
        if (error) throw new Error(error.message);
        return data ?? [];
      },
      send: (messages) =>
        sendExpoPushMessages(messages, {
          accessToken: Deno.env.get("EXPO_ACCESS_TOKEN")?.trim() || undefined,
        }),
    });
  } catch {
    return widgetRefreshJson({ ok: false, error: "failed" }, 500);
  }
});
