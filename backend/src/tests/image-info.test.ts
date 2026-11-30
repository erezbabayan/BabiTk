import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildOcrRunInfo,
  originalImageStoragePath,
  readImageSize,
  storeOriginalImage,
} from "../../../supabase/functions/_shared/image-info.ts";
import { IMAGE_FIXTURES } from "./fixtures/image-fixtures.ts";

const bytesOf = (key: string) => new Uint8Array(Buffer.from(IMAGE_FIXTURES[key]!, "base64"));

describe("readImageSize", () => {
  it("reads JPEG (baseline and progressive), PNG and WebP (lossy, lossless) sizes from the header", () => {
    assert.deepEqual(readImageSize(bytesOf("jpeg")), { width: 37, height: 23 });
    assert.deepEqual(readImageSize(bytesOf("jpegProgressive")), { width: 640, height: 480 });
    assert.deepEqual(readImageSize(bytesOf("png")), { width: 41, height: 19 });
    assert.deepEqual(readImageSize(bytesOf("webpLossy")), { width: 50, height: 30 });
    assert.deepEqual(readImageSize(bytesOf("webpLossless")), { width: 33, height: 77 });
  });

  it("reads a VP8X (extended) WebP header", () => {
    const bytes = new Uint8Array(40);
    bytes.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58]);
    // canvas width-1 = 1199 (0x4af), height-1 = 1599 (0x63f), 24-bit little endian
    bytes.set([0xaf, 0x04, 0x00], 24);
    bytes.set([0x3f, 0x06, 0x00], 27);
    assert.deepEqual(readImageSize(bytes), { width: 1200, height: 1600 });
  });

  it("returns null for garbage, truncated files and unknown containers instead of throwing", () => {
    assert.equal(readImageSize(new Uint8Array(0)), null);
    assert.equal(readImageSize(new Uint8Array(64).fill(7)), null);
    assert.equal(readImageSize(bytesOf("jpeg").slice(0, 12)), null);
    assert.equal(readImageSize(bytesOf("png").slice(0, 20)), null);
  });
});

describe("originalImageStoragePath", () => {
  it("puts the user id first (storage policy) and keeps a safe extension", () => {
    assert.equal(
      originalImageStoragePath("u-1", bytesOf("jpeg"), { label: "notebook", now: 1700 }),
      "u-1/1700-notebook.jpg",
    );
    assert.equal(originalImageStoragePath("u-1", bytesOf("png"), { now: 5 }), "u-1/5-notebook.png");
    assert.equal(originalImageStoragePath("u-1", bytesOf("webpLossy"), { label: "wa/../x", now: 5 }), "u-1/5-wax.webp");
  });

  it("refuses non-image bytes", () => {
    assert.equal(originalImageStoragePath("u-1", new Uint8Array(64).fill(1)), null);
  });
});

describe("storeOriginalImage", () => {
  it("uploads to the private source-materials bucket and returns the path", async () => {
    const calls: Array<{ bucket: string; path: string; type: string; upsert: boolean }> = [];
    const client = {
      storage: {
        from: (bucket: string) => ({
          upload: async (path: string, body: Blob, options: { contentType: string; upsert: boolean }) => {
            calls.push({ bucket, path, type: options.contentType, upsert: options.upsert });
            assert.ok(body.size > 0);
            return { error: null };
          },
        }),
      },
    };
    const path = await storeOriginalImage(client, "u-9", bytesOf("jpeg"), "image/jpeg", "notebook");
    assert.match(path ?? "", /^u-9\/\d+-notebook\.jpg$/);
    assert.deepEqual(calls.map(({ bucket, type, upsert }) => ({ bucket, type, upsert })), [
      { bucket: "source-materials", type: "image/jpeg", upsert: false },
    ]);
  });

  it("never throws: an upload error or exception just means no stored path", async () => {
    const failing = { storage: { from: () => ({ upload: async () => ({ error: { message: "boom" } }) }) } };
    const throwing = { storage: { from: () => ({ upload: async () => { throw new Error("net"); } }) } };
    const quiet = console.error;
    console.error = () => {};
    try {
      assert.equal(await storeOriginalImage(failing, "u", bytesOf("png"), "image/png"), null);
      assert.equal(await storeOriginalImage(throwing, "u", bytesOf("png"), "image/png"), null);
      assert.equal(await storeOriginalImage(failing, "u", new Uint8Array(64), "image/png"), null);
    } finally {
      console.error = quiet;
    }
  });
});

describe("buildOcrRunInfo", () => {
  it("logs model, size and attempts without any text", () => {
    const info = buildOcrRunInfo(
      {
        engine: "gemini",
        model: "gemini-3.6-flash",
        attempts: ["gemini(gemini-3.5-flash-lite):http_429"],
        promptVersion: "v1",
        ocrMs: 4200,
      },
      bytesOf("jpegProgressive"),
      "image/jpeg",
    );
    assert.equal(info.model, "gemini-3.6-flash");
    assert.equal(info.image_width, 640);
    assert.equal(info.image_height, 480);
    assert.equal(info.image_bytes, bytesOf("jpegProgressive").byteLength);
    assert.equal(info.ocr_ms, 4200);
    assert.deepEqual(info.attempts, ["gemini(gemini-3.5-flash-lite):http_429"]);
    assert.equal(info.prompt_version, "v1");
  });

  it("tolerates a missing model and unreadable size", () => {
    const info = buildOcrRunInfo({}, new Uint8Array(64), "image/jpeg");
    assert.equal(info.model, null);
    assert.equal(info.image_width, null);
    assert.equal(info.engine, "unknown");
  });
});
