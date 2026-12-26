import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { createRun } from "../lib/create-run";
import { AdmissionError, checkLimits, runIdentity } from "../lib/run-limits";
import { admitRun, dataDir, getRun, listRuns } from "../lib/store";
import { POST } from "../app/api/runs/route";
import { DEMO_TASK } from "../lib/types";

const proxySecret = "proxy-test-only-".repeat(3);
const headers = (user = "alice", ip = "192.0.2.2") => new Headers({
  "x-browser-proxy-secret": proxySecret, "x-real-ip": ip, "x-authenticated-user": user,
  "x-forwarded-for": "10.0.0.1",
});
const run = () => createRun({ task: DEMO_TASK, mode: "demo" });

process.env.BROWSER_DATA_DIR = path.resolve("artifacts", "limits-" + Date.now());
process.env.BROWSER_USER_DAILY_LIMIT = "1";
process.env.BROWSER_IP_MINUTE_LIMIT = "1";
process.env.BROWSER_PROXY_SECRET = proxySecret;

test("only the configured proxy can assert a user and a single canonical IP", () => {
  const identity = runIdentity(headers());
  assert.deepEqual(identity, runIdentity(headers("alice", "::ffff:192.0.2.2")));
  assert.deepEqual(runIdentity(headers("a", "2001:0db8::1")), runIdentity(headers("a", "2001:db8::1")));
  assert.throws(() => runIdentity(new Headers()), /Trusted proxy/);
  assert.throws(() => runIdentity(headers("a,b")), /single/);
  assert.throws(() => runIdentity(headers("a", "192.0.2.1, 192.0.2.2")), /single/);
  delete process.env.BROWSER_PROXY_SECRET;
  try {
    assert.deepEqual(runIdentity(new Headers()), runIdentity(headers("forged", "1.2.3.4")));
  } finally { process.env.BROWSER_PROXY_SECRET = proxySecret; }
});

test("rolling windows count completed runs, expire independently and retain the workspace caps", () => {
  const r = run();
  r.status = "cancelled";
  const now = Date.parse(r.createdAt);
  const alice = runIdentity(headers()), bob = runIdentity(headers("bob"));
  const keys = new Map([[r.id, alice]]);
  const check = (caller: typeof alice, ms: number) => checkLimits([r], keys, caller, now + ms);
  assert.throws(() => check(bob, 59500), (e: AdmissionError) => e.status === 429 && e.retryAfter === 1);
  check(bob, 60000);
  assert.throws(() => check(runIdentity(headers("alice", "192.0.2.3")), 60000), /Per-user/);
  check(alice, 86400000);
  assert.throws(() => checkLimits(Array.from({ length: 10 }, run), keys, bob, now), /queue/);
  assert.throws(() => checkLimits(Array(50).fill(r), new Map(), bob, now), /Workspace/);
});

test("parallel admissions reserve once, never expose keys, and return Retry-After through the route", async () => {
  const alice = runIdentity(headers());
  const results = await Promise.allSettled(Array.from({ length: 5 }, () => admitRun(run(), alice)));
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  const [saved] = await listRuns();
  assert.equal((await listRuns()).length, 1);
  assert.doesNotMatch(JSON.stringify(await getRun(saved.id)), /_limits/);
  const raw = await readFile(path.join(dataDir(), "runs", saved.id + ".json"), "utf8");
  assert.deepEqual(JSON.parse(raw)._limits, alice);
  assert.doesNotMatch(raw, /alice|192\.0\.2\.2|proxy-test/);
  for (const [user, ip, reason] of [["bob", "192.0.2.2", /Per-IP/], ["alice", "192.0.2.3", /Per-user/]] as const) {
    const response = await POST(new Request("http://localhost/api/runs", {
      headers: headers(user, ip), method: "POST", body: JSON.stringify({ task: DEMO_TASK, mode: "demo" }),
    }));
    assert.equal(response.status, 429);
    assert.ok(Number(response.headers.get("Retry-After")) > 0);
    assert.match((await response.json()).error, reason);
  }
  await admitRun(run(), runIdentity(headers("bob", "192.0.2.3")));
  assert.equal((await listRuns()).length, 2);

  // A fresh process also performs interrupted-run recovery on both records.
  execFileSync(process.execPath, ["--import", "tsx", "-e", `
    const { admitRun, listRuns } = require("./lib/store.ts");
    const { createRun } = require("./lib/create-run.ts");
    const assert = require("node:assert/strict");
    (async () => {
      const runs = await listRuns();
      assert.equal(runs.length, 2);
      assert.doesNotMatch(JSON.stringify(runs), /_limits/);
      const retry = createRun({task: "Try a new run"});
      await assert.rejects(admitRun(retry, JSON.parse(process.argv[1])), /Per-user/);
    })();
  `, JSON.stringify({ ...alice, ip: "different" })]);
});
