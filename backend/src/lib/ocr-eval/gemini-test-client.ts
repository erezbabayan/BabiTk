/**
 * Gemini calls for the local OCR eval. Uses ONLY GEMINI_TEST_API_KEY (never the
 * production GEMINI_API_KEY). The key goes in a header, never in a URL, and is
 * scrubbed from every error message.
 */

import { readFileSync } from "node:fs";

import { inboundHebrewProofreadPrompt } from "../../../../shared/ingest/notebookOcr.ts";
import { textFromGeminiGenerateContent } from "../../../../supabase/functions/_shared/notebook-ocr.ts";
import { correctPageOrientation, scorePageUpright } from "../../../../supabase/functions/_shared/image-orientation.ts";
import { safeNormalizeOcrText } from "../../../../supabase/functions/_shared/ocr-text-normalize.ts";
import { PROMPTS, type EvalConfig, type Transcribe } from "./runner.ts";

export const TEST_KEY_ENV = "GEMINI_TEST_API_KEY";

export function scrub(message: string, apiKey: string): string {
  return apiKey ? message.split(apiKey).join("[redacted]") : message;
}

export function geminiRequestBody(
  config: EvalConfig,
  image: { bytes: Uint8Array; mimeType: string },
  promptText: string,
): Record<string, unknown> {
  return {
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { mimeType: image.mimeType, data: Buffer.from(image.bytes).toString("base64") } },
          { text: promptText },
        ],
      },
    ],
    generationConfig: {
      temperature: config.temperature,
      maxOutputTokens: 4096 + (config.thinkingLevel && config.thinkingLevel !== "minimal" ? 2048 : 512),
      ...(config.thinkingLevel ? { thinkingConfig: { thinkingLevel: config.thinkingLevel } } : {}),
      ...(config.mediaResolution
        ? { mediaResolution: `MEDIA_RESOLUTION_${config.mediaResolution.toUpperCase()}` }
        : {}),
    },
  };
}

async function postGemini(
  apiKey: string,
  model: string,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<string> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
      },
    );
    const payload: unknown = await response.json().catch(() => null);
    if (response.ok) return textFromGeminiGenerateContent(payload);
    const transient = response.status === 429 || response.status >= 500;
    if (transient && attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 6_000 * (attempt + 1)));
      continue;
    }
    throw new Error(scrub(`gemini_http_${response.status}`, apiKey));
  }
  throw new Error("gemini_retries_exhausted");
}

export type ImagePreprocess = (
  bytes: Uint8Array,
  mimeType: string,
  config: EvalConfig,
) => Promise<{ bytes: Uint8Array; mimeType: string }[]>;

/** Optional downscale (experiments): longest side <= config.maxSide, re-encoded as JPEG q90. */
export const defaultPreprocess: ImagePreprocess = async (bytes, mimeType, config) => {
  if (!config.maxSide) return [{ bytes, mimeType }];
  const { default: sharp } = await import("sharp");
  const resized = await sharp(bytes)
    .rotate()
    .resize({ width: config.maxSide, height: config.maxSide, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();
  return [{ bytes: new Uint8Array(resized), mimeType: "image/jpeg" }];
};

export function createGeminiTranscriber(options: {
  apiKey: string;
  rpm?: number;
  fetchImpl?: typeof fetch;
  preprocess?: ImagePreprocess;
}): Transcribe {
  const fetchImpl = options.fetchImpl ?? fetch;
  const minGapMs = options.rpm ? Math.ceil(60_000 / options.rpm) : 0;
  const preprocess = options.preprocess ?? defaultPreprocess;
  let lastCall = 0;
  const throttle = async () => {
    const wait = lastCall + minGapMs - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastCall = Date.now();
  };
  return async ({ imagePath, mimeType, config }) => {
    const promptText = PROMPTS[config.prompt];
    if (!promptText) throw new Error(`unknown_prompt:${config.prompt}`);
    const started = Date.now();
    let original: Uint8Array = new Uint8Array(readFileSync(imagePath));
    if (config.orientation === "detect") {
      await throttle();
      const outcome = await correctPageOrientation({
        bytes: original,
        mimeType,
        score: async (bytes, mime) => {
          await throttle();
          return scorePageUpright({ bytes, mimeType: mime, apiKey: options.apiKey, fetchImpl });
        },
      });
      original = outcome.bytes;
      console.log(
        `  [orientation] ${imagePath.split("/").pop()}: applied=${outcome.applied} scores=${JSON.stringify(outcome.scores)}${outcome.skipped ? ` (${outcome.skipped})` : ""}`,
      );
    }
    const images = await preprocess(original, mimeType, config);
    const pieces: string[] = [];
    for (const image of images) {
      await throttle();
      pieces.push(
        await postGemini(options.apiKey, config.model, geminiRequestBody(config, image, promptText), fetchImpl),
      );
    }
    let text = pieces.join("\n").trim();
    if (config.proofread === "safe") text = safeNormalizeOcrText(text) || text;
    if (config.proofread === "prod" && text) {
      await throttle();
      const refined = await postGemini(
        options.apiKey,
        "gemini-3.1-flash-lite",
        {
          systemInstruction: { parts: [{ text: inboundHebrewProofreadPrompt }] },
          contents: [{ role: "user", parts: [{ text }] }],
          generationConfig: { temperature: 0, maxOutputTokens: 4096 },
        },
        fetchImpl,
      );
      if (refined.trim()) text = refined.trim();
    }
    return { text, ms: Date.now() - started };
  };
}
