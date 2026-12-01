/**
 * OCR evaluation metrics for Hebrew handwriting. Pure functions, no I/O.
 *
 * - CER / WER after a normalization that removes differences that are not
 *   transcription errors (niqqud, quote/geresh/dash variants, spacing, line breaks).
 * - "Critical tokens" (numbers, %, dates, Latin words) because one wrong digit
 *   ruins a note even when the character error rate looks fine.
 * - Run-to-run variance: how much two runs on the SAME image disagree.
 */

const NIQQUD_AND_MARKS = /[\u0591-\u05c7]/g;
const DIRECTION_MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const DASHES = /[\u2010-\u2015\u2212\u05be]/g;
const DOUBLE_QUOTES = /[\u201c\u201d\u201e\u05f4\u02ba]/g; // “ ” „ ״ ʺ
const SINGLE_QUOTES = /[\u2018\u2019\u201a\u05f3\u02b9`´]/g; // ‘ ’ ‚ ׳ ʹ ` ´

export function normalizeForOcrEval(text: string): string {
  return text
    .normalize("NFC")
    .replace(DIRECTION_MARKS, "")
    .replace(NIQQUD_AND_MARKS, "")
    .replace(DASHES, "-")
    .replace(DOUBLE_QUOTES, '"')
    .replace(SINGLE_QUOTES, "'")
    // List bullets are layout, not text: drop a leading "-", "*" or "•" on each line.
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*•·]+\s+/u, ""))
    .join(" ")
    // Dash spacing is arbitrary in handwriting: "5% - 3" == "5%-3".
    .replace(/\s*-\s*/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Levenshtein distance over any two arrays/strings of comparable items (code points for text). */
export function editDistance<T>(a: ArrayLike<T>, b: ArrayLike<T>): number {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;
  let previous = Array.from({ length: m + 1 }, (_, index) => index);
  for (let i = 1; i <= n; i += 1) {
    const current = [i];
    for (let j = 1; j <= m; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
    }
    previous = current;
  }
  return previous[m]!;
}

const codePoints = (text: string): string[] => Array.from(text);
const words = (text: string): string[] => (text ? text.split(" ") : []);

/** Character error rate against a reference: edits / reference length (can exceed 1). */
export function cer(reference: string, hypothesis: string): number {
  const ref = codePoints(normalizeForOcrEval(reference));
  const hyp = codePoints(normalizeForOcrEval(hypothesis));
  if (ref.length === 0) return hyp.length === 0 ? 0 : 1;
  return editDistance(ref, hyp) / ref.length;
}

/** Word error rate against a reference (normalized, whitespace tokenized). */
export function wer(reference: string, hypothesis: string): number {
  const ref = words(normalizeForOcrEval(reference));
  const hyp = words(normalizeForOcrEval(hypothesis));
  if (ref.length === 0) return hyp.length === 0 ? 0 : 1;
  return editDistance(ref, hyp) / ref.length;
}

/** Symmetric disagreement between two transcriptions, 0 (same) … 1 (nothing in common). */
export function disagreement(a: string, b: string): number {
  const x = codePoints(normalizeForOcrEval(a));
  const y = codePoints(normalizeForOcrEval(b));
  const longest = Math.max(x.length, y.length);
  if (longest === 0) return 0;
  return editDistance(x, y) / longest;
}

/** Mean pairwise disagreement across runs of the same image (0 when fewer than two runs). */
export function runVariance(texts: string[]): number {
  if (texts.length < 2) return 0;
  let total = 0;
  let pairs = 0;
  for (let i = 0; i < texts.length; i += 1) {
    for (let j = i + 1; j < texts.length; j += 1) {
      total += disagreement(texts[i]!, texts[j]!);
      pairs += 1;
    }
  }
  return total / pairs;
}

const CRITICAL = /[\p{N}]|%|[A-Za-z]/u;

/** Tokens that must be exact: anything with a digit, a percent sign or Latin letters. Punctuation at the edges is ignored. */
export function criticalTokens(text: string): string[] {
  return words(normalizeForOcrEval(text))
    .map((token) => token.replace(/^[^\p{L}\p{N}%]+|[^\p{L}\p{N}%]+$/gu, ""))
    .filter((token) => token.length > 0 && CRITICAL.test(token));
}

function multiset(tokens: string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const token of tokens) map.set(token, (map.get(token) ?? 0) + 1);
  return map;
}

/** Share of the reference's critical tokens found in the hypothesis (multiset match), and share of hypothesis ones that are right. */
export function criticalTokenScore(
  reference: string,
  hypothesis: string,
): { recall: number; precision: number; referenceCount: number } {
  const ref = criticalTokens(reference);
  const hyp = criticalTokens(hypothesis);
  const refSet = multiset(ref);
  const hypSet = multiset(hyp);
  let matched = 0;
  for (const [token, count] of refSet) matched += Math.min(count, hypSet.get(token) ?? 0);
  return {
    recall: ref.length === 0 ? 1 : matched / ref.length,
    precision: hyp.length === 0 ? (ref.length === 0 ? 1 : 0) : matched / hyp.length,
    referenceCount: ref.length,
  };
}

/** How many unsure markers the transcription carries (`[?]`, `?` after a word, `[a|b]`). */
export function uncertainMarkerCount(text: string): number {
  const bracket = text.match(/\[[^\]\n]*\?[^\]\n]*\]|\[[^\]\n]*\|[^\]\n]*\]/g)?.length ?? 0;
  const bare = text.replace(/\[[^\]\n]*\]/g, " ").match(/(?:^|\s)\?+(?=\s|$)|[\p{L}\p{N}]\?(?=\s|$)/gu)?.length ?? 0;
  return bracket + bare;
}

export type Summary = { n: number; mean: number; median: number; min: number; max: number; stdev: number };

export function summarize(values: number[]): Summary {
  const n = values.length;
  if (n === 0) return { n: 0, mean: NaN, median: NaN, min: NaN, max: NaN, stdev: NaN };
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((sum, value) => sum + value, 0) / n;
  const middle = Math.floor(n / 2);
  const median = n % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / n;
  return { n, mean, median, min: sorted[0]!, max: sorted[n - 1]!, stdev: Math.sqrt(variance) };
}

export type RunScore = {
  cer: number;
  wer: number;
  criticalRecall: number;
  criticalPrecision: number;
  uncertainMarkers: number;
};

export function scoreAgainstGold(gold: string, hypothesis: string): RunScore {
  const critical = criticalTokenScore(gold, hypothesis);
  return {
    cer: cer(gold, hypothesis),
    wer: wer(gold, hypothesis),
    criticalRecall: critical.recall,
    criticalPrecision: critical.precision,
    uncertainMarkers: uncertainMarkerCount(hypothesis),
  };
}
