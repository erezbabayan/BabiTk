/**
 * Cheap, dependency-free image facts (no decoding): pixel size from the file
 * header and a storage path for the original upload. Used to log what was sent
 * to OCR and to keep the original image for re-runs.
 */

import { sniffImageContainer, type ImageContainer } from "./image-bytes.ts";

export type ImageSize = { width: number; height: number };

function u16be(bytes: Uint8Array, at: number): number {
  return ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
}
function u32be(bytes: Uint8Array, at: number): number {
  return (
    (((bytes[at] ?? 0) << 24) | ((bytes[at + 1] ?? 0) << 16) | ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0)) >>> 0
  );
}
function u16le(bytes: Uint8Array, at: number): number {
  return (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
}
function u24le(bytes: Uint8Array, at: number): number {
  return (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16);
}

function jpegSize(bytes: Uint8Array): ImageSize | null {
  let at = 2;
  while (at + 9 < bytes.byteLength) {
    if (bytes[at] !== 0xff) {
      at += 1;
      continue;
    }
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Standalone markers without a length.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    const length = u16be(bytes, at + 2);
    const isSof =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      const height = u16be(bytes, at + 5);
      const width = u16be(bytes, at + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

function pngSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.byteLength < 24) return null;
  const width = u32be(bytes, 16);
  const height = u32be(bytes, 20);
  return width > 0 && height > 0 ? { width, height } : null;
}

function webpSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.byteLength < 30) return null;
  const tag = String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0);
  if (tag === "VP8X") {
    return { width: u24le(bytes, 24) + 1, height: u24le(bytes, 27) + 1 };
  }
  if (tag === "VP8 ") {
    return { width: u16le(bytes, 26) & 0x3fff, height: u16le(bytes, 28) & 0x3fff };
  }
  if (tag === "VP8L") {
    const b0 = bytes[21] ?? 0;
    const b1 = bytes[22] ?? 0;
    const b2 = bytes[23] ?? 0;
    const b3 = bytes[24] ?? 0;
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return { width, height };
  }
  return null;
}

export function readImageSize(bytes: Uint8Array): ImageSize | null {
  try {
    const container = sniffImageContainer(bytes);
    if (container === "jpeg") return jpegSize(bytes);
    if (container === "png") return pngSize(bytes);
    if (container === "webp") return webpSize(bytes);
  } catch {
    // Header parsing is best-effort logging only.
  }
  return null;
}

const EXTENSION: Partial<Record<ImageContainer, string>> = {
  jpeg: "jpg",
  png: "png",
  webp: "webp",
};

/** `<userId>/<ts>-<label>.<ext>` inside the private `source-materials` bucket (policy: first folder = user id). */
export function originalImageStoragePath(
  userId: string,
  bytes: Uint8Array,
  options: { label?: string; now?: number } = {},
): string | null {
  const extension = EXTENSION[sniffImageContainer(bytes)];
  if (!extension) return null;
  const label = (options.label ?? "notebook").replace(/[^a-z0-9_-]/gi, "").slice(0, 40) || "notebook";
  return `${userId}/${options.now ?? Date.now()}-${label}.${extension}`;
}

/** What we log about an OCR run. Never contains text or secrets. */
export type OcrRunInfo = {
  engine: string;
  model: string | null;
  attempts: string[];
  prompt_version: string | null;
  proofread: string | null;
  image_bytes: number;
  image_mime: string;
  image_width: number | null;
  image_height: number | null;
  ocr_ms: number | null;
  /** Degrees the page was turned before OCR (step 3); 0 = as received. */
  orientation_applied: number;
  orientation_skipped: string | null;
};

/** The slice of a Supabase client used for the upload (keeps this file Deno/Node neutral). */
export type StorageUploader = {
  storage: {
    from(bucket: string): {
      upload(
        path: string,
        body: Blob,
        options: { contentType: string; upsert: boolean },
      ): PromiseLike<{ error: { message: string } | null }>;
    };
  };
};

/** Facts about one OCR run for source_materials.metadata.ocr_run (no text, no secrets). */
export function buildOcrRunInfo(
  transcribed: {
    engine?: string;
    model?: string;
    attempts?: string[];
    promptVersion?: string;
    proofreadMode?: string;
    ocrMs?: number;
    imageMimeType?: string;
    orientationApplied?: number;
    orientationSkipped?: string;
  },
  bytes: Uint8Array,
  mimeType: string,
): OcrRunInfo {
  const size = readImageSize(bytes);
  return {
    engine: transcribed.engine ?? "unknown",
    model: transcribed.model ?? null,
    attempts: (transcribed.attempts ?? []).slice(0, 6).map((attempt) => attempt.slice(0, 160)),
    prompt_version: transcribed.promptVersion ?? null,
    proofread: transcribed.proofreadMode ?? null,
    image_bytes: bytes.byteLength,
    image_mime: transcribed.imageMimeType ?? mimeType,
    image_width: size?.width ?? null,
    image_height: size?.height ?? null,
    ocr_ms: transcribed.ocrMs ?? null,
    orientation_applied: transcribed.orientationApplied ?? 0,
    orientation_skipped: transcribed.orientationSkipped ?? null,
  };
}

/**
 * Keeps the original image in the private `source-materials` bucket so a scan can be
 * re-run or evaluated later. Best effort: a failed upload never fails the scan.
 */
export async function storeOriginalImage(
  supabase: StorageUploader,
  userId: string,
  bytes: Uint8Array,
  mimeType: string,
  label = "notebook",
): Promise<string | null> {
  const path = originalImageStoragePath(userId, bytes, { label });
  if (!path) return null;
  try {
    const { error } = await supabase.storage
      .from("source-materials")
      .upload(path, new Blob([new Uint8Array(bytes)], { type: mimeType }), {
        contentType: mimeType,
        upsert: false,
      });
    if (error) {
      console.error("original image storage upload failed", error.message);
      return null;
    }
    return path;
  } catch (error) {
    console.error("original image storage upload failed", error instanceof Error ? error.message : error);
    return null;
  }
}
