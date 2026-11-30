/**
 * Local OCR evaluation against ground truth (CER / WER / critical tokens) plus
 * run-to-run variance. Free tier only; uses GEMINI_TEST_API_KEY, never the
 * production key. Output is written to a private directory, never to git.
 *
 *   GEMINI_TEST_API_KEY=... npx tsx scripts/ocr-eval.ts \
 *     --data /workspace/notes/ocr-testset-private/gold \
 *     --presets baseline,baseline-no-proofread --runs 3 [--rpm 8] [--out DIR]
 *
 *   # or: --key-file /path/to/mode-600-file (instead of the env var)
 *
 *   # No key: score transcriptions you already have (<case>.<configId>.<n>.txt)
 *   npx tsx scripts/ocr-eval.ts --data DIR --candidates DIR2 --presets baseline
 */

import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { createGeminiTranscriber, TEST_KEY_ENV } from "../src/lib/ocr-eval/gemini-test-client.ts";
import {
  evaluate,
  loadCases,
  PRESETS,
  renderReport,
  type Transcribe,
} from "../src/lib/ocr-eval/runner.ts";

function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      args[key] = next;
      i += 1;
    } else {
      args[key] = "true";
    }
  }
  return args;
}

function fileTranscriber(dir: string): Transcribe {
  const files = readdirSync(dir);
  return async ({ caseName, config, runIndex }) => {
    const name = `${caseName}.${config.id}.${runIndex + 1}.txt`;
    if (!files.includes(name)) throw new Error(`missing_candidate:${name}`);
    return { text: readFileSync(join(dir, name), "utf8"), ms: 0 };
  };
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const data = args.data;
  if (!data) {
    console.error("usage: --data <dir> [--presets a,b] [--runs N] [--rpm N] [--candidates <dir>] [--out <dir>]");
    return 2;
  }
  const presetIds = (args.presets ?? "baseline").split(",").map((id) => id.trim()).filter(Boolean);
  const configs = presetIds.map((id) => {
    const preset = PRESETS[id];
    if (!preset) throw new Error(`unknown preset: ${id} (known: ${Object.keys(PRESETS).join(", ")})`);
    return preset;
  });
  const cases = loadCases(data);
  if (cases.length === 0) {
    console.error(`no images found in ${data}`);
    return 2;
  }
  const runs = Math.max(1, Number(args.runs ?? 3));

  let transcribe: Transcribe;
  if (args.candidates) {
    transcribe = fileTranscriber(args.candidates);
  } else {
    // Env var first; otherwise --key-file <path> (a mode-600 file holding only the test key).
    let apiKey = process.env[TEST_KEY_ENV]?.trim() ?? "";
    const keyFile = args["key-file"] ?? process.env.GEMINI_TEST_API_KEY_FILE;
    if (!apiKey && keyFile && existsSync(keyFile)) {
      if ((statSync(keyFile).mode & 0o077) !== 0) {
        console.error(`refusing to read ${keyFile}: it must not be readable by group/others (chmod 600)`);
        return 2;
      }
      apiKey = readFileSync(keyFile, "utf8").trim();
    }
    if (!apiKey) {
      console.error(
        `${TEST_KEY_ENV} is not set (and no readable --key-file) — nothing was run. (The production GEMINI_API_KEY is never used.)\n` +
          "Set a free test key from AI Studio, or pass --candidates <dir> to score existing transcriptions.",
      );
      return 2;
    }
    transcribe = createGeminiTranscriber({ apiKey, rpm: Number(args.rpm ?? 8) });
  }

  const withGold = cases.filter((item) => item.gold !== undefined).length;
  console.error(`cases: ${cases.length} (${withGold} with ground truth), configs: ${presetIds.join(", ")}, runs: ${runs}`);
  const report = await evaluate({ cases, configs, runs, transcribe });

  const outDir = args.out ?? process.env.OCR_EVAL_OUT ?? join(process.cwd(), "ocr-eval-results");
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const stamp = report.generatedAt.replace(/[:.]/g, "-");
  const jsonPath = join(outDir, `${stamp}.json`);
  const mdPath = join(outDir, `${stamp}.md`);
  writeFileSync(jsonPath, JSON.stringify(report, null, 2), { mode: 0o600 });
  writeFileSync(mdPath, renderReport(report), { mode: 0o600 });
  chmodSync(jsonPath, 0o600);
  console.log(renderReport(report));
  console.error(`saved: ${mdPath}\n       ${jsonPath} (raw transcriptions inside — private)`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error instanceof Error ? error.message : "failed");
    process.exit(1);
  },
);
