import assert from "node:assert/strict";
import { test } from "node:test";
import { score, summarize } from "../benchmark/metrics";
import { tasks } from "../benchmark/tasks";
import { createRun } from "../lib/create-run";

test("benchmark counts wrong answers and failures, with success-only median steps", () => {
  assert.ok(tasks.length >= 15 && tasks.length <= 20);
  assert.equal(new Set(tasks.map(task => task.id)).size, tasks.length);
  const run = createRun({ task: tasks[0].task });
  run.startedAt = "2026-01-01T00:00:00Z";
  run.finishedAt = "2026-01-01T00:00:02Z";
  run.status = "succeeded";
  run.result = "Example Domain";
  const win = score(tasks[0], run);
  const wrong = score(tasks[0], { ...run, result: "Wrong" });
  const failure = score(tasks[0], { ...run, status: "failed", failureCode: "loop" });
  assert.deepEqual(summarize([{ ...win, steps: 2 }, { ...win, steps: 3 }, wrong, failure]), {
    tasks: 4, passed: 2, successPercent: 50, medianSuccessfulSteps: 2.5,
    medianElapsedMs: 2000, medianTokens: 0, totalTokens: 0, failures: { loop: 1, wrong_result: 1 },
  });
  assert.equal(summarize([failure]).medianSuccessfulSteps, null);
});
