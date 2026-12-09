import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  isReactableWhatsAppMessageId,
  sendCaptureConfirmation,
} from "../../../supabase/functions/_shared/green-api-send.ts";

const gateway = {
  instance_id: "1101",
  api_token: "test-token",
  api_url: "https://green.example",
};
const fallback = "נפתחו 1 פריט בתיבה:\n1. לדבר עם עומרי";

type Call = { url: string; body: Record<string, unknown> };
const realFetch = globalThis.fetch;
let calls: Call[] = [];

function stubFetch(handler: (url: string) => { ok: boolean; status: number }) {
  calls = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
    const res = handler(url);
    return new Response(JSON.stringify({ idMessage: "X" }), { status: res.status });
  }) as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("WhatsApp capture confirmation reaction", () => {
  it("recognises real Green-API ids and rejects synthetic ones", () => {
    assert.equal(isReactableWhatsAppMessageId("3EB0C767D097B7C7C030"), true);
    assert.equal(isReactableWhatsAppMessageId("BAE550673B9C0497"), true);
    assert.equal(isReactableWhatsAppMessageId(""), false);
    assert.equal(isReactableWhatsAppMessageId(null), false);
    assert.equal(isReactableWhatsAppMessageId("green-1733000000"), false);
    assert.equal(
      isReactableWhatsAppMessageId("wa-123e4567-e89b-12d3-a456-426614174000"),
      false,
    );
  });

  it("reacts 👍 on the incoming message and sends no text", async () => {
    stubFetch(() => ({ ok: true, status: 200 }));
    const result = await sendCaptureConfirmation(
      gateway,
      "972500000000@c.us",
      "3EB0C767D097B7C7C030",
      fallback,
      1,
    );
    assert.equal(result, "reaction");
    assert.equal(calls.length, 1);
    assert.match(calls[0]!.url, /\/waInstance1101\/sendReaction\//);
    assert.deepEqual(calls[0]!.body, {
      chatId: "972500000000@c.us",
      idMessage: "3EB0C767D097B7C7C030",
      reaction: "👍",
    });
  });

  it("falls back to the old text when the reaction fails", async () => {
    stubFetch((url) =>
      url.includes("sendReaction") ? { ok: false, status: 400 } : { ok: true, status: 200 },
    );
    const result = await sendCaptureConfirmation(
      gateway,
      "120363000000000000@g.us",
      "3EB0C767D097B7C7C030",
      fallback,
      2,
    );
    assert.equal(result, "text");
    assert.equal(calls.length, 2);
    assert.match(calls[1]!.url, /\/sendMessage\//);
    assert.equal(calls[1]!.body.message, fallback);
  });

  it("falls back to the old text when there is no real message id", async () => {
    stubFetch(() => ({ ok: true, status: 200 }));
    const result = await sendCaptureConfirmation(
      gateway,
      "972500000000@c.us",
      "wa-123e4567-e89b-12d3-a456-426614174000",
      fallback,
      1,
    );
    assert.equal(result, "text");
    assert.equal(calls.length, 1);
    assert.match(calls[0]!.url, /\/sendMessage\//);
  });

  it("keeps text for the no-items-created reply", async () => {
    stubFetch(() => ({ ok: true, status: 200 }));
    const emptyText = "קלטתי, אבל לא נוצרו פריטים. נסו לנסח מחדש.";
    const result = await sendCaptureConfirmation(
      gateway,
      "972500000000@c.us",
      "3EB0C767D097B7C7C030",
      emptyText,
      0,
    );
    assert.equal(result, "text");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.body.message, emptyText);
  });
});
