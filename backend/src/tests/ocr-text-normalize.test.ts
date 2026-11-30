import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { transcribeAndProofreadImage } from "../../../supabase/functions/_shared/notebook-ocr.ts";
import {
  resolveOcrProofreadMode,
  safeNormalizeOcrText,
} from "../../../supabase/functions/_shared/ocr-text-normalize.ts";

/** Only whitespace/quote/dash typography may differ; every letter and digit must survive. */
const lettersAndDigits = (text: string) => text.replace(/[^\p{L}\p{N}%?\[\]|]/gu, "");

describe("safeNormalizeOcrText", () => {
  it("fixes typography only: gershayim/geresh, dashes, spaces, blank lines, direction marks", () => {
    const input = 'ע"י\u200f הרופא   –  שלב א\' - 120 דק\'\r\n\n\n\nצה"ל  \u2011 5%';
    assert.equal(safeNormalizeOcrText(input), "ע״י הרופא - שלב א׳ - 120 דק׳\n\nצה״ל - 5%");
  });

  it("never changes a letter, a digit or an unsure marker", () => {
    const input = "הריון [?] (או איש) מביא-ירוחיו [הרופא|הלקוח] 3-5% 1/3 30/11/20 קה\"ש רואי";
    const out = safeNormalizeOcrText(input);
    assert.equal(lettersAndDigits(out), lettersAndDigits(input));
    assert.ok(out.includes("הריון"), "no 'הריון → הפניה' style rewrites");
    assert.ok(out.includes("[?]") && out.includes("[הרופא|הלקוח]") && out.includes("(או איש)"));
    assert.ok(out.includes("רואי"), "no name rewrites (that was an ASR lexicon, not OCR)");
    assert.ok(out.includes("3-5%") && out.includes("1/3") && out.includes("30/11/20"));
  });

  it("keeps line structure and handles empty input", () => {
    assert.equal(safeNormalizeOcrText("א\nב\nג"), "א\nב\nג");
    assert.equal(safeNormalizeOcrText("   \n  "), "");
  });

  it("keeps English quotes/apostrophes outside Hebrew words untouched", () => {
    assert.equal(safeNormalizeOcrText("don't say \"QA\" v2.4"), "don't say \"QA\" v2.4");
  });
});

describe("resolveOcrProofreadMode", () => {
  it("is safe unless explicitly set to llm", () => {
    assert.equal(resolveOcrProofreadMode(undefined), "safe");
    assert.equal(resolveOcrProofreadMode(""), "safe");
    assert.equal(resolveOcrProofreadMode("anything"), "safe");
    assert.equal(resolveOcrProofreadMode(" LLM "), "llm");
  });
});

describe("transcribeAndProofreadImage", () => {
  const ENV = ["GEMINI_API_KEY", "GROQ_API_KEY", "OCR_PROOFREAD_MODE", "OCR_PROMPT_VERSION"];
  const realFetch = globalThis.fetch;
  let saved: Record<string, string | undefined> = {};
  let urls: string[] = [];

  const jpeg = () => {
    const bytes = new Uint8Array(120);
    bytes.set([0xff, 0xd8, 0xff, 0xe0]);
    bytes.fill(7, 4);
    return bytes;
  };
  const reply = (url: string) =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [{ text: url.includes("gemini-3.5-flash-lite") ? 'ע"י הרופא [?] 3-5%\n\n\n\nשלב א\'' : "תוקן בטעות" }],
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );

  beforeEach(() => {
    saved = Object.fromEntries(ENV.map((key) => [key, process.env[key]]));
    for (const key of ENV) delete process.env[key];
    process.env.GEMINI_API_KEY = "test-gemini";
    urls = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      urls.push(String(input));
      return reply(String(input));
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    for (const key of ENV) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it("by default makes ONE model call (vision) and only normalizes typography", async () => {
    const result = await transcribeAndProofreadImage({ bytes: jpeg(), mimeType: "image/jpeg" });
    assert.equal(urls.length, 1);
    assert.match(urls[0]!, /gemini-3\.5-flash-lite/);
    assert.equal(result.rawText, 'ע"י הרופא [?] 3-5%\n\n\n\nשלב א\'');
    assert.equal(result.correctedText, "ע״י הרופא [?] 3-5%\n\nשלב א׳");
    assert.equal(result.proofreadMode, "safe");
    assert.equal(result.promptVersion, "v2");
    assert.equal(result.model, "gemini-3.5-flash-lite");
  });

  it("OCR_PROOFREAD_MODE=llm restores the old second LLM call", async () => {
    process.env.OCR_PROOFREAD_MODE = "llm";
    const result = await transcribeAndProofreadImage({ bytes: jpeg(), mimeType: "image/jpeg" });
    assert.equal(urls.length, 2);
    assert.match(urls[1]!, /gemini-3\.1-flash-lite/);
    assert.equal(result.correctedText, "תוקן בטעות");
    assert.equal(result.proofreadMode, "llm");
  });

  it("appends the WhatsApp caption to the raw text before normalizing", async () => {
    const result = await transcribeAndProofreadImage({ bytes: jpeg(), mimeType: "image/jpeg", caption: "  לבדיקה  " });
    assert.ok(result.rawText.endsWith("\nלבדיקה"));
    assert.ok(result.correctedText.endsWith("\nלבדיקה"));
  });
});
