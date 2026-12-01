/**
 * Page orientation for scans (step 3).
 *
 * Phone photos of notebooks often arrive sideways or upside-down; a rotated page loses
 * about half of the characters in OCR (measured: CER ~50% vs ~1% upright).
 *
 * How it works (no image decoding, so it is free on CPU and works at any resolution):
 *  1. Gemini honours the JPEG EXIF Orientation tag, so "rotating" a page = writing that tag.
 *  2. We ask a cheap vision call "how upright/readable is the text, 0-10?" for the image as is.
 *     If it scores high we are done (the normal case: one extra small call).
 *  3. Otherwise we score the three other orientations (same bytes, different tag) and pick
 *     the clear winner. A rotation is applied only when the winner is clearly better,
 *     otherwise the original bytes are used unchanged.
 *
 * Measured on 11 test pages (printed, handwriting-like, phone photos, real notebook page,
 * rotated 0/90/180/270): the winner was the correct orientation every time, with scores
 * of 10 vs 0 — absolute "which way is the top?" questions were wrong ~50% of the time.
 *
 * Everything is best-effort: any failure returns the original bytes.
 */

import { bytesToBase64 } from "./audio-format.ts";
import { normalizeImageMime, sniffImageContainer } from "./image-bytes.ts";

/** Extra clockwise rotation needed to make the page upright. */
export type Rotation = 0 | 90 | 180 | 270;

export const ORIENTATION_MODEL_DEFAULT = "gemini-3.5-flash-lite";
export const ORIENTATION_TIMEOUT_MS = 12_000;
/** Already-upright threshold: skip the other three calls. */
export const UPRIGHT_SCORE = 8;
export const MIN_WINNER_SCORE = 7;
export const MIN_WINNER_MARGIN = 3;

export const ORIENTATION_PROMPT = `Look at the text in this image. Is the main text shown upright, so a person could read it normally line by line without turning their head or the page? Rate from 0 to 10: 10 = perfectly upright and readable; 0 = the text is sideways or upside-down. Answer with the number only.`;

export function parseOrientationScore(text: string): number | null {
  const match = text.trim().match(/\d+(?:\.\d+)?/);
  if (!match) return null;
  const value = Number(match[0]);
  return Number.isFinite(value) && value >= 0 && value <= 10 ? value : null;
}

/** EXIF Orientation value that displays the pixels turned by `degrees` clockwise. */
const EXIF_TAG_FOR_ROTATION: Record<90 | 180 | 270, number> = { 90: 6, 180: 3, 270: 8 };

/** JPEG EXIF Orientation (1..8) or null when absent / not a JPEG. */
export function readJpegExifOrientation(bytes: Uint8Array): number | null {
  if (bytes.length < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 4 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xda || marker === 0xd9) return null;
    const length = ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0);
    if (marker === 0xe1 && length >= 14) {
      const start = at + 4;
      const isExif =
        bytes[start] === 0x45 && bytes[start + 1] === 0x78 && bytes[start + 2] === 0x69 && bytes[start + 3] === 0x66;
      if (isExif) {
        const tiff = start + 6;
        const little = bytes[tiff] === 0x49;
        const u16 = (p: number) =>
          little ? (bytes[p] ?? 0) | ((bytes[p + 1] ?? 0) << 8) : ((bytes[p] ?? 0) << 8) | (bytes[p + 1] ?? 0);
        const u32 = (p: number) =>
          little
            ? ((bytes[p] ?? 0) | ((bytes[p + 1] ?? 0) << 8) | ((bytes[p + 2] ?? 0) << 16) | ((bytes[p + 3] ?? 0) << 24)) >>> 0
            : (((bytes[p] ?? 0) << 24) | ((bytes[p + 1] ?? 0) << 16) | ((bytes[p + 2] ?? 0) << 8) | (bytes[p + 3] ?? 0)) >>> 0;
        const ifd = tiff + u32(tiff + 4);
        const count = u16(ifd);
        for (let i = 0; i < count && i < 64; i += 1) {
          const entry = ifd + 2 + i * 12;
          if (u16(entry) === 0x0112) {
            const value = u16(entry + 8);
            return value >= 1 && value <= 8 ? value : null;
          }
        }
      }
      // Another APP1 (e.g. XMP) — keep looking.
    }
    at += 2 + length;
  }
  return null;
}

/**
 * A copy of a JPEG that displays turned by `degrees` clockwise: a minimal EXIF APP1
 * (Orientation only) right after SOI. Pixel data is untouched. Existing EXIF is dropped
 * (the caller only calls this when there was none worth keeping).
 */
export function jpegWithRotation(bytes: Uint8Array, degrees: 90 | 180 | 270): Uint8Array {
  const tag = EXIF_TAG_FOR_ROTATION[degrees];
  const app1 = new Uint8Array([
    0xff, 0xe1, 0x00, 0x22, // APP1, length 34
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // "Exif\0\0"
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // TIFF big-endian header, IFD0 at 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, tag, 0x00, 0x00, // Orientation SHORT
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ]);
  // Drop any existing Exif APP1 segment(s) so ours is the only orientation.
  const kept: Uint8Array[] = [];
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xda) break;
    const length = ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0);
    const end = at + 2 + length;
    const isExif =
      marker === 0xe1 && bytes[at + 4] === 0x45 && bytes[at + 5] === 0x78 && bytes[at + 6] === 0x69 && bytes[at + 7] === 0x66;
    if (!isExif) kept.push(bytes.subarray(at, end));
    at = end;
  }
  const rest = bytes.subarray(at);
  const total = 2 + app1.length + kept.reduce((sum, part) => sum + part.length, 0) + rest.length;
  const out = new Uint8Array(total);
  out.set([0xff, 0xd8], 0);
  let offset = 2;
  out.set(app1, offset);
  offset += app1.length;
  for (const part of kept) {
    out.set(part, offset);
    offset += part.length;
  }
  out.set(rest, offset);
  return out;
}

export async function scorePageUpright(params: {
  bytes: Uint8Array;
  mimeType: string;
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
}): Promise<number | null> {
  const model = params.model || ORIENTATION_MODEL_DEFAULT;
  const response = await (params.fetchImpl ?? fetch)(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": params.apiKey },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType: normalizeImageMime(params.mimeType), data: bytesToBase64(params.bytes) } },
              { text: ORIENTATION_PROMPT },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 300,
          mediaResolution: "MEDIA_RESOLUTION_MEDIUM",
          thinkingConfig: { thinkingLevel: "minimal" },
        },
      }),
      signal: AbortSignal.timeout(ORIENTATION_TIMEOUT_MS),
    },
  );
  if (!response.ok) return null;
  const payload = (await response.json().catch(() => null)) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>;
  } | null;
  const text = (payload?.candidates?.[0]?.content?.parts ?? [])
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("");
  return parseOrientationScore(text);
}

export type OrientationOutcome = {
  bytes: Uint8Array;
  /** Degrees clockwise applied (0 = original bytes used). */
  applied: Rotation;
  /** Scores per rotation that were evaluated (null = call failed / not asked). */
  scores: Partial<Record<Rotation, number | null>>;
  /** Why nothing was applied (omitted when upright or when a rotation was applied). */
  skipped?: string;
  ms: number;
};

/** Pick the orientation that reads upright. Never throws; falls back to the original bytes. */
export async function correctPageOrientation(params: {
  bytes: Uint8Array;
  mimeType: string;
  score: (bytes: Uint8Array, mimeType: string) => Promise<number | null>;
}): Promise<OrientationOutcome> {
  const started = Date.now();
  const scores: OrientationOutcome["scores"] = {};
  const unchanged = (skipped?: string): OrientationOutcome => ({
    bytes: params.bytes,
    applied: 0,
    scores,
    ...(skipped ? { skipped } : {}),
    ms: Date.now() - started,
  });
  if (sniffImageContainer(params.bytes) !== "jpeg") return unchanged("not_jpeg");
  const exif = readJpegExifOrientation(params.bytes);
  if (exif !== null && exif !== 1) return unchanged("exif_orientation_present");
  const safeScore = async (bytes: Uint8Array): Promise<number | null> => {
    try {
      return await params.score(bytes, params.mimeType);
    } catch {
      return null;
    }
  };
  const s0 = await safeScore(params.bytes);
  scores[0] = s0;
  if (s0 === null) return unchanged("score_failed");
  if (s0 >= UPRIGHT_SCORE) return unchanged();
  const turns: Array<90 | 180 | 270> = [90, 180, 270];
  const candidates = turns.map((degrees) => jpegWithRotation(params.bytes, degrees));
  const results = await Promise.all(candidates.map((candidate) => safeScore(candidate)));
  turns.forEach((degrees, index) => {
    scores[degrees] = results[index] ?? null;
  });
  let best: Rotation = 0;
  let bestScore = s0;
  let second = -1;
  for (const degrees of turns) {
    const value = scores[degrees];
    if (typeof value !== "number") continue;
    if (value > bestScore) {
      second = Math.max(second, bestScore);
      best = degrees;
      bestScore = value;
    } else {
      second = Math.max(second, value);
    }
  }
  if (best === 0) return unchanged("original_best");
  if (bestScore < MIN_WINNER_SCORE || bestScore - second < MIN_WINNER_MARGIN) return unchanged("ambiguous");
  const index = turns.indexOf(best as 90 | 180 | 270);
  return {
    bytes: candidates[index] ?? params.bytes,
    applied: best,
    scores,
    ms: Date.now() - started,
  };
}
