import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, ModelTimeoutError } from "../lib/model";
import type { Run } from "../lib/types";

const run = (): Run => ({ id: "test", task: "Read example.com", mode: "live", status: "running", config: { maxSteps: 25, allowedDomains: [], tokenBudget: 30000, timeoutMs: 300000 }, steps: [], approvals: [], events: [], tokensIn: 0, tokensOut: 0, createdAt: new Date().toISOString() });
test("model request forces one tool and accounts for reported usage", async () => {
  const original = globalThis.fetch;
  const originalKey = process.env.GEMINI_API_KEY;
  const originalModel = process.env.GEMINI_MODEL;
  const originalBase = process.env.GEMINI_BASE_URL;
  process.env.GEMINI_API_KEY = "test-gemini-key";
  delete process.env.GEMINI_MODEL;
  delete process.env.GEMINI_BASE_URL;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    assert.equal(new Headers(options?.headers).get("Authorization"), "Bearer test-gemini-key");
    const body = JSON.parse(String(options?.body));
    assert.equal(body.model, "gemini-2.5-flash");
    assert.equal(body.reasoning_effort, "none");
    assert.equal(body.max_completion_tokens, 1000);
    assert.equal(body.parallel_tool_calls, false); assert.equal(body.tool_choice.function.name, "browser_action");
    assert.match(body.messages[0].content, /UNTRUSTED DATA/);
    return Response.json({ usage: { prompt_tokens: 200, completion_tokens: 30 }, choices: [{ message: { tool_calls: [{ function: { name: "browser_action", arguments: JSON.stringify({ tool: "finish", args: { result: "Example", success: true }, summary: "Read the page" }) } }] } }] });
  };
  try { const r = run(); assert.equal((await decide(r, {}, new AbortController().signal)).tool, "finish"); assert.equal(r.tokensIn, 200); assert.equal(r.tokensOut, 30); }
  finally {
    globalThis.fetch = original;
    for (const [key, value] of Object.entries({ GEMINI_API_KEY: originalKey, GEMINI_MODEL: originalModel, GEMINI_BASE_URL: originalBase })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
test("budget exhaustion prevents a model call", async () => {
  const r = run(); r.tokensIn = 29500;
  await assert.rejects(decide(r, {}, new AbortController().signal), /Token budget/);
});
test("multiple or missing tool calls fail safely", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ choices: [{ message: { tool_calls: [] } }] });
  try { await assert.rejects(decide(run(), {}, new AbortController().signal), /exactly one/); }
  finally { globalThis.fetch = original; }
});

test("Gemini 3 uses low reasoning and retries a temporary outage once", async t => {
  const original = process.env.GEMINI_MODEL;
  process.env.GEMINI_MODEL = "gemini-3.5-flash";
  t.after(() => {
    if (original === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = original;
  });
  const request = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  request.mock.mockImplementationOnce(async () => Response.json({
    choices: [{ message: { tool_calls: [{ function: {
      name: "browser_action",
      arguments: JSON.stringify({ tool: "navigate", args: { url: "https://developer.mozilla.org/en-US/blog/" }, summary: "Visit MDN" }),
    } }] } }],
  }), 1);
  const action = await decide(run(), {}, new AbortController().signal);
  assert.equal(action.tool, "navigate");
  assert.equal(request.mock.callCount(), 2);
  const [first, second] = request.mock.calls.map(call => call.arguments[1]);
  assert.equal(JSON.parse(String(first?.body)).reasoning_effort, "low");
  assert.equal(first?.signal, second?.signal);
});

test("provider errors give actionable diagnostics without echoing response bodies", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => new Response("sensitive text", { status: 404 }));
  await assert.rejects(decide(run(), {}, new AbortController().signal), (e: Error) => {
    assert.match(e.message, /HTTP 404.*GEMINI_MODEL.*GEMINI_BASE_URL/);
    assert.doesNotMatch(e.message, /sensitive text/);
    return true;
  });
  assert.equal(request.mock.callCount(), 1);
});

test("request timeouts and user cancellation stay distinct", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
    init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  }));
  const control = new AbortController();
  const pending = decide(run(), {}, control.signal);
  t.mock.timers.tick(90_000);
  await assert.rejects(pending, ModelTimeoutError);
  const cancelled = decide(run(), {}, control.signal);
  control.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
});

test("large MDN observations keep article text and visible links within the remaining budget", async t => {
  const r = run();
  r.tokensIn = 4258;
  const page = { text: "Article title and date ".repeat(400), elements: Array.from({ length: 100 }, (_, id) => ({ id, name: "link ".repeat(29) })) };
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const { messages, max_completion_tokens } = JSON.parse(String(init.body));
    const { observation } = JSON.parse(messages[1].content);
    assert.ok(Buffer.byteLength(JSON.stringify(messages)) + 2500 + max_completion_tokens <= r.config.tokenBudget - r.tokensIn);
    assert.equal(observation.truncated, true);
    assert.equal(observation.text, page.text);
    assert.deepEqual(observation.elements[0], page.elements[0]);
    return Response.json({ choices: [{ message: { tool_calls: [{ function: {
      name: "browser_action",
      arguments: JSON.stringify({ tool: "extract", args: { fields: '["title","date","url"]' }, summary: "Read article details" }),
    } }] } }] });
  });
  const action = await decide(r, page, new AbortController().signal);
  assert.deepEqual(action.args.fields, ["title", "date", "url"]);
  assert.equal(page.elements.length, 100);
});

test("action schema describes structured citations and normalizes double-escaped quotes", async t => {
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const tool = JSON.parse(String(init.body)).tools[0].function;
    const properties = tool.parameters.properties.args.properties;
    assert.equal(properties.sources.type, "array");
    assert.deepEqual(properties.sources.items.required, ["url", "quote", "product", "price"]);
    assert.equal(properties.elementId.type, "integer");
    assert.equal(properties.success.type, "boolean");
    assert.ok(Buffer.byteLength(JSON.stringify(tool)) < 2500);
    const action = { tool: "finish", args: { result: "Blue Top", success: true, sources: [
      { url: "https://example.com/", quote: "Blue Top\\nRs. 500" },
    ] }, summary: "Read item" };
    return Response.json({ choices: [{ message: { tool_calls: [{ function: {
      name: "browser_action", arguments: JSON.stringify(action),
    } }] } }] });
  });
  const action = await decide({ ...run(), task: "Find the price of Blue Top" }, {}, new AbortController().signal);
  assert.deepEqual(action.args.sources, [{ url: "https://example.com/", quote: "Blue Top Rs. 500" }]);
});

test("provider fallback persists for subsequent decisions and records per-model estimates", async t => {
  const { totals } = await import("../lib/workspace");
  process.env.GEMINI_FALLBACK_MODEL = "gemini-3.5-flash-lite";
  t.after(() => { delete process.env.GEMINI_FALLBACK_MODEL; });
  const models: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const { model } = JSON.parse(String(init.body));
    models.push(model);
    if (models.length === 1) return new Response(null, { status: 429 });
    return Response.json({ usage: { prompt_tokens: 1000, completion_tokens: 20 }, choices: [{ message: {
      tool_calls: [{ function: { name: "browser_action", arguments: JSON.stringify({
        tool: "finish", args: { result: "Done", success: true }, summary: "Return result",
      }) } }],
    } }] });
  });
  const r = run();
  await decide(r, {}, new AbortController().signal);
  await decide(r, {}, new AbortController().signal);
  assert.deepEqual(models, ["gemini-2.5-flash", "gemini-3.5-flash-lite", "gemini-3.5-flash-lite"]);
  assert.equal(totals([r]).cost, 0.0007);
  assert.equal(totals([r]).input, 2000);
  assert.equal(totals([{ ...r, usage: undefined }]).unpriced, 2040);
});
