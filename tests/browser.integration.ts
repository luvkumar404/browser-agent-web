import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { navigate, observe, observedTarget, snapshot, waitForCondition } from "../lib/browser";
import { initialize, saveRun, getRun, dataDir } from "../lib/store";
import { enqueue, decideApproval, cancelRun } from "../lib/runner";
import { DEMO_TASK, terminal, type Run } from "../lib/types";

process.env.BROWSER_DATA_DIR = path.resolve("artifacts", `integration-${Date.now()}`);
async function makeRun(maxSteps = 25, mode: Run["mode"] = "demo", task = DEMO_TASK) {
  await initialize();
  const r: Run = { id: randomUUID(), task, mode, status: "queued", config: { maxSteps, allowedDomains: [], tokenBudget: 30000, timeoutMs: 30000 }, steps: [], approvals: [], events: [], tokensIn: 0, tokensOut: 0, createdAt: new Date().toISOString() };
  await saveRun(r, "run.queued"); void enqueue(r); return r;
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

test("temporary GET failures retry once, blank pages settle, access refusals do not retry", async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const signal = new AbortController().signal;
  let requests = 0;
  // Intercept all traffic in Chromium. The numeric host only exercises local URL validation.
  const url = "https://8.8.8.8/items";
  await page.route("**/*", async route => {
    requests++;
    if (requests === 2) return route.fulfill({ contentType: "text/html", body: '<body><script>setTimeout(() => document.body.innerText = "Available", 250)</script>' });
    return route.fulfill({ status: requests === 1 ? 503 : 403, body: "Unavailable" });
  });
  await navigate(page, url, [], signal);
  const observation = await observe(page, () => 200, signal);
  assert.equal(observation.text, "Available");
  assert.equal(observation.issue, undefined);
  assert.equal(requests, 2);
  await assert.rejects(navigate(page, url, [], signal), /refused access/);
  assert.equal(requests, 3);
  await assert.rejects(navigate(page, url, ["example.com"], signal), /allowlist/);
  assert.equal(requests, 3);
});

test("an unsupported iPhone answer gets feedback and cannot turn into a successful run", async t => {
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)).messages[1].content);
    const action = { tool: "finish", args: { success: true, result: "The iPhone 17 Pro has not been released yet." }, summary: "Finish" };
    return Response.json({ usage: { prompt_tokens: 100, completion_tokens: 50 }, choices: [{ message: { tool_calls: [
      { function: { name: "browser_action", arguments: JSON.stringify(action) } },
    ] } }] });
  });
  const run = await makeRun(5, "live", "Find the cheapest price of iPhone 17 Pro");
  await until(run, r => r.events.at(-1)?.type === "run.finished");
  assert.equal(requests.length, 2);
  assert.match(requests[1], /Unable to verify/);
  assert.equal(run.status, "failed");
  assert.equal(run.failureCode, "unverified");
  assert.equal(run.result, undefined);
  assert.ok(run.steps.every(s => s.result?.success === false));
});

test("repeated domain failures reach the model and stop before a third identical action", async t => {
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)).messages[1].content);
    const action = { tool: "navigate", args: { url: "http://localhost/" }, summary: "Read page" };
    return Response.json({ usage: { prompt_tokens: 100, completion_tokens: 50 }, choices: [{ message: { tool_calls: [
      { function: { name: "browser_action", arguments: JSON.stringify(action) } },
    ] } }] });
  });
  const run = await makeRun(5, "live", "Check a page");
  await until(run, r => r.events.at(-1)?.type === "run.finished");
  assert.equal(JSON.parse(requests[1]).history[0].result.code, "domain");
  assert.equal(run.steps.length, 2);
  assert.equal(run.failureCode, "loop");
});

test("a live run compares observed prices across two intercepted Chromium pages", async t => {
  const sources = ["₹1,34,900", "₹125,000"].map((price, index) => ({
    url: index ? "https://8.8.4.4/item" : "https://8.8.8.8/item",
    product: "iPhone 17 Pro", quote: `iPhone 17 Pro ${price}`, price,
  }));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext();
  t.mock.method(chromium, "launch", async () => browser);
  t.mock.method(browser, "newContext", async () => context);
  // Page routes intercept the fixtures before the normal context network handler.
  context.on("page", page => void page.route("**/*", route => {
    const offer = sources.find(s => s.url === route.request().url());
    return offer ? route.fulfill({ contentType: "text/html; charset=utf-8", body: `<p>${offer.quote}</p>` }) : route.abort();
  }));
  const actions = [
    ...sources.map(({ url }) => ({ tool: "navigate", args: { url } })),
    { tool: "finish", args: { success: true, result: "Unsupported model summary", sources: JSON.stringify(sources) } },
  ];
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const action = actions[requests.length];
    requests.push(JSON.parse(String(init.body)).messages[1].content);
    return Response.json({ usage: { prompt_tokens: 100, completion_tokens: 50 }, choices: [{ message: { tool_calls: [
      { function: { name: "browser_action", arguments: JSON.stringify({ ...action, summary: "Compare offers" }) } },
    ] } }] });
  });
  const run = await makeRun(3, "live", "Find the cheapest price of iPhone 17 Pro");
  await until(run, r => r.events.at(-1)?.type === "run.finished");
  assert.equal(run.status, "succeeded", run.failureReason);
  assert.equal(run.sources?.length, 2);
  assert.match((run.result as { summary: string }).summary, /₹125,000/);
  assert.equal(JSON.parse(requests[2]).observation.previousSources.length, 2);
});

test("late shopping grids settle without reloading, and cancellation interrupts polling", async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  let requests = 0;
  await page.route("**/*", route => {
    requests++;
    return route.fulfill({ contentType: "text/html", body: `
      <nav>Store</nav><main aria-busy="true">Loading products...</main>
      <script>setTimeout(() => document.querySelector("main").outerHTML="<article>Canvas bag $24</article>", 950)</script>` });
  });
  await page.goto("https://example.com/");
  const result = await observe(page, () => 200, new AbortController().signal, true);
  assert.match(result.text, /Canvas bag/);
  assert.ok(result.retries > 0);
  assert.equal(result.issue, undefined);
  assert.equal(requests, 1);

  await page.setContent('<main>Store navigation</main><script>setTimeout(()=>document.body.innerText="Blue Top Rs. 500", 400)</script>');
  const prices = await observe(page, () => 200, new AbortController().signal, true);
  assert.match(prices.text, /Blue Top/);
  await page.setContent('<main aria-busy="true">Loading products...</main>');
  const blocked = await observe(page, () => 403, new AbortController().signal, true);
  assert.equal(blocked.issue, "blocked");
  assert.equal(blocked.retries, 0);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 100);
  await assert.rejects(observe(page, () => 200, controller.signal), { name: "AbortError" });
  assert.equal(requests, 1);
});

test("a same-URL control change during approval forces a new decision without clicking", async t => {
  const { runNow } = await import("../lib/runner");
  const { createRun } = await import("../lib/create-run");
  const r = createRun({ task: "Check a shopping catalog", startUrl: "https://8.8.8.8/", config: { maxSteps: 2 } });
  await initialize();
  await saveRun(r, "run.queued");
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const input = JSON.parse(String(init.body)).messages[1].content;
    requests.push(input);
    const button = JSON.parse(input).observation.elements[0];
    const action = requests.length === 1 ? { tool: "click", args: { elementId: button.id } }
      : { tool: "finish", args: { result: button.name, success: true } };
    return Response.json({ usage: { prompt_tokens: 100, completion_tokens: 50 }, choices: [{ message: { tool_calls: [
      { function: { name: "browser_action", arguments: JSON.stringify({ ...action, summary: "Inspect control" }) } },
    ] } }] });
  });
  let page: import("playwright").Page;
  await runNow(r, {
    async onPage(p) {
      page = p;
      await page.route("**/*", route => route.fulfill({ contentType: "text/html",
        body: '<button onclick="this.textContent=\'Clicked\'">Show details</button>' }));
    },
    onPrompt(approval) {
      void page.locator("button").evaluate(el => { el.textContent = "Buy now"; })
        .then(() => decideApproval(r, approval.id, "approved"));
    },
  });
  assert.equal(r.approvals.length, 1);
  assert.equal(r.steps[0].result?.code, "navigation");
  assert.match(requests[1], /fresh approval/);
  assert.equal(r.result, "Buy now");
});

test("Chromium blocks redirects and nested resources targeting a local listener", async t => {
  const { createServer } = await import("node:http");
  const { openBrowser } = await import("../lib/browser");
  const { createRun } = await import("../lib/create-run");
  let hits = 0;
  const listener = createServer((_req, res) => { hits++; res.end("private"); });
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  t.after(() => { listener.close(); });
  const address = listener.address();
  assert.ok(address && typeof address === "object");
  const privateUrl = "http://127.0.0.1:" + address.port;
  const { browser, page } = await openBrowser(createRun({ task: "Test that a redirect is blocked" }));
  t.after(() => browser.close());
  await page.route("http://8.8.8.8/page", route => route.fulfill({ contentType: "text/html", body: `<img src="${privateUrl}/image">` }));
  await page.goto("http://8.8.8.8/page");
  // Supply the first response directly so the redirect is handled by Chromium.
  await page.route("http://8.8.8.8/redirect", route => route.fulfill({ status: 302, headers: { location: privateUrl } }));
  await assert.rejects(page.goto("http://8.8.8.8/redirect", { timeout: 5000 }));
  assert.equal(hits, 0);
});
