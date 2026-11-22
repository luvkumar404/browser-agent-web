import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { initialize, saveRun, getRun, dataDir } from "../lib/store";
import { enqueue, decideApproval, cancelRun } from "../lib/runner";
import { DEMO_TASK, terminal, type Run } from "../lib/types";

process.env.BROWSER_DATA_DIR = path.resolve("artifacts", `integration-${Date.now()}`);
async function makeRun(maxSteps = 25) {
  await initialize();
  const r: Run = { id: randomUUID(), task: DEMO_TASK, mode: "demo", status: "queued", config: { maxSteps, allowedDomains: [], tokenBudget: 30000, timeoutMs: 30000 }, steps: [], approvals: [], events: [], tokensIn: 0, tokensOut: 0, createdAt: new Date().toISOString() };
  await saveRun(r, "run.queued"); enqueue(r.id); return r;
}
async function until(r: Run, predicate: (r: Run) => boolean) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) { const next = (await getRun(r.id))!; if (predicate(next)) return next; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw new Error(`Run did not reach expected state: ${r.status} ${r.failureReason || ""}`);
}
test("guided demo uses a real browser, pauses, extracts a result and saves screenshots", { timeout: 40000 }, async () => {
  const r = await makeRun();
  try {
    await until(r, r => r.status === "awaiting_approval" || terminal(r.status));
    assert.equal(r.status, "awaiting_approval", r.failureReason);
    assert.equal(r.steps.length, 4);
    assert.equal(r.steps[3].result, undefined, "Sensitive action must not execute before approval");
    await decideApproval(r, r.approvals[0].id, "approved");
    await until(r, r => terminal(r.status) && r.events.at(-1)?.type === "run.finished");
    assert.equal(r.status, "succeeded", r.failureReason);
    const result = r.result as { books: { title: string; price: string; rating: number }[] };
    assert.deepEqual(result.books.map(b => b.rating), [4.9, 4.9, 4.8]);
    assert.equal(result.books[0].title, "The Creative Act");
    const jpg = await readFile(path.join(dataDir(), "screenshots", r.id, "1.jpg"));
    assert.equal(jpg[0], 0xff); assert.equal(jpg[1], 0xd8);
    const stored = JSON.parse(await readFile(path.join(dataDir(), "runs", `${r.id}.json`), "utf8"));
    assert.equal(stored.status, "succeeded");
  } finally { if (!terminal(r.status)) await cancelRun(r); }
});
test("rejecting an approval fails without executing the action", { timeout: 40000 }, async () => {
  const r = await makeRun();
  try {
    await until(r, r => r.status === "awaiting_approval" || terminal(r.status));
    assert.equal(r.status, "awaiting_approval", r.failureReason);
    await decideApproval(r, r.approvals[0].id, "rejected"); await until(r, r => terminal(r.status));
    assert.equal(r.status, "failed"); assert.match(r.failureReason!, /rejected/);
    assert.equal(r.steps[3].result?.success, false);
    await assert.rejects(decideApproval(r, r.approvals[0].id, "approved"), /no longer pending/);
  } finally { if (!terminal(r.status)) await cancelRun(r); }
});
test("cancellation tears down an approval-paused browser", { timeout: 40000 }, async () => {
  const r = await makeRun();
  await until(r, r => r.status === "awaiting_approval" || terminal(r.status));
  assert.equal(r.status, "awaiting_approval", r.failureReason);
  const start = Date.now(); await cancelRun(r);
  assert.equal(r.status, "cancelled"); assert.equal(r.approvals[0].decision, "expired"); assert.ok(Date.now() - start < 5000);
});
test("step limit stops a run deterministically", { timeout: 40000 }, async () => {
  const r = await makeRun(1); await until(r, r => terminal(r.status));
  assert.equal(r.status, "failed"); assert.equal(r.steps.length, 1); assert.match(r.failureReason!, /Step limit/);
});
test("an expired approval stops the run without executing the action", { timeout: 40000 }, async () => {
  const r = await makeRun();
  try {
    await until(r, r => r.status === "awaiting_approval" || terminal(r.status));
    assert.equal(r.status, "awaiting_approval", r.failureReason);
    r.approvals[0].expiresAt = new Date(Date.now() - 1).toISOString();
    await until(r, r => terminal(r.status));
    assert.equal(r.status, "failed"); assert.equal(r.approvals[0].decision, "expired");
    assert.match(r.failureReason!, /expired/); assert.equal(r.steps[3].result?.success, false);
  } finally { if (!terminal(r.status)) await cancelRun(r); }
});
