import "jsr:@supabase/functions-js/edge-runtime.d.ts";

import { createClient } from "npm:@supabase/supabase-js@2";

import {
  handleItemsReadApi,
  jsonResponse,
  type ItemsReadApiStore,
  type StoredMindtaskerItemRow,
} from "../_shared/items-read-api.ts";
import type { PersonalAccessTokenAuthRecord } from "../_shared/personal-access-tokens.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const ITEM_SELECT_COLUMNS = [
  "id",
  "user_id",
  "title",
  "content",
  "is_actionable",
  "status",
  "due_date",
  "completed_at",
  "calendar_event_id",
  "tags",
  "metadata",
  "created_at",
  "updated_at",
  "deleted_at",
].join(", ");

const PAGE_SIZE = 1000;

function adminClient() {
  return createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function asTimestamps(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function asItemRow(raw: Record<string, unknown>): StoredMindtaskerItemRow {
  return {
    id: String(raw.id),
    user_id: String(raw.user_id),
    title: typeof raw.title === "string" ? raw.title : "",
    content: typeof raw.content === "string" ? raw.content : "",
    is_actionable: raw.is_actionable === true,
    status: (raw.status as StoredMindtaskerItemRow["status"]) ?? "pending",
    due_date: typeof raw.due_date === "string" ? raw.due_date : null,
    completed_at: typeof raw.completed_at === "string" ? raw.completed_at : null,
    calendar_event_id: typeof raw.calendar_event_id === "string" ? raw.calendar_event_id : null,
    tags: Array.isArray(raw.tags) ? (raw.tags as string[]) : [],
    metadata:
      raw.metadata && typeof raw.metadata === "object" && !Array.isArray(raw.metadata)
        ? (raw.metadata as Record<string, unknown>)
        : null,
    created_at: typeof raw.created_at === "string" ? raw.created_at : "",
    updated_at: typeof raw.updated_at === "string" ? raw.updated_at : "",
    deleted_at: typeof raw.deleted_at === "string" ? raw.deleted_at : null,
  };
}

Deno.serve(async (req) => {
  if (!SUPABASE_URL || !SERVICE_ROLE) {
    return jsonResponse({ ok: false, error: "server" }, 500);
  }

  const supabase = adminClient();

  const store: ItemsReadApiStore = {
    async findTokenByHash(tokenHash): Promise<PersonalAccessTokenAuthRecord | null> {
      const { data, error } = await supabase
        .from("personal_access_tokens")
        .select("id, user_id, scope, expires_at, revoked_at, request_timestamps")
        .eq("token_hash", tokenHash)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      return {
        id: String(data.id),
        userId: String(data.user_id),
        scope: String(data.scope),
        expiresAt: typeof data.expires_at === "string" ? data.expires_at : null,
        revokedAt: typeof data.revoked_at === "string" ? data.revoked_at : null,
        requestTimestamps: asTimestamps(data.request_timestamps),
      };
    },

    async saveTokenUsage(tokenId, requestTimestamps, lastUsedAt) {
      const { error } = await supabase
        .from("personal_access_tokens")
        .update({ request_timestamps: requestTimestamps, last_used_at: lastUsedAt })
        .eq("id", tokenId);
      if (error) throw new Error(error.message);
    },

    async listUserItems(userId) {
      const rows: StoredMindtaskerItemRow[] = [];
      let from = 0;
      for (;;) {
        const { data, error } = await supabase
          .from("mindtasker_items")
          .select(ITEM_SELECT_COLUMNS)
          .eq("user_id", userId)
          .is("deleted_at", null)
          .order("created_at", { ascending: true })
          .range(from, from + PAGE_SIZE - 1);
        if (error) throw new Error(error.message);
        const batch = (data ?? []) as unknown as Record<string, unknown>[];
        for (const row of batch) {
          rows.push(asItemRow(row));
        }
        if (batch.length < PAGE_SIZE) break;
        from += PAGE_SIZE;
      }
      return rows;
    },

    async getUserItemById(userId, itemId) {
      const { data, error } = await supabase
        .from("mindtasker_items")
        .select(ITEM_SELECT_COLUMNS)
        .eq("user_id", userId)
        .eq("id", itemId)
        .is("deleted_at", null)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      return asItemRow(data as unknown as Record<string, unknown>);
    },
  };

  try {
    return await handleItemsReadApi(req, store);
  } catch {
    return jsonResponse({ ok: false, error: "server" }, 500);
  }
});
