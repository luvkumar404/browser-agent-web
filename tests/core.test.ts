import { test } from "node:test";
import assert from "node:assert/strict";
import { createRun } from "../lib/create-run";
import { decide, extractData } from "../lib/model";
import { validateExtraction } from "../lib/extraction";
import { parseAction } from "../lib/validation";

const schema = {
  type: "array", minItems: 1, items: {
    type: "object", required: ["name", "price"], additionalProperties: false,
    properties: { name: { type: "string", minLength: 1 }, price: { type: "number", minimum: 0 } },
  },
};
const products = [{ name: "Book", price: 10 }];

test("extract validates nested schema constraints and rejects untrusted schema features", () => {
  assert.deepEqual(validateExtraction(schema, products), products);
  for (const invalid of [[], [{}], [{ name: "x", price: "10" }], [{ ...products[0], price: -1 }], [{ ...products[0], extra: true }]]) {
    assert.throws(() => validateExtraction(schema, invalid), /did not match/);
  }
  for (const invalid of [{ $ref: "https://example.com" }, { type: "string", pattern: ".*" }, { type: "object", properties: {}, required: ["absent"] }]) {
    assert.throws(() => parseAction({ tool: "extract", args: { schema: invalid }, summary: "Extract" }));
  }
});

test("structured extraction sends observations, validates output and charges the same token budget", async t => {
  const run = createRun({ task: "List product prices" });
  let data: unknown = products;
  const fetchMock = t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    assert.equal(body.tool_choice.function.name, "return_extraction");
    assert.deepEqual(body.tools[0].function.parameters.properties.data, schema);
    assert.equal(JSON.parse(body.messages[1].content).observation.text, "Book $10");
    return Response.json({ usage: { prompt_tokens: 400, completion_tokens: 25 }, choices: [{ message: {
      tool_calls: [{ function: { name: "return_extraction", arguments: JSON.stringify({ data }) } }],
    } }] });
  });
  const extract = () => extractData(run, { text: "Book $10" }, schema, new AbortController().signal);
  assert.deepEqual(await extract(), products);
  data = [{ name: "Book", price: "unknown" }];
  await assert.rejects(extract(), /0.price/);
  assert.equal(run.tokensIn, 800);
  assert.equal(run.tokensOut, 50);
  run.tokensIn = 29900;
  await assert.rejects(extract(), /Token budget/);
  assert.equal(fetchMock.mock.callCount(), 2);
});

test("wait conditions are bounded and cannot mix selectors with navigation", () => {
  for (const args of [{ condition: "element" }, { condition: "navigation", text: "x" }, { text: "OK", timeoutMs: 60000 }]) {
    assert.throws(() => parseAction({ tool: "wait_for", args, summary: "Wait" }));
  }
});

test("Gemini string-encoded schemas and JSON results stay structured", async t => {
  const run = createRun({ task: "Read the first article" });
  const schema = { type: "OBJECT", properties: { title: { type: "STRING" } }, required: ["title"] };
  const actions = [
    { tool: "extract", args: { schema: JSON.stringify(schema) } },
    { tool: "finish", args: { success: true, result: JSON.stringify({ title: "MDN" }) } },
  ];
  t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [{ message: {
    tool_calls: [{ function: { name: "browser_action", arguments: JSON.stringify({ ...actions.shift(), summary: "Read title" }) } }],
  } }] }));
  const signal = new AbortController().signal;
  const action = await decide(run, {}, signal);
  assert.deepEqual(action.args.schema, { type: "object", properties: { title: { type: "string" } }, required: ["title"] });
  assert.deepEqual((await decide(run, {}, signal)).args.result, { title: "MDN" });
});

test("visual observations require opt-in and a screenshot action", async t => {
  const run = createRun({ task: "Check page layout" });
  const payloads: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    payloads.push(JSON.parse(String(init.body)).messages[1].content);
    return Response.json({ usage: { prompt_tokens: 50, completion_tokens: 10 }, choices: [{ message: {
      tool_calls: [{ function: { name: "browser_action", arguments: JSON.stringify({ tool: "screenshot", args: {}, summary: "View layout" }) } }],
    } }] });
  });
  const next = () => decide(run, {}, new AbortController().signal, Buffer.from("test"));
  run.config.vision = true;
  const action = await next();
  run.steps.push({ id: "1", index: 1, createdAt: run.createdAt, summary: action.summary, action, durationMs: 0 });
  run.config.vision = false;
  await next();
  run.config.vision = true;
  await next();
  assert.equal(typeof payloads[0], "string");
  assert.equal(typeof payloads[1], "string");
  assert.match(JSON.stringify(payloads[2]), /data:image\/jpeg;base64,dGVzdA==/);
});
