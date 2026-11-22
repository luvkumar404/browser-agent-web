import { test } from "node:test";
import assert from "node:assert/strict";
import { decide } from "../lib/model";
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
