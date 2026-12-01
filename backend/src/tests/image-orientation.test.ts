import assert from "node:assert/strict";
import { describe, it } from "node:test";

import sharp from "sharp";

import {
  correctPageOrientation,
  jpegWithRotation,
  parseOrientationScore,
  readJpegExifOrientation,
  scorePageUpright,
} from "../../../supabase/functions/_shared/image-orientation.ts";

async function makeJpeg(withOrientation?: number): Promise<Uint8Array> {
  const base = sharp({ create: { width: 64, height: 32, channels: 3, background: { r: 240, g: 240, b: 240 } } }).jpeg();
  const out = await (withOrientation ? base.withMetadata({ orientation: withOrientation }) : base).toBuffer();
  return new Uint8Array(out);
}

describe("parseOrientationScore", () => {
  it("reads a 0-10 number and rejects everything else", () => {
    assert.equal(parseOrientationScore("10"), 10);
    assert.equal(parseOrientationScore(" 7.5\n"), 7.5);
    assert.equal(parseOrientationScore("Score: 3"), 3);
    assert.equal(parseOrientationScore("up"), null);
    assert.equal(parseOrientationScore("42"), null);
    assert.equal(parseOrientationScore(""), null);
  });
});

describe("jpegWithRotation / readJpegExifOrientation", () => {
  it("writes an EXIF orientation that real decoders honour and keeps the pixels", async () => {
    const original = await makeJpeg();
    assert.equal(readJpegExifOrientation(original), null);
    for (const [degrees, tag] of [[90, 6], [180, 3], [270, 8]] as const) {
      const rotated = jpegWithRotation(original, degrees);
      assert.equal(readJpegExifOrientation(rotated), tag);
      const meta = await sharp(Buffer.from(rotated)).metadata();
      assert.equal(meta.orientation, tag);
      assert.equal(meta.width, 64);
      assert.equal(meta.height, 32);
      // auto-orient shows the turned page: a 90/270 turn swaps width and height
      const shown = await sharp(Buffer.from(rotated)).rotate().toBuffer({ resolveWithObject: true });
      assert.deepEqual(
        [shown.info.width, shown.info.height],
        degrees === 180 ? [64, 32] : [32, 64],
      );
    }
  });

  it("replaces an existing EXIF orientation instead of adding a second one", async () => {
    const withExif = await makeJpeg(6);
    assert.equal(readJpegExifOrientation(withExif), 6);
    const rotated = jpegWithRotation(withExif, 180);
    assert.equal(readJpegExifOrientation(rotated), 3);
    assert.equal((await sharp(Buffer.from(rotated)).metadata()).orientation, 3);
  });

  it("ignores non-JPEG bytes", () => {
    assert.equal(readJpegExifOrientation(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])), null);
  });
});

describe("correctPageOrientation", () => {
  /** A fake model: the page is stored turned `storedTurn` degrees, so it reads upright once turned back. */
  const fakeScorer = (neededTurn: 0 | 90 | 180 | 270, calls: number[] = []) =>
    async (bytes: Uint8Array): Promise<number | null> => {
      const tag = readJpegExifOrientation(bytes);
      const shown = tag === 6 ? 90 : tag === 3 ? 180 : tag === 8 ? 270 : 0;
      calls.push(shown);
      return shown === neededTurn ? 10 : 0;
    };

  it("does nothing (one call) when the page is already upright", async () => {
    const bytes = await makeJpeg();
    const calls: number[] = [];
    const outcome = await correctPageOrientation({ bytes, mimeType: "image/jpeg", score: fakeScorer(0, calls) });
    assert.equal(outcome.applied, 0);
    assert.equal(outcome.bytes, bytes);
    assert.deepEqual(calls, [0]);
  });

  it("finds the right turn for 90 / 180 / 270 and returns tagged bytes", async () => {
    const bytes = await makeJpeg();
    for (const needed of [90, 180, 270] as const) {
      const outcome = await correctPageOrientation({ bytes, mimeType: "image/jpeg", score: fakeScorer(needed) });
      assert.equal(outcome.applied, needed);
      assert.notEqual(outcome.bytes, bytes);
      assert.equal(readJpegExifOrientation(outcome.bytes), { 90: 6, 180: 3, 270: 8 }[needed]);
    }
  });

  it("keeps the original when the scores are ambiguous or the model fails", async () => {
    const bytes = await makeJpeg();
    const ambiguous = await correctPageOrientation({
      bytes,
      mimeType: "image/jpeg",
      score: async () => 6,
    });
    assert.equal(ambiguous.applied, 0);
    assert.equal(ambiguous.skipped, "original_best");

    let call = 0;
    const closeRace = await correctPageOrientation({
      bytes,
      mimeType: "image/jpeg",
      score: async () => [2, 8, 7, 1][call++] ?? 0,
    });
    assert.equal(closeRace.applied, 0);
    assert.equal(closeRace.skipped, "ambiguous");

    const failed = await correctPageOrientation({
      bytes,
      mimeType: "image/jpeg",
      score: async () => {
        throw new Error("boom");
      },
    });
    assert.equal(failed.applied, 0);
    assert.equal(failed.skipped, "score_failed");
  });

  it("skips non-JPEG images and photos that already carry an EXIF rotation", async () => {
    const png = new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).png().toBuffer());
    let calls = 0;
    const score = async () => {
      calls += 1;
      return 0;
    };
    assert.equal((await correctPageOrientation({ bytes: png, mimeType: "image/png", score })).skipped, "not_jpeg");
    const exif = await makeJpeg(6);
    assert.equal((await correctPageOrientation({ bytes: exif, mimeType: "image/jpeg", score })).skipped, "exif_orientation_present");
    assert.equal(calls, 0);
  });
});

describe("scorePageUpright", () => {
  it("sends the image with the key in a header and parses the number", async () => {
    let seen: { url: string; headers: Record<string, string>; body: string } | null = null;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, headers: init.headers as Record<string, string>, body: String(init.body) };
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "9" }] } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const score = await scorePageUpright({
      bytes: await makeJpeg(),
      mimeType: "image/jpeg",
      apiKey: "test-key",
      fetchImpl,
    });
    assert.equal(score, 9);
    assert.ok(seen);
    const call = seen as { url: string; headers: Record<string, string>; body: string };
    assert.equal(call.headers["x-goog-api-key"], "test-key");
    assert.ok(!call.url.includes("test-key"));
    assert.match(call.body, /MEDIA_RESOLUTION_MEDIUM/);
    const failing = (async () => new Response("{}", { status: 503 })) as unknown as typeof fetch;
    assert.equal(
      await scorePageUpright({ bytes: await makeJpeg(), mimeType: "image/jpeg", apiKey: "k", fetchImpl: failing }),
      null,
    );
  });
});
