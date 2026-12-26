import { test } from "node:test";
import assert from "node:assert/strict";
import { isPublicAddress, publicDnsAnswers, validateUrl } from "../lib/safety";
import { createRunSchema, parseAction } from "../lib/validation";
import { DEMO_TASK } from "../lib/types";

test("DNS64 accepts only matching public IPv4 twins and rejects mixed answers", () => {
  assert.ok(publicDnsAnswers(["8.8.8.8", "64:ff9b::808:808"]));
  for (const answers of [[], ["64:ff9b::808:808"], ["8.8.4.4", "64:ff9b::808:808"],
    ["8.8.8.8", "64:ff9b:1::808:808"], ["8.8.8.8", "127.0.0.1"],
    ["8.8.8.8", "64:ff9b::7f00:1"], ["169.254.169.254", "64:ff9b::a9fe:a9fe"]]) {
    assert.equal(publicDnsAnswers(answers), false);
  }
});

test("blocks private, metadata, mapped IPv6 and reserved addresses", () => {
  for (const address of ["127.0.0.1", "10.0.0.1", "172.16.1.1", "192.168.0.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1", "224.0.0.1"]) assert.equal(isPublicAddress(address), false, address);
  assert.equal(isPublicAddress("8.8.8.8"), true);
  assert.equal(isPublicAddress("2606:4700:4700::1111"), true);
});
test("URL validation blocks alternative protocols, credentials, internal targets and nonstandard ports", () => {
  for (const url of ["file:///etc/passwd", "javascript:alert(1)", "http://localhost", "http://2130706433", "http://0x7f000001", "http://[::ffff:127.0.0.1]", "https://user:pass@example.com", "https://example.com:8080", "http://service.internal", "http://service.local"]) assert.throws(() => validateUrl(url), url);
});
test("domain allowlists match exact hostnames, not suffix tricks", () => {
  assert.equal(validateUrl("https://example.com/a", ["example.com"]).hostname, "example.com");
  for (const url of ["https://example.com.evil.com", "https://evil-example.com", "https://www.example.com"]) assert.throws(() => validateUrl(url, ["example.com"]));
});
test("run input enforces bounds and normalizes domains", () => {
  const result = createRunSchema.parse({ task: DEMO_TASK, config: { allowedDomains: ["EXAMPLE.COM"] } });
  assert.equal(result.config.maxSteps, 25);
  assert.deepEqual(result.config.allowedDomains, ["example.com"]);
  for (const config of [{ maxSteps: 51 }, { maxSteps: -1 }, { timeoutMs: 300001 }, { tokenBudget: 1000000 }, { allowedDomains: ["https://example.com"] }]) assert.equal(createRunSchema.safeParse({ task: DEMO_TASK, config }).success, false);
});
test("model actions reject unknown tools and malformed arguments", () => {
  assert.throws(() => parseAction({ tool: "eval", args: {}, summary: "Run code" }));
  assert.throws(() => parseAction({ tool: "click", args: { elementId: "1] button" }, summary: "Click" }));
  assert.throws(() => parseAction({ tool: "scroll", args: { amount: 999999, direction: "down" }, summary: "Scroll" }));
  assert.equal(parseAction({ tool: "finish", args: { result: { title: "Example" }, success: true }, summary: "Done" }).tool, "finish");
});
