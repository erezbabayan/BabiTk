import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  cer,
  criticalTokenScore,
  criticalTokens,
  disagreement,
  editDistance,
  normalizeForOcrEval,
  runVariance,
  scoreAgainstGold,
  summarize,
  uncertainMarkerCount,
  wer,
} from "../lib/ocr-eval/metrics.ts";

describe("normalizeForOcrEval", () => {
  it("ignores niqqud, quote/geresh/dash variants, spacing and line breaks", () => {
    assert.equal(
      normalizeForOcrEval("שָׁלוֹם  ע״י\nהרופא – 3-5%"),
      normalizeForOcrEval('שלום ע"י הרופא - 3-5%'),
    );
    assert.equal(normalizeForOcrEval("שלב א׳ - 120 דק׳"), normalizeForOcrEval("שלב א' – 120 דק'"));
    assert.equal(normalizeForOcrEval("5% - 3"), "5%-3");
    assert.equal(normalizeForOcrEval("- שורה ראשונה\n* שורה שנייה"), "שורה ראשונה שורה שנייה");
  });
});

describe("editDistance / cer / wer", () => {
  it("counts insertions, deletions and substitutions", () => {
    assert.equal(editDistance("kitten", "sitting"), 3);
    assert.equal(editDistance("", "abc"), 3);
    assert.equal(editDistance(["a", "b"], ["a", "c", "b"]), 1);
  });

  it("CER is 0 for identical text (even with different quotes) and counts real errors", () => {
    assert.equal(cer("ע״י הרופא", 'ע"י הרופא'), 0);
    assert.equal(cer("שלום עולם", "שלום עולן"), 1 / 9);
    assert.equal(cer("", ""), 0);
    assert.equal(cer("", "x"), 1);
    assert.ok(cer("אב", "אבגדהוזחט") > 1);
  });

  it("WER counts whole-word errors", () => {
    assert.equal(wer("זמן נוסף 120 דקות", "זמן נוסף 12 דקות"), 1 / 4);
    assert.equal(wer("a b c", "a b c"), 0);
  });
});

describe("critical tokens", () => {
  it("extracts numbers, percents, dates and Latin words, ignoring edge punctuation", () => {
    assert.deepEqual(criticalTokens("עלות 3-5%, ב-30/11/26. שיווק A? סעיף 4"), ["3-5%", "ב-30/11/26", "A", "4"]);
  });

  it("scores recall and precision on them (one wrong digit loses the token)", () => {
    const score = criticalTokenScore("120 דקות 3-5% 30/11/26", "120 דקות 3-51 30/11/20");
    assert.equal(score.referenceCount, 3);
    assert.equal(score.recall, 1 / 3);
    assert.equal(score.precision, 1 / 3);
    assert.deepEqual(criticalTokenScore("אין מספרים", "גם לא"), { recall: 1, precision: 1, referenceCount: 0 });
  });
});

describe("variance and summaries", () => {
  it("is 0 for identical runs, high for unrelated runs, and 0 for a single run", () => {
    assert.equal(runVariance(["שלום עולם", "שלום עולם"]), 0);
    assert.equal(runVariance(["שלום"]), 0);
    assert.ok(runVariance(["אבגדה", "זחטיכ", "לםמןנ"]) > 0.8);
    assert.equal(disagreement("abc", "abd"), 1 / 3);
  });

  it("summarizes numbers", () => {
    const s = summarize([0.1, 0.3, 0.2]);
    assert.equal(s.n, 3);
    assert.ok(Math.abs(s.mean - 0.2) < 1e-9);
    assert.equal(s.median, 0.2);
    assert.equal(s.min, 0.1);
    assert.equal(s.max, 0.3);
    assert.ok(Number.isNaN(summarize([]).mean));
  });

  it("counts unsure markers", () => {
    assert.equal(uncertainMarkerCount("מילה [?] עוד [הרופא|הלקוח] ו-שלום? ולא ? כן"), 4);
    assert.equal(uncertainMarkerCount("טקסט נקי בלי סימנים"), 0);
  });

  it("scoreAgainstGold bundles the metrics", () => {
    const score = scoreAgainstGold("שלב א׳ - 120 דקות", 'שלב א\' – 120 דקות');
    assert.equal(score.cer, 0);
    assert.equal(score.wer, 0);
    assert.equal(score.criticalRecall, 1);
  });
});
