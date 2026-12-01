/**
 * Safe OCR clean-up: typography and whitespace ONLY, never a different word.
 *
 * Why: the old proofread was a text-only LLM (it never saw the image) that "fixed"
 * handwriting readings from context. In production it changed הריון → הפניה,
 * dropped the alternative "(או איש)" and invented מביא-ירוחם — confident text the
 * page never said. Without the image there is no way to know a guess is right, so
 * the default now keeps every letter and digit as the vision model read it and
 * leaves the doubt visible (`[?]`, `[a|b]`).
 *
 * Allowed changes: invisible direction marks, dash variants → "-", Hebrew
 * gershayim/geresh for ASCII/curly quotes between Hebrew letters, runs of spaces,
 * trailing spaces, and more than one blank line in a row.
 */

const DIRECTION_MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const DASH_VARIANTS = /[\u2010-\u2015\u2212]/g;
const HEB = "\\u05d0-\\u05ea";

export function safeNormalizeOcrText(text: string): string {
  const cleaned = text
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(DIRECTION_MARKS, "")
    .replace(DASH_VARIANTS, "-")
    // ע"י / צה"ל / ארה"ב: a double quote inside a Hebrew word is a gershayim.
    .replace(new RegExp(`([${HEB}])["\u201c\u201d\u05f4]([${HEB}])`, "g"), "$1\u05f4$2")
    // דק' / א' / ג'ירפה: an apostrophe right after a Hebrew letter is a geresh.
    .replace(new RegExp(`([${HEB}])['\u2018\u2019\u02bc\`]`, "g"), "$1\u05f3");
  return cleaned
    .split("\n")
    .map((line) => line.replace(/[ \t\u00a0]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type OcrProofreadMode = "safe" | "llm";

/** `OCR_PROOFREAD_MODE=llm` restores the old text-only LLM proofread without a deploy. */
export function resolveOcrProofreadMode(override?: string | null): OcrProofreadMode {
  return override?.trim().toLowerCase() === "llm" ? "llm" : "safe";
}
