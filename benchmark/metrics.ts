import type { Run } from "../lib/types";

export type Case = {
  id: string;
  difficulty: "easy" | "medium" | "hard";
  url: string;
  task: string;
  // Fixture runs intercept all browser traffic. Only these may approve interactions.
  pages?: Record<string, string>;
  check: (run: Run) => boolean;
};

export function score(test: Case, run: Run) {
  const passed = run.status === "succeeded" && test.check(run);
  return {
    id: test.id, difficulty: test.difficulty, site: test.pages ? "fixture" : "live",
    passed, failure: passed ? null : run.failureCode ?? (run.status === "succeeded" ? "wrong_result" : run.status),
    steps: run.steps.length, tokens: run.tokensIn + run.tokensOut,
    elapsedMs: Date.parse(run.finishedAt!) - Date.parse(run.startedAt!),
    observationRetries: run.steps.reduce((sum, step) => sum + (step.observationRetries ?? 0), 0),
    stepErrors: run.steps.filter(step => step.result?.success === false).length,
  };
}

function median(values: number[]) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

export function summarize(rows: ReturnType<typeof score>[]) {
  const passed = rows.filter(row => row.passed);
  const failures: Record<string, number> = {};
  for (const { failure } of rows) if (failure) failures[failure] = (failures[failure] ?? 0) + 1;
  return {
    tasks: rows.length, passed: passed.length, successPercent: rows.length ? 100 * passed.length / rows.length : null,
    medianSuccessfulSteps: median(passed.map(row => row.steps)),
    medianElapsedMs: median(rows.map(row => row.elapsedMs)), medianTokens: median(rows.map(row => row.tokens)),
    totalTokens: rows.reduce((sum, row) => sum + row.tokens, 0), failures,
  };
}
