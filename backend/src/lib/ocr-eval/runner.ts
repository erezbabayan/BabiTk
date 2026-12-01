/**
 * OCR evaluation runner (local tool, not used by production code).
 *
 * Dataset layout (private, outside git): <dir>/<case>.jpg|png|webp and optional
 * <dir>/<case>.gold.txt (the correct transcription). Cases without gold still
 * report run-to-run variance.
 */

import { readdirSync, readFileSync } from "node:fs";
import { basename, extname, join } from "node:path";

import { NOTEBOOK_VISION_PROMPTS } from "../../../../supabase/functions/_shared/notebook-ocr.ts";
import {
  runVariance,
  scoreAgainstGold,
  summarize,
  type RunScore,
  type Summary,
} from "./metrics.ts";

export type EvalConfig = {
  id: string;
  model: string;
  /** Key in PROMPTS. */
  prompt: string;
  temperature: number;
  thinkingLevel?: "minimal" | "low" | "medium" | "high";
  /** Gemini generationConfig.mediaResolution (not set = API default). */
  mediaResolution?: "low" | "medium" | "high";
  /** Downscale so the longest side is at most this many pixels (experiments). */
  maxSide?: number;
  /** none = raw model output; prod = old text-only LLM proofread; safe = typography only (new default). */
  proofread?: "none" | "prod" | "safe";
  /** detect = ask a vision call which way the page is turned and rotate before OCR (step 3). */
  orientation?: "off" | "detect";
};

/** Prompt registry. Later PRs add new versions here so every PR compares against the same baseline. */
export const PROMPTS: Record<string, string> = {
  /** The pre-v2 production prompt. */
  prod: NOTEBOOK_VISION_PROMPTS.v1,
  v1: NOTEBOOK_VISION_PROMPTS.v1,
  /** Hebrew-handwriting prompt (digits/dates literal, [?] instead of guessing, margin notes). */
  v2: NOTEBOOK_VISION_PROMPTS.v2,
};

/** The pipeline as it runs in production today. */
export const BASELINE_CONFIG: EvalConfig = {
  id: "baseline",
  model: "gemini-3.5-flash-lite",
  prompt: "prod",
  temperature: 0,
  thinkingLevel: "minimal",
  proofread: "prod",
};

const V2_CONFIG: EvalConfig = { ...BASELINE_CONFIG, id: "v2", prompt: "v2" };

export const PRESETS: Record<string, EvalConfig> = {
  baseline: BASELINE_CONFIG,
  "baseline-no-proofread": { ...BASELINE_CONFIG, id: "baseline-no-proofread", proofread: "none" },
  "flash-3.6": { ...BASELINE_CONFIG, id: "flash-3.6", model: "gemini-3.6-flash", thinkingLevel: "low" },
  // Step 2: Hebrew-handwriting prompt. Compare against `baseline` and against each other.
  v2: V2_CONFIG,
  // Step 6: what production would run after steps 2 + 6.
  "v2-safe": { ...V2_CONFIG, id: "v2-safe", proofread: "safe" },
  "v2-no-proofread": { ...V2_CONFIG, id: "v2-no-proofread", proofread: "none" },
  "v2-temp1": { ...V2_CONFIG, id: "v2-temp1", temperature: 1, proofread: "none" },
  "v2-think-low": { ...V2_CONFIG, id: "v2-think-low", thinkingLevel: "low", proofread: "none" },
  "v2-flash-3.6": { ...V2_CONFIG, id: "v2-flash-3.6", model: "gemini-3.6-flash", thinkingLevel: "low", proofread: "none" },
  // Step 3: fix sideways / upside-down pages before OCR.
  "v2-orient": { ...V2_CONFIG, id: "v2-orient", proofread: "safe", orientation: "detect" },
  "baseline-orient": { ...BASELINE_CONFIG, id: "baseline-orient", orientation: "detect" },
  "v2-high-res": { ...V2_CONFIG, id: "v2-high-res", mediaResolution: "high", proofread: "none" },
};

export type EvalCase = { name: string; imagePath: string; mimeType: string; gold?: string };

const IMAGE_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

export function loadCases(dir: string): EvalCase[] {
  const files = readdirSync(dir).sort();
  const cases: EvalCase[] = [];
  for (const file of files) {
    const mimeType = IMAGE_MIME[extname(file).toLowerCase()];
    if (!mimeType) continue;
    const name = basename(file, extname(file));
    const goldFile = `${name}.gold.txt`;
    cases.push({
      name,
      imagePath: join(dir, file),
      mimeType,
      gold: files.includes(goldFile) ? readFileSync(join(dir, goldFile), "utf8").trim() : undefined,
    });
  }
  return cases;
}

export type TranscribeInput = {
  caseName: string;
  imagePath: string;
  mimeType: string;
  config: EvalConfig;
  runIndex: number;
};
export type Transcribe = (input: TranscribeInput) => Promise<{ text: string; ms: number }>;

export type RunResult = {
  runIndex: number;
  text?: string;
  ms?: number;
  error?: string;
  score?: RunScore;
};

export type CaseResult = {
  caseName: string;
  hasGold: boolean;
  runs: RunResult[];
  /** Mean pairwise disagreement between the successful runs (0 = identical). */
  variance: number;
  cer?: Summary;
  wer?: Summary;
  criticalRecall?: Summary;
};

export type ConfigResult = {
  config: EvalConfig;
  cases: CaseResult[];
  errors: number;
  runsTotal: number;
  meanMs: number;
  /** Mean over cases of the per-case mean. */
  meanCer?: number;
  meanWer?: number;
  meanCriticalRecall?: number;
  meanVariance: number;
};

export type EvalReport = { generatedAt: string; configs: ConfigResult[] };

function mean(values: number[]): number | undefined {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : undefined;
}

export async function evaluate(params: {
  cases: EvalCase[];
  configs: EvalConfig[];
  runs: number;
  transcribe: Transcribe;
  now?: () => Date;
}): Promise<EvalReport> {
  const results: ConfigResult[] = [];
  for (const config of params.configs) {
    const caseResults: CaseResult[] = [];
    for (const evalCase of params.cases) {
      const runs: RunResult[] = [];
      for (let runIndex = 0; runIndex < params.runs; runIndex += 1) {
        try {
          const { text, ms } = await params.transcribe({
            caseName: evalCase.name,
            imagePath: evalCase.imagePath,
            mimeType: evalCase.mimeType,
            config,
            runIndex,
          });
          runs.push({
            runIndex,
            text,
            ms,
            score: evalCase.gold !== undefined ? scoreAgainstGold(evalCase.gold, text) : undefined,
          });
        } catch (error) {
          runs.push({ runIndex, error: error instanceof Error ? error.message.slice(0, 200) : "error" });
        }
      }
      const ok = runs.filter((run) => run.text !== undefined);
      const scores = ok.map((run) => run.score).filter((score): score is RunScore => Boolean(score));
      caseResults.push({
        caseName: evalCase.name,
        hasGold: evalCase.gold !== undefined,
        runs,
        variance: runVariance(ok.map((run) => run.text!)),
        cer: scores.length ? summarize(scores.map((score) => score.cer)) : undefined,
        wer: scores.length ? summarize(scores.map((score) => score.wer)) : undefined,
        criticalRecall: scores.length ? summarize(scores.map((score) => score.criticalRecall)) : undefined,
      });
    }
    const allRuns = caseResults.flatMap((result) => result.runs);
    const withMs = allRuns.filter((run) => typeof run.ms === "number").map((run) => run.ms!);
    results.push({
      config,
      cases: caseResults,
      errors: allRuns.filter((run) => run.error !== undefined).length,
      runsTotal: allRuns.length,
      meanMs: mean(withMs) ?? 0,
      meanCer: mean(caseResults.flatMap((result) => (result.cer ? [result.cer.mean] : []))),
      meanWer: mean(caseResults.flatMap((result) => (result.wer ? [result.wer.mean] : []))),
      meanCriticalRecall: mean(
        caseResults.flatMap((result) => (result.criticalRecall ? [result.criticalRecall.mean] : [])),
      ),
      meanVariance: mean(caseResults.map((result) => result.variance)) ?? 0,
    });
  }
  return { generatedAt: (params.now?.() ?? new Date()).toISOString(), configs: results };
}

const pct = (value: number | undefined) => (value === undefined || Number.isNaN(value) ? "n/a" : `${(value * 100).toFixed(1)}%`);

/** Markdown summary. Transcription text is never included (it is private handwriting). */
export function renderReport(report: EvalReport): string {
  const lines = [
    `# OCR eval — ${report.generatedAt}`,
    "",
    "| config | model | CER | WER | critical tokens recall | run variance | avg s | errors/runs |",
    "|---|---|---|---|---|---|---|---|",
  ];
  for (const result of report.configs) {
    lines.push(
      `| ${result.config.id} | ${result.config.model} | ${pct(result.meanCer)} | ${pct(result.meanWer)} | ${pct(
        result.meanCriticalRecall,
      )} | ${pct(result.meanVariance)} | ${(result.meanMs / 1000).toFixed(1)} | ${result.errors}/${result.runsTotal} |`,
    );
  }
  lines.push("", "CER/WER/critical need ground truth (`<case>.gold.txt`); variance does not.", "");
  for (const result of report.configs) {
    lines.push(`## ${result.config.id}`, "", "| case | gold | CER mean (min–max) | critical recall | variance |", "|---|---|---|---|---|");
    for (const item of result.cases) {
      lines.push(
        `| ${item.caseName} | ${item.hasGold ? "yes" : "no"} | ${
          item.cer ? `${pct(item.cer.mean)} (${pct(item.cer.min)}–${pct(item.cer.max)})` : "n/a"
        } | ${pct(item.criticalRecall?.mean)} | ${pct(item.variance)} |`,
      );
    }
    lines.push("");
  }
  return lines.join("\n");
}
