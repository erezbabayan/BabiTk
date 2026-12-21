export const RESOLVE_LOGIN_EMAIL_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export const LOGIN_LOOKUP_IP_LIMIT = 30;
export const LOGIN_LOOKUP_NET_LIMIT = 120;
const MAX_IDENTIFIER_LENGTH = 255;

export interface ResolveLoginEmailStore {
  checkThrottle(bucket: string, limit: number): Promise<boolean>;
  resolveLoginEmail(identifier: string): Promise<string | null>;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...RESOLVE_LOGIN_EMAIL_CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

/** Extract the first client IP from x-forwarded-for or cf-connecting-ip. */
export function extractClientIp(headers: Headers): string | null {
  const raw = headers.get("x-forwarded-for") || headers.get("cf-connecting-ip") || "";
  const first = raw.split(",")[0]?.trim() ?? "";
  return first || null;
}

/** Match the SQL RPC's /24 (IPv4) or /48 (IPv6) network bucket derivation. */
export function deriveClientNetwork(ip: string): string {
  if (ip.includes(":")) {
    return ip.split(":").slice(0, 3).join(":");
  }
  return ip.replace(/\.[0-9]+$/, "");
}

export async function handleResolveLoginEmail(
  req: Request,
  store: ResolveLoginEmailStore,
): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: RESOLVE_LOGIN_EMAIL_CORS_HEADERS,
    });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const rawIdentifier =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as { identifier?: unknown }).identifier
      : undefined;

  if (typeof rawIdentifier !== "string") {
    return jsonResponse({ error: "invalid_identifier" }, 400);
  }

  const trimmed = rawIdentifier.trim().toLowerCase();
  if (!trimmed || trimmed.length > MAX_IDENTIFIER_LENGTH) {
    return jsonResponse({ error: "invalid_identifier" }, 400);
  }

  // Never echo whether an email address exists (matches SQL RPC anti-enumeration rule).
  if (trimmed.includes("@")) {
    return jsonResponse({ email: null }, 200);
  }

  try {
    const clientIp = extractClientIp(req.headers);
    if (clientIp) {
      const clientNet = deriveClientNetwork(clientIp);
      const ipAllowed = await store.checkThrottle(`ip:${clientIp}`, LOGIN_LOOKUP_IP_LIMIT);
      const netAllowed = await store.checkThrottle(`net:${clientNet}`, LOGIN_LOOKUP_NET_LIMIT);
      if (!ipAllowed || !netAllowed) {
        // Over limit returns null so clients display the same generic login error.
        return jsonResponse({ email: null }, 200);
      }
    }

    const found = await store.resolveLoginEmail(trimmed);
    const email = typeof found === "string" && found.trim() ? found.trim().toLowerCase() : null;
    return jsonResponse({ email }, 200);
  } catch {
    return jsonResponse({ error: "lookup_failed" }, 500);
  }
}
