import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { createRun } from "../lib/create-run";
import { DEMO_TASK, type Run } from "../lib/types";
import { fixture } from "./service-fixture";

test("Express, Clerk verification, Prisma, SSE and Chromium", { timeout: 60000 }, async t => {
  const f = await fixture();
  t.after(() => f.close());
  const alice = "user_fixture_a", bob = "user_fixture_b";
  const a = f.token(alice), b = f.token(bob);
  const demo = { mode: "demo", task: DEMO_TASK, userId: bob };
  const request = (token: string, path = "", body?: object, extra = {}) =>
    fetch(f.origin + "/api/runs" + path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }), ...extra },
      body: body && JSON.stringify(body),
    });
  for (const bad of ["", "invalid", f.token(alice, { exp: 100 }), f.token(alice, { azp: "https://other.example" })]) {
    assert.equal((await request(bad, "", undefined, { "X-Authenticated-User": alice })).status, 401);
  }
  assert.equal((await request(a, "", demo, { Origin: "https://other.example" })).status, 403);
  assert.equal((await request(a, "", { task: "a".repeat(17000) })).status, 413);
  for (const body of [{ ...demo, config: { maxSteps: 51 } }, { ...demo, config: { timeoutMs: 300001 } },
    { task: DEMO_TASK, startUrl: "http://127.0.0.1/" }]) assert.equal((await request(a, "", body)).status, 400);

  process.env.BROWSER_USER_DAILY_LIMIT = "1";
  const created = await Promise.all(Array.from({ length: 3 }, () => request(a, "", demo)));
  assert.deepEqual(created.map(r => r.status).sort(), [201, 429, 429]);
  assert.ok(Number(created.find(r => r.status === 429)?.headers.get("retry-after")) > 0);
  const run: Run = await created.find(r => r.status === 201)!.json();
  const path = "/" + run.id;
  assert.deepEqual(await (await request(b)).json(), []);
  assert.equal((await (await request(a)).json())[0].id, run.id);
  const cookie = { Cookie: "__session=" + a };
  assert.equal((await request("", path + "/events", undefined, cookie)).status, 401);
  const stream = await request(a, path + "/events");
  assert.match(stream.headers.get("content-type")!, /text\/event-stream/);
  const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  while (!text.includes('"status":"awaiting_approval"')) {
    const part = await reader.read();
    assert.ok(!part.done, text.slice(-400));
    text += part.value;
  }
  assert.doesNotMatch(text, /ipHash|user_fixture|cloudinary|signature=/);
  await reader.cancel();
  const pending: Run = await (await request(a, path)).json();
  const approval = "/approvals/" + pending.approvals[0].id;
  const image = "/screenshots/4-before";
  for (const suffix of ["", "/events", image, approval, "/cancel"]) {
    const body = suffix === approval ? { decision: "approved" } : suffix === "/cancel" ? {} : undefined;
    assert.equal((await request(b, path + suffix, body)).status, 404);
  }
  assert.equal((await request("", path + image)).status, 401);
  const photo = await request("", path + image, undefined, cookie);
  assert.equal(photo.status, 200);
  assert.match(photo.headers.get("cache-control")!, /no-store/);
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), f.images.get(run.id + "/4-before"));
  assert.equal((await request(a, path + approval, { decision: "approved" })).status, 200);
  const final = await (await request(a, path + "/events")).text();
  assert.match(final, /"status":"succeeded"/);
  assert.equal((await request(b, path)).status, 404);
  assert.equal((await request(b, path + image)).status, 404);

  process.env.BROWSER_USER_DAILY_LIMIT = "20";
  const more: Run[] = await Promise.all(Array.from({ length: 3 }, async () => (await request(b, "", demo)).json()));
  await delay(1000);
  const statuses = await Promise.all(more.map(r => f.db.get(bob, r.id).then(row => row!.status)));
  assert.deepEqual(statuses.sort(), ["queued", "running", "running"]);
  for (const r of more) assert.equal((await request(b, "/" + r.id + "/cancel", {})).status, 200);
  for (const status of ["queued", "running", "awaiting_approval"] as const) {
    const interrupted = createRun(demo);
    await f.db.admit(alice, "127.0.0.1", interrupted);
    interrupted.status = status;
    if (status === "awaiting_approval") interrupted.approvals = pending.approvals;
    await f.db.update(alice, interrupted);
    await f.db.recover();
    const recovered = await f.db.get(alice, interrupted.id);
    assert.equal(recovered?.status, "failed");
    assert.ok(recovered?.finishedAt);
    assert.ok(recovered.approvals.every(item => item.decision === "expired"));
  }
  assert.equal((await f.db.get(alice, run.id))?.status, "succeeded");
  const stopping = await (await request(b, "", demo)).json();
  await f.jobs.stop();
  assert.equal((await f.db.get(bob, stopping.id))?.status, "failed");
});
