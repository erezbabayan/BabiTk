import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  createGeminiTranscriber,
  geminiRequestBody,
  scrub,
} from "../lib/ocr-eval/gemini-test-client.ts";
import {
  BASELINE_CONFIG,
  evaluate,
  loadCases,
  PRESETS,
  PROMPTS,
  renderReport,
} from "../lib/ocr-eval/runner.ts";
import { IMAGE_FIXTURES } from "./fixtures/image-fixtures.ts";

function makeDataset(): string {
  const dir = mkdtempSync(join(tmpdir(), "ocr-eval-"));
  writeFileSync(join(dir, "page1.jpg"), Buffer.from(IMAGE_FIXTURES.jpeg!, "base64"));
  writeFileSync(join(dir, "page1.gold.txt"), "שלב א׳ - 120 דקות\nעלות 3-5%\n");
  writeFileSync(join(dir, "page2.png"), Buffer.from(IMAGE_FIXTURES.png!, "base64"));
  writeFileSync(join(dir, "notes.txt"), "ignored");
  return dir;
}

describe("loadCases", () => {
  it("pairs images with <name>.gold.txt and ignores other files", () => {
    const cases = loadCases(makeDataset());
    assert.deepEqual(cases.map((c) => c.name), ["page1", "page2"]);
    assert.equal(cases[0]!.gold, "שלב א׳ - 120 דקות\nעלות 3-5%");
    assert.equal(cases[0]!.mimeType, "image/jpeg");
    assert.equal(cases[1]!.gold, undefined);
    assert.equal(cases[1]!.mimeType, "image/png");
  });
});

describe("evaluate", () => {
  it("scores CER/WER/critical tokens against gold and measures run variance", async () => {
    const outputs = ['שלב א\' - 120 דקות\nעלות 3-5%', "שלב א׳ - 12 דקות\nעלות 3-51", 'שלב א׳ - 120 דקות\nעלות 3-5%'];
    const report = await evaluate({
      cases: loadCases(makeDataset()),
      configs: [BASELINE_CONFIG],
      runs: 3,
      now: () => new Date("2026-11-30T00:00:00Z"),
      transcribe: async ({ caseName, runIndex }) => ({
        text: caseName === "page1" ? outputs[runIndex]! : "טקסט אחר",
        ms: 1000,
      }),
    });
    const result = report.configs[0]!;
    const page1 = result.cases.find((c) => c.caseName === "page1")!;
    assert.equal(page1.hasGold, true);
    assert.equal(page1.runs.length, 3);
    assert.equal(page1.cer!.min, 0);
    assert.ok(page1.cer!.max > 0);
    assert.ok(page1.variance > 0 && page1.variance < 0.3);
    assert.ok(page1.criticalRecall!.min < 1);
    const page2 = result.cases.find((c) => c.caseName === "page2")!;
    assert.equal(page2.hasGold, false);
    assert.equal(page2.cer, undefined);
    assert.equal(page2.variance, 0);
    assert.equal(result.errors, 0);
    assert.equal(result.meanMs, 1000);
    const md = renderReport(report);
    assert.match(md, /\| baseline \| gemini-3\.5-flash-lite \|/);
    assert.doesNotMatch(md, /שלב|עלות/, "private text never appears in the report");
  });

  it("records errors per run instead of aborting", async () => {
    const report = await evaluate({
      cases: loadCases(makeDataset()),
      configs: [BASELINE_CONFIG],
      runs: 2,
      transcribe: async ({ runIndex }) => {
        if (runIndex === 0) throw new Error("gemini_http_429");
        return { text: "x", ms: 5 };
      },
    });
    assert.equal(report.configs[0]!.errors, 2);
    assert.equal(report.configs[0]!.cases[0]!.runs[0]!.error, "gemini_http_429");
  });

  it("ships a baseline equal to production settings", () => {
    assert.equal(PRESETS.baseline, BASELINE_CONFIG);
    assert.equal(BASELINE_CONFIG.model, "gemini-3.5-flash-lite");
    assert.equal(BASELINE_CONFIG.temperature, 0);
    assert.equal(BASELINE_CONFIG.thinkingLevel, "minimal");
    assert.ok(PROMPTS.prod!.includes("תמלל"));
  });
});

describe("Gemini test client", () => {
  const bytes = Buffer.from(IMAGE_FIXTURES.jpeg!, "base64");

  it("sends the key in a header, never in the URL, and scrubs it from errors", async () => {
    const dir = makeDataset();
    const calls: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
    const fetchImpl = (async (url: string, init: any) => {
      calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "טקסט" }] } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const transcribe = createGeminiTranscriber({ apiKey: "SECRET-KEY-123", fetchImpl });
    const out = await transcribe({
      caseName: "page1",
      imagePath: join(dir, "page1.jpg"),
      mimeType: "image/jpeg",
      config: { ...BASELINE_CONFIG, proofread: "none", mediaResolution: "high" },
      runIndex: 0,
    });
    assert.equal(out.text, "טקסט");
    assert.equal(calls.length, 1);
    assert.ok(!calls[0]!.url.includes("SECRET-KEY-123"));
    assert.equal(calls[0]!.headers["x-goog-api-key"], "SECRET-KEY-123");
    assert.equal(calls[0]!.body.generationConfig.mediaResolution, "MEDIA_RESOLUTION_HIGH");
    assert.equal(calls[0]!.body.generationConfig.temperature, 0);
    assert.equal(scrub("bad SECRET-KEY-123 here", "SECRET-KEY-123"), "bad [redacted] here");
    assert.ok(bytes.length > 0);
  });

  it("runs the production proofread prompt as a second call when configured", async () => {
    const dir = makeDataset();
    const calls: any[] = [];
    const fetchImpl = (async (url: string, init: any) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "מתוקן" }] } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const transcribe = createGeminiTranscriber({ apiKey: "k", fetchImpl });
    const out = await transcribe({
      caseName: "page1",
      imagePath: join(dir, "page1.jpg"),
      mimeType: "image/jpeg",
      config: { ...BASELINE_CONFIG, proofread: "prod" },
      runIndex: 0,
    });
    assert.equal(out.text, "מתוקן");
    assert.equal(calls.length, 2);
    assert.match(calls[1].url, /gemini-3\.1-flash-lite/);
    assert.ok(calls[1].body.systemInstruction);
  });

  it("builds a request without thinking/resolution when not configured", () => {
    const body = geminiRequestBody(
      { id: "x", model: "m", prompt: "prod", temperature: 1 },
      { bytes: new Uint8Array(bytes), mimeType: "image/jpeg" },
      "p",
    ) as any;
    assert.equal(body.generationConfig.thinkingConfig, undefined);
    assert.equal(body.generationConfig.mediaResolution, undefined);
    assert.equal(body.generationConfig.temperature, 1);
  });
});

describe("CLI", () => {
  it("refuses to run without GEMINI_TEST_API_KEY and never falls back to the production key", () => {
    const dir = makeDataset();
    const env = { ...process.env, GEMINI_API_KEY: "prod-key-must-not-be-used" } as NodeJS.ProcessEnv;
    delete env.GEMINI_TEST_API_KEY;
    const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/ocr-eval.ts", "--data", dir], {
      cwd: join(import.meta.dirname, "..", ".."),
      env,
      encoding: "utf8",
    });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /GEMINI_TEST_API_KEY is not set/);
    assert.ok(!result.stderr.includes("prod-key-must-not-be-used"));
    assert.ok(!result.stdout.includes("prod-key-must-not-be-used"));
  });

  it("scores existing transcriptions offline with --candidates (no key needed)", () => {
    const dir = makeDataset();
    const cand = mkdtempSync(join(tmpdir(), "ocr-cand-"));
    writeFileSync(join(cand, "page1.baseline.1.txt"), "שלב א׳ - 120 דקות\nעלות 3-5%");
    writeFileSync(join(cand, "page2.baseline.1.txt"), "כל דבר");
    const out = mkdtempSync(join(tmpdir(), "ocr-out-"));
    const env = { ...process.env } as NodeJS.ProcessEnv;
    delete env.GEMINI_TEST_API_KEY;
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", "scripts/ocr-eval.ts", "--data", dir, "--candidates", cand, "--runs", "1", "--out", out],
      { cwd: join(import.meta.dirname, "..", ".."), env, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /\| baseline \|/);
    assert.match(result.stdout, /0\.0%/);
  });

  it("refuses a key file that others can read, without printing it", () => {
    const dir = makeDataset();
    const keyFile = join(dir, "key");
    writeFileSync(keyFile, "TOPSECRET-KEY\n", { mode: 0o644 });
    chmodSync(keyFile, 0o644);
    const env = { ...process.env } as NodeJS.ProcessEnv;
    delete env.GEMINI_TEST_API_KEY;
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", "scripts/ocr-eval.ts", "--data", dir, "--key-file", keyFile],
      { cwd: join(import.meta.dirname, "..", ".."), env, encoding: "utf8" },
    );
    assert.equal(result.status, 2);
    assert.match(result.stderr, /must not be readable/);
    assert.ok(!result.stderr.includes("TOPSECRET-KEY") && !result.stdout.includes("TOPSECRET-KEY"));
  });
});
