import { test } from "node:test";
import assert from "node:assert/strict";
import { addressHash, AdmissionError, checkLimits, day } from "../lib/run-limits";

test("quota keys normalize IPv4 and IPv6 aliases", () => {
  assert.equal(addressHash("192.0.2.2"), addressHash("::ffff:192.0.2.2"));
  assert.equal(addressHash("2001:0db8::1"), addressHash("2001:db8::1"));
});

test("rolling limits expire independently and retain queue and workspace caps", () => {
  process.env.BROWSER_USER_DAILY_LIMIT = "1";
  process.env.BROWSER_IP_MINUTE_LIMIT = "1";
  const first = { userId: "alice", ipHash: "one", createdAt: new Date(0) };
  const check = (userId: string, ipHash: string, ms: number) =>
    checkLimits([first], 0, { userId, ipHash, createdAt: new Date(ms) });
  assert.throws(() => check("bob", "one", 59500), (e: AdmissionError) => e.status === 429 && e.retryAfter === 1);
  check("bob", "one", 60000);
  assert.throws(() => check("alice", "two", 60000), /Per-user/);
  check("alice", "one", day);
  assert.throws(() => checkLimits([], 10, first), /queue/);
  assert.throws(() => checkLimits(Array(50).fill(first), 0, { ...first, userId: "bob", ipHash: "two" }), /Workspace/);
});
