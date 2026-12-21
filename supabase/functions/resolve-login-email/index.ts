import "jsr:@supabase/functions-js/edge-runtime.d.ts";

import { createClient } from "npm:@supabase/supabase-js@2";

import {
  handleResolveLoginEmail,
  jsonResponse,
  type ResolveLoginEmailStore,
} from "../_shared/resolve-login-email.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

function adminClient() {
  return createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

Deno.serve(async (req) => {
  if (!SUPABASE_URL || !SERVICE_ROLE) {
    return jsonResponse({ error: "server_misconfigured" }, 500);
  }

  const supabase = adminClient();

  const store: ResolveLoginEmailStore = {
    async checkThrottle(bucket: string, limit: number): Promise<boolean> {
      const { data, error } = await supabase.rpc("login_lookup_hit", {
        p_bucket: bucket,
        p_limit: limit,
      });
      if (error) {
        throw new Error("throttle_rpc_failed");
      }
      return data === true;
    },

    async resolveLoginEmail(identifier: string): Promise<string | null> {
      const { data, error } = await supabase.rpc("resolve_login_email", {
        identifier,
      });
      if (error) {
        throw new Error("resolve_rpc_failed");
      }
      return typeof data === "string" ? data : null;
    },
  };

  return handleResolveLoginEmail(req, store);
});
