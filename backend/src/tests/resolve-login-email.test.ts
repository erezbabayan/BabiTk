import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  LOGIN_LOOKUP_IP_LIMIT,
  LOGIN_LOOKUP_NET_LIMIT,
  RESOLVE_LOGIN_EMAIL_CORS_HEADERS,
  deriveClientNetwork,
  extractClientIp,
  handleResolveLoginEmail,
  type ResolveLoginEmailStore,
} from "../../../supabase/functions/_shared/resolve-login-email.ts";

const URL = "https://ghibfuinantybqidwadj.supabase.co/functions/v1/resolve-login-email";

function makeStore(overrides: Partial<ResolveLoginEmailStore> = {}): {
  store: ResolveLoginEmailStore;
  throttleCalls: Array<{ bucket: string; limit: number }>;
  lookupCalls: string[];
} {
  const throttleCalls: Array<{ bucket: string; limit: number }> = [];
  const lookupCalls: string[] = [];
  const store: ResolveLoginEmailStore = {
    async checkThrottle(bucket, limit) {
      throttleCalls.push({ bucket, limit });
      return true;
    },
    async resolveLoginEmail(identifier) {
      lookupCalls.push(identifier);
      if (identifier === "erez") return "Erez@Example.COM";
      return null;
    },
    ...overrides,
  };
  return { store, throttleCalls, lookupCalls };
}

describe("resolve-login-email edge function", () => {
  it("handles CORS preflight OPTIONS with 204 and expected headers", async () => {
    const { store, throttleCalls, lookupCalls } = makeStore();
    const res = await handleResolveLoginEmail(new Request(URL, { method: "OPTIONS" }), store);
    assert.equal(res.status, 204);
    assert.equal(
      res.headers.get("Access-Control-Allow-Origin"),
      RESOLVE_LOGIN_EMAIL_CORS_HEADERS["Access-Control-Allow-Origin"],
    );
    assert.match(res.headers.get("Access-Control-Allow-Methods") ?? "", /POST/);
    assert.match(res.headers.get("Access-Control-Allow-Headers") ?? "", /apikey/);
    assert.equal(throttleCalls.length, 0);
    assert.equal(lookupCalls.length, 0);
  });

  it("rejects non-POST methods with 405", async () => {
    const { store } = makeStore();
    for (const method of ["GET", "PUT", "DELETE", "PATCH"]) {
      const res = await handleResolveLoginEmail(new Request(URL, { method }), store);
      assert.equal(res.status, 405);
      const body = (await res.json()) as { error?: string };
      assert.equal(body.error, "method_not_allowed");
    }
  });

  it("rejects invalid JSON and invalid/empty identifiers with 400", async () => {
    const { store, lookupCalls } = makeStore();

    const badJson = await handleResolveLoginEmail(
      new Request(URL, { method: "POST", body: "{not-json" }),
      store,
    );
    assert.equal(badJson.status, 400);
    assert.equal(((await badJson.json()) as { error?: string }).error, "invalid_json");

    for (const payload of [{}, { identifier: null }, { identifier: 123 }, { identifier: "   " }, { identifier: "a".repeat(256) }]) {
      const res = await handleResolveLoginEmail(
        new Request(URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
        store,
      );
      assert.equal(res.status, 400);
      assert.equal(((await res.json()) as { error?: string }).error, "invalid_identifier");
    }
    assert.equal(lookupCalls.length, 0);
  });

  it("returns { email: null } for email-shaped identifiers without hitting the database", async () => {
    const { store, throttleCalls, lookupCalls } = makeStore();
    const res = await handleResolveLoginEmail(
      new Request(URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.10",
        },
        body: JSON.stringify({ identifier: "user@example.com" }),
      }),
      store,
    );
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { email: null });
    assert.equal(throttleCalls.length, 0);
    assert.equal(lookupCalls.length, 0);
  });

  it("resolves a valid username, normalizes case, and checks IP + network throttle", async () => {
    const { store, throttleCalls, lookupCalls } = makeStore();
    const res = await handleResolveLoginEmail(
      new Request(URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.42, 10.0.0.1",
        },
        body: JSON.stringify({ identifier: "  ErEz  " }),
      }),
      store,
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await res.json(), { email: "erez@example.com" });
    assert.deepEqual(throttleCalls, [
      { bucket: "ip:203.0.113.42", limit: LOGIN_LOOKUP_IP_LIMIT },
      { bucket: "net:203.0.113", limit: LOGIN_LOOKUP_NET_LIMIT },
    ]);
    assert.deepEqual(lookupCalls, ["erez"]);
  });

  it("returns { email: null } for unknown username", async () => {
    const { store } = makeStore();
    const res = await handleResolveLoginEmail(
      new Request(URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: "nobody" }),
      }),
      store,
    );
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { email: null });
  });

  it("suppresses lookup and returns { email: null } when IP or network throttle is exceeded", async () => {
    const { store, lookupCalls } = makeStore({
      async checkThrottle(bucket) {
        return !bucket.startsWith("ip:");
      },
    });
    const res = await handleResolveLoginEmail(
      new Request(URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": "2001:db8:abcd:0012::1",
        },
        body: JSON.stringify({ identifier: "erez" }),
      }),
      store,
    );
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { email: null });
    assert.equal(lookupCalls.length, 0);
  });

  it("derives IPv4 /24 and IPv6 /48 buckets and extracts client IP consistently", () => {
    assert.equal(deriveClientNetwork("198.51.100.77"), "198.51.100");
    assert.equal(deriveClientNetwork("2001:db8:abcd:12::9"), "2001:db8:abcd");
    assert.equal(
      extractClientIp(new Headers({ "x-forwarded-for": " 198.51.100.5 , 10.0.0.2 " })),
      "198.51.100.5",
    );
    assert.equal(
      extractClientIp(new Headers({ "cf-connecting-ip": "198.51.100.9" })),
      "198.51.100.9",
    );
    assert.equal(extractClientIp(new Headers()), null);
  });

  it("returns 500 without leaking internal error details when store throws", async () => {
    const { store } = makeStore({
      async resolveLoginEmail() {
        throw new Error("secret postgres detail");
      },
    });
    const res = await handleResolveLoginEmail(
      new Request(URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: "erez" }),
      }),
      store,
    );
    assert.equal(res.status, 500);
    const body = (await res.json()) as { error?: string };
    assert.equal(body.error, "lookup_failed");
    assert.ok(!JSON.stringify(body).includes("postgres"));
  });

  it("wires config.toml, deploy workflow, and web/mobile callers properly", () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const config = readFileSync(path.join(root, "supabase/config.toml"), "utf8");
    const workflow = readFileSync(
      path.join(root, ".github/workflows/deploy-supabase-functions.yml"),
      "utf8",
    );
    const webCaller = readFileSync(
      path.join(root, "web/src/lib/resolve-login-email.ts"),
      "utf8",
    );
    const mobileCaller = readFileSync(
      path.join(root, "mobile/src/lib/resolve-login-email.ts"),
      "utf8",
    );

    assert.match(config, /\[functions\.resolve-login-email\]\s*\nverify_jwt = false/);
    assert.match(
      workflow,
      /supabase functions deploy resolve-login-email [^\n]*--no-verify-jwt/,
    );
    assert.match(webCaller, /functions\.invoke\("resolve-login-email"/);
    assert.doesNotMatch(webCaller, /\.rpc\("resolve_login_email"/);
    assert.match(mobileCaller, /functions\.invoke\("resolve-login-email"/);
    assert.doesNotMatch(mobileCaller, /\.rpc\("resolve_login_email"/);
  });
});
