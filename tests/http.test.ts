import { test } from "node:test";
import assert from "node:assert/strict";
import { guardMutation, readJson } from "../lib/http";

test("origin checks use incoming Host when the framework normalizes the URL", () => {
  assert.doesNotThrow(() => guardMutation(new Request("http://localhost:3000/api/runs", { headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" } })));
  assert.throws(() => guardMutation(new Request("http://localhost:3000/api/runs", { headers: { host: "127.0.0.1:3000", origin: "https://evil.example", "x-forwarded-host": "evil.example" } })), /Cross-origin/);
});
test("JSON parsing rejects large bodies even without a Content-Length header", async () => {
  const request = new Request("http://localhost/api/runs", { method: "POST", body: JSON.stringify({ task: "a".repeat(17000) }) });
  await assert.rejects(readJson(request), /too large/);
});
