/**
 * Personal Access Token (PAT) helpers for the read-only BabiTk items API.
 * Plaintext tokens use the `babitk_ro_` prefix, are returned once on creation,
 * and are stored only as SHA-256 hex digests alongside a short display prefix.
 */

export const PAT_TOKEN_PREFIX = "babitk_ro_";
export const PAT_SCOPE_READ_ITEMS = "read:items" as const;
export const PAT_PREFIX_DISPLAY_LEN = 14;
export const PAT_MAX_NAME_LEN = 80;
export const PAT_MAX_ACTIVE_PER_USER = 25;
export const PAT_RATE_LIMIT_WINDOW_MS = 60_000;
export const PAT_RATE_LIMIT_MAX_PER_WINDOW = 60;

export type PatScope = typeof PAT_SCOPE_READ_ITEMS;

export interface PersonalAccessTokenMetadata {
  id: string;
  name: string;
  token_prefix: string;
  scope: PatScope;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface PersonalAccessTokenAuthRecord {
  id: string;
  userId: string;
  scope: string;
  expiresAt: string | null;
  revokedAt: string | null;
  requestTimestamps: string[];
}

export interface PatManagementStore {
  listTokens(userId: string): Promise<PersonalAccessTokenMetadata[]>;
  countActiveTokens(userId: string, nowIso: string): Promise<number>;
  insertToken(input: {
    userId: string;
    name: string;
    tokenPrefix: string;
    tokenHash: string;
    scope: PatScope;
    expiresAt: string | null;
  }): Promise<PersonalAccessTokenMetadata>;
  revokeToken(userId: string, tokenId: string, revokedAt: string): Promise<boolean>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function generatePersonalAccessToken(): Promise<{
  token: string;
  tokenPrefix: string;
  tokenHash: string;
}> {
  const randomBytes = new Uint8Array(32);
  crypto.getRandomValues(randomBytes);
  const token = `${PAT_TOKEN_PREFIX}${bytesToBase64Url(randomBytes)}`;
  const tokenPrefix = token.slice(0, PAT_PREFIX_DISPLAY_LEN);
  const tokenHash = await sha256Hex(token);
  return { token, tokenPrefix, tokenHash };
}

export function extractBearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = header.match(/^Bearer\s+([^\s]+)$/i);
  if (!match) return null;
  const token = match[1]!.trim();
  if (token.length < 16 || token.length > 256) return null;
  return token;
}

export function validateTokenName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > PAT_MAX_NAME_LEN) return null;
  return trimmed;
}

export function resolveTokenExpiresAt(
  input: { expires_in_days?: unknown; expires_at?: unknown },
  now = new Date(),
): { ok: true; expiresAt: string | null } | { ok: false; error: string } {
  const hasDays = input.expires_in_days !== undefined && input.expires_in_days !== null && input.expires_in_days !== "";
  const hasIso = input.expires_at !== undefined && input.expires_at !== null && input.expires_at !== "";

  if (hasDays && hasIso) {
    return { ok: false, error: "provide either expires_in_days or expires_at, not both" };
  }
  if (!hasDays && !hasIso) {
    return { ok: true, expiresAt: null };
  }
  if (hasDays) {
    const days = Number(input.expires_in_days);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      return { ok: false, error: "expires_in_days must be an integer between 1 and 3650" };
    }
    return { ok: true, expiresAt: new Date(now.getTime() + days * 86_400_000).toISOString() };
  }
  if (typeof input.expires_at !== "string") {
    return { ok: false, error: "expires_at must be an ISO 8601 timestamp string" };
  }
  const ms = Date.parse(input.expires_at);
  if (!Number.isFinite(ms) || ms <= now.getTime()) {
    return { ok: false, error: "expires_at must be a valid future timestamp" };
  }
  return { ok: true, expiresAt: new Date(ms).toISOString() };
}

export function evaluateTokenRateLimit(
  timestamps: string[],
  nowMs: number,
  windowMs = PAT_RATE_LIMIT_WINDOW_MS,
  maxRequests = PAT_RATE_LIMIT_MAX_PER_WINDOW,
): { allowed: boolean; nextTimestamps: string[]; retryAfterSeconds: number } {
  const cutoff = nowMs - windowMs;
  const recentMs = timestamps
    .map((ts) => Date.parse(ts))
    .filter((ms) => Number.isFinite(ms) && ms > cutoff)
    .sort((a, b) => a - b);

  if (recentMs.length >= maxRequests) {
    const oldest = recentMs[0]!;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    return {
      allowed: false,
      nextTimestamps: recentMs.map((ms) => new Date(ms).toISOString()),
      retryAfterSeconds,
    };
  }

  const next = [...recentMs, nowMs].map((ms) => new Date(ms).toISOString());
  return {
    allowed: true,
    nextTimestamps: next,
    retryAfterSeconds: 0,
  };
}

export interface PatActionResponse {
  status: number;
  body: Record<string, unknown>;
}

export async function handlePatManagementAction(
  userId: string,
  body: {
    action?: unknown;
    name?: unknown;
    expires_in_days?: unknown;
    expires_at?: unknown;
    token_id?: unknown;
  },
  store: PatManagementStore,
  now = new Date(),
): Promise<PatActionResponse | null> {
  if (body.action === "pat_list") {
    const tokens = await store.listTokens(userId);
    return {
      status: 200,
      body: { ok: true, tokens },
    };
  }

  if (body.action === "pat_create") {
    const name = validateTokenName(body.name);
    if (!name) {
      return {
        status: 400,
        body: { ok: false, error: "invalid_name", message: "Token name must be 1 to 80 characters." },
      };
    }

    const expiry = resolveTokenExpiresAt(body, now);
    if (!expiry.ok) {
      return {
        status: 400,
        body: { ok: false, error: "invalid_expiry", message: expiry.error },
      };
    }

    const activeCount = await store.countActiveTokens(userId, now.toISOString());
    if (activeCount >= PAT_MAX_ACTIVE_PER_USER) {
      return {
        status: 400,
        body: {
          ok: false,
          error: "token_limit_reached",
          message: `Maximum of ${PAT_MAX_ACTIVE_PER_USER} active tokens allowed.`,
        },
      };
    }

    const generated = await generatePersonalAccessToken();
    const record = await store.insertToken({
      userId,
      name,
      tokenPrefix: generated.tokenPrefix,
      tokenHash: generated.tokenHash,
      scope: PAT_SCOPE_READ_ITEMS,
      expiresAt: expiry.expiresAt,
    });

    return {
      status: 201,
      body: {
        ok: true,
        token: generated.token,
        token_metadata: record,
      },
    };
  }

  if (body.action === "pat_revoke") {
    const tokenId = typeof body.token_id === "string" ? body.token_id.trim() : "";
    if (!UUID_RE.test(tokenId)) {
      return {
        status: 400,
        body: { ok: false, error: "invalid_token_id" },
      };
    }
    const revoked = await store.revokeToken(userId, tokenId, now.toISOString());
    if (!revoked) {
      return {
        status: 404,
        body: { ok: false, error: "not_found" },
      };
    }
    return {
      status: 200,
      body: { ok: true, revoked_id: tokenId },
    };
  }

  return null;
}
