export interface PersonalAccessTokenItem {
  id: string;
  name: string;
  token_prefix: string;
  scope: "read:items";
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface CreatePersonalAccessTokenResult {
  token: string;
  metadata: PersonalAccessTokenItem;
}

function asTokenItem(raw: unknown): PersonalAccessTokenItem | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  if (
    typeof rec.id !== "string" ||
    typeof rec.name !== "string" ||
    typeof rec.token_prefix !== "string" ||
    typeof rec.created_at !== "string"
  ) {
    return null;
  }
  return {
    id: rec.id,
    name: rec.name,
    token_prefix: rec.token_prefix,
    scope: rec.scope === "read:items" ? "read:items" : "read:items",
    created_at: rec.created_at,
    expires_at: typeof rec.expires_at === "string" ? rec.expires_at : null,
    last_used_at: typeof rec.last_used_at === "string" ? rec.last_used_at : null,
    revoked_at: typeof rec.revoked_at === "string" ? rec.revoked_at : null,
  };
}

export function parsePatListResponse(data: unknown): PersonalAccessTokenItem[] {
  if (!data || typeof data !== "object") throw new Error("server");
  const rec = data as Record<string, unknown>;
  if (rec.ok !== true || !Array.isArray(rec.tokens)) {
    throw new Error(typeof rec.error === "string" ? rec.error : "server");
  }
  return rec.tokens
    .map(asTokenItem)
    .filter((item): item is PersonalAccessTokenItem => item !== null);
}

export function parsePatCreateResponse(data: unknown): CreatePersonalAccessTokenResult {
  if (!data || typeof data !== "object") throw new Error("server");
  const rec = data as Record<string, unknown>;
  if (rec.ok !== true || typeof rec.token !== "string") {
    throw new Error(typeof rec.error === "string" ? rec.error : "server");
  }
  const metadata = asTokenItem(rec.token_metadata);
  if (!metadata) throw new Error("server");
  return { token: rec.token, metadata };
}
