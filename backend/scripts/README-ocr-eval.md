# OCR eval (local, free tier)

Measures how well the scan pipeline reads handwriting, against ground truth.

**Data (private, never in git):** a folder with `<case>.jpg|png|webp` and `<case>.gold.txt` (the correct text). Cases without gold still give run-to-run variance. Keep the folder mode 700 / files 600.

**Key:** `GEMINI_TEST_API_KEY`, or `--key-file <path>` (a mode-600 file containing only the key; refused if group/others can read it) — a separate free AI Studio key. The production `GEMINI_API_KEY` is never read; without the test key the script exits with code 2 and runs nothing.

```bash
cd backend
GEMINI_TEST_API_KEY=... npx tsx scripts/ocr-eval.ts \
  --data /path/to/gold --presets baseline,baseline-no-proofread --runs 3 --rpm 8

# no key: score transcriptions you already have, named <case>.<presetId>.<n>.txt
npx tsx scripts/ocr-eval.ts --data /path/to/gold --candidates /path/to/cand --runs 4
```

**Metrics** (after normalizing niqqud, quote/geresh/dash variants, spacing, bullets): CER, WER, *critical-token recall* (numbers, %, dates, Latin words — one wrong digit ruins a note), run-to-run variance (mean pairwise disagreement on the same image; today's production baseline ≈ 65% on the hard page), average latency, errors.

**Output:** `ocr-eval-results/<timestamp>.md|.json` (gitignored; the JSON contains raw transcriptions, written mode 600). The markdown report never contains transcription text.

**Presets** live in `src/lib/ocr-eval/runner.ts` (`PRESETS`, `PROMPTS`). `baseline` equals production today; every OCR PR adds its presets and attaches the before/after table.

Free-tier limits (2026-11): flash-lite 10 RPM / 500 per day; Flash 3.6/3.8 5 RPM / 20 per day per project — keep `--runs` small for Flash.
