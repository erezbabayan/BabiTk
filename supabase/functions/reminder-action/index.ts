import "jsr:@supabase/functions-js/edge-runtime.d.ts";

import { createClient } from "npm:@supabase/supabase-js@2";

import {
  handleReminderAction,
  REMINDER_ACTION_OPEN_STATUSES,
  reminderActionJson,
  reminderDonePatch,
} from "../_shared/reminder-action.ts";
import { deriveReminderActionKey } from "../_shared/reminder-action-token.ts";

// Android reminder «בוצע» in one request. verify_jwt = false: the signed token
// in the body is the auth (bound to user + item, expires). Never log the token.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

let keyPromise: Promise<Uint8Array | null> | null = null;
function signingKey(): Promise<Uint8Array | null> {
  keyPromise ??= deriveReminderActionKey(SERVICE_ROLE).catch(() => null);
  return keyPromise;
}

Deno.serve(async (req) => {
  if (!SUPABASE_URL || !SERVICE_ROLE) {
    return reminderActionJson({ ok: false, error: "missing server configuration" }, 500);
  }
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    return await handleReminderAction(req, {
      key: await signingKey(),
      async completeOpenTask({ userId, itemId, nowIso }) {
        const { data, error } = await admin
          .from("mindtasker_items")
          .update(reminderDonePatch(nowIso))
          .eq("id", itemId)
          .eq("user_id", userId)
          .eq("is_actionable", true)
          .in("status", [...REMINDER_ACTION_OPEN_STATUSES])
          .is("deleted_at", null)
          .select("id");
        if (error) throw new Error(error.message);
        return Array.isArray(data) ? data.length : 0;
      },
    });
  } catch {
    return reminderActionJson({ ok: false, error: "failed" }, 500);
  }
});
