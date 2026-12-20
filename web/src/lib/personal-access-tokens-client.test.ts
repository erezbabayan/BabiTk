import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  parsePatCreateResponse,
  parsePatListResponse,
} from "./personal-access-tokens-parsers.ts";

describe("personal-access-tokens-client parsers", () => {
  it("parses token list response metadata cleanly", () => {
    const items = parsePatListResponse({
      ok: true,
      tokens: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          name: "Muse Digest",
          token_prefix: "babitk_ro_abcd",
          scope: "read:items",
          created_at: "2026-12-20T10:00:00.000Z",
          expires_at: null,
          last_used_at: null,
          revoked_at: null,
        },
      ],
    });
    assert.equal(items.length, 1);
    assert.equal(items[0]?.name, "Muse Digest");
    assert.equal(items[0]?.token_prefix, "babitk_ro_abcd");
  });

  it("parses one-time token creation response", () => {
    const created = parsePatCreateResponse({
      ok: true,
      token: "babitk_ro_synthetic_test_token_value",
      token_metadata: {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Muse Digest",
        token_prefix: "babitk_ro_synt",
        scope: "read:items",
        created_at: "2026-12-20T10:00:00.000Z",
        expires_at: null,
        last_used_at: null,
        revoked_at: null,
      },
    });
    assert.equal(created.token, "babitk_ro_synthetic_test_token_value");
    assert.equal(created.metadata.scope, "read:items");
  });

  it("throws error code on failure payload", () => {
    assert.throws(
      () => parsePatCreateResponse({ ok: false, error: "invalid_name" }),
      /invalid_name/,
    );
  });
});
