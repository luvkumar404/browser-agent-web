import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { observedTarget, snapshot, waitForCondition } from "../lib/browser";
import { initialize, saveRun, getRun, dataDir } from "../lib/store";
import { enqueue, decideApproval, cancelRun } from "../lib/runner";
import { DEMO_TASK, terminal, type Run } from "../lib/types";

process.env.BROWSER_DATA_DIR = path.resolve("artifacts", `integration-${Date.now()}`);
async function makeRun(maxSteps = 25, mode: Run["mode"] = "demo") {
  await initialize();
  const r: Run = { id: randomUUID(), task: DEMO_TASK, mode, status: "queued", config: { maxSteps, allowedDomains: [], tokenBudget: 30000, timeoutMs: 30000 }, steps: [], approvals: [], events: [], tokensIn: 0, tokensOut: 0, createdAt: new Date().toISOString() };
  await saveRun(r, "run.queued"); enqueue(r.id); return r;
}
async function until(r: Run, predicate: (r: Run) => boolean) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) { const next = (await getRun(r.id))!; if (predicate(next)) return next; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw new Error(`Run did not reach expected state: ${r.status} ${r.failureReason || ""}`);
}
test("snapshot waits for a replacement body after search submission", async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<form><input name="q"></form>
    <script>
      document.querySelector("form").onsubmit = event => {
        event.preventDefault();
        document.body.remove();
        setTimeout(() => {
          document.title = "Results";
          document.body = document.createElement("body");
          document.body.innerHTML = '<a href="/article">New article</a>';
        }, 150);
      };
    </script>`);
  await page.locator("input").press("Enter");
  const result = await snapshot(page);
  assert.equal(result.title, "Results");
  assert.equal(result.text, "New article");
  assert.equal(result.elements[0].href, "/article");
});

test("snapshot handles a non-HTML document without a body", async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>');
  assert.equal(await page.evaluate(() => document.body === null), true);
  const result = await snapshot(page);
  assert.equal(result.text, "");
  assert.deepEqual(result.elements, []);
});

test("a timeout before the first action is saved and logged without the task", async t => {
  t.mock.method(globalThis, "fetch", async () => { throw new DOMException("timeout", "TimeoutError"); });
  const log = t.mock.method(console, "error", () => {});
  const r = await makeRun(5, "live");
  await until(r, r => r.events.at(-1)?.type === "run.finished");
  assert.equal(r.status, "timed_out");
  assert.match(r.failureReason!, /Gemini .*90 seconds/);
  assert.equal(r.steps.length, 0);
  assert.deepEqual(log.mock.calls[0].arguments, ["run.failed", { id: r.id, status: "timed_out", steps: 0, reason: r.failureReason }]);
});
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

test("accessible controls are actionable, viewport-first, and omit editable values", async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`
    <a href="/old">Earlier</a>
    <div style="height:1500px"></div>
    <h1>Products</h1>
    <label for="query">Search products</label><input id="query" value="private-field">
    <input type="password" value="private-password"><textarea>private-note</textarea>
    <span id="action">Find now</span><button aria-labelledby="action" onclick="this.textContent='Clicked'">Go</button>
    <button hidden>Invisible</button><div role="switch" aria-checked="true" aria-label="Available">Stock</div>`);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const obs = await snapshot(page);
  assert.deepEqual(obs.headings, ["Products"]);
  assert.equal(obs.elements[0].name, "Search products");
  assert.equal(obs.elements.at(-1)?.href, "/old");
  assert.equal(obs.elements.find(el => el.role === "switch")?.checked, true);
  assert.doesNotMatch(JSON.stringify(obs), /private-|Invisible/);
  const ids = new Set(obs.elements.map(el => el.id));
  const button = obs.elements.find(el => el.name === "Find now")!;
  await waitForCondition(page, { condition: "element", elementId: button.id }, ids);
  await observedTarget(page, ids, button.id).click();
  assert.equal(await page.locator("button").first().innerText(), "Clicked");
  assert.throws(() => observedTarget(page, ids, 99999), /absent/);
});

test("wait_for observes delayed elements, visible text and navigation without initiating actions", async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const ids = new Set<number>();
  await page.setContent(`<p hidden>Ready</p><script>
    setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<button>Ready</button>'), 75);
  </script>`);
  await waitForCondition(page, { condition: "element", role: "button", name: "Ready" }, ids);
  await waitForCondition(page, { text: "Ready" }, ids);
  await page.evaluate(() => { setTimeout(() => { location.hash = "next"; }, 100); });
  await waitForCondition(page, { condition: "navigation", timeoutMs: 2000 }, ids);
  assert.equal(page.url(), "about:blank#next");
  await waitForCondition(page, { condition: "navigation", url: page.url() }, ids);
  await assert.rejects(waitForCondition(page, { condition: "navigation", timeoutMs: 100 }, ids), /Timeout/);
});

test("a clarification reaches the next turn and cannot approve a later action", async t => {
  const requests: Record<string, unknown>[] = [];
  const actions = [
    { tool: "ask_user", args: { kind: "clarification", question: "Which city?" } },
    { tool: "ask_user", args: { kind: "approval", question: "Continue?" } },
    { tool: "finish", args: { result: "Delhi", success: true } },
  ];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const action = actions[requests.length];
    requests.push(JSON.parse(JSON.parse(String(init.body)).messages[1].content));
    return Response.json({ usage: { prompt_tokens: 100, completion_tokens: 50 }, choices: [{ message: { tool_calls: [
      { function: { name: "browser_action", arguments: JSON.stringify({ ...action, summary: "Choose location" }) } },
    ] } }] });
  });
  const run = await makeRun(3, "live");
  try {
    await until(run, r => r.approvals.length === 1);
    const first = run.approvals[0];
    assert.equal(first.kind, "clarification");
    await assert.rejects(decideApproval(run, first.id, "approved", "  "), /reply/);
    assert.equal(first.decision, "pending");
    await decideApproval(run, first.id, "approved", " Delhi ");
    await until(run, r => r.approvals.length === 2);
    assert.deepEqual(run.steps[0].result?.output, { answer: "Delhi" });
    assert.match(JSON.stringify(requests[1].history), /Delhi/);
    const second = run.approvals[1];
    await assert.rejects(decideApproval(run, second.id, "approved", "yes"), /clarification/);
    assert.equal(second.decision, "pending");
    await decideApproval(run, second.id, "approved");
    await until(run, r => terminal(r.status));
    assert.equal(run.status, "succeeded", run.failureReason);
  } finally { if (!terminal(run.status)) await cancelRun(run); }
});

test("standalone CLI runs the offline demo with approval and emits JSON on stdout", { timeout: 30000 }, async () => {
  const child = spawn(process.execPath, ["--import", "tsx", "cli.ts", "--demo"], { timeout: 20000 });
  let stdout = "", stderr = "";
  child.stdout.on("data", chunk => { stdout += chunk; });
  child.stderr.on("data", chunk => { stderr += chunk; });
  child.stdin.end("yes\n");
  const [code] = await once(child, "close");
  assert.equal(code, 0, stderr);
  assert.match(stderr, /Approve\?/);
  const result = JSON.parse(stdout);
  assert.equal(result.status, "succeeded");
  assert.equal(result.steps, 5);
  assert.equal(result.result.books[0].title, "The Creative Act");
});
