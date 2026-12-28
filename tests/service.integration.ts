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
  const localhost = f.origin.replace("127.0.0.1", "localhost");
  const firstVisit = await request(f.token(alice, { azp: localhost }), "", undefined, { Origin: localhost });
  assert.equal(firstVisit.status, 200);
  assert.deepEqual(await firstVisit.json(), []);
  for (const bad of ["", "invalid", f.token(alice, { exp: 100 }), f.token(alice, { azp: "https://other.example" }),
    f.token(alice, { azp: "http://localhost:9999" }), f.token(alice, { azp: undefined })]) {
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

test("templates, scheduling, deletion, accounting and public replay isolation", async t => {
  const f = await fixture();
  t.after(() => f.close());
  const { dispatchDue, purgeMedia } = await import("../server/scheduler");
  const alice = "user_fixture_a", bob = "user_fixture_b";
  const api = (user: string, path: string, body?: object) => fetch(f.origin + "/api/" + path, {
    method: body ? "POST" : "GET", body: body && JSON.stringify(body),
    headers: { "Content-Type": "application/json", ...(user && { Authorization: "Bearer " + f.token(user) }) },
  });
  const input = { mode: "demo", task: DEMO_TASK, config: { vision: true } };
  const { id } = await (await api(alice, "templates", { name: "Books", input })).json();
  const schedule = "templates/" + id + "/schedule";
  const daily = { nextAt: new Date(Date.now() + 60000).toISOString(), repeat: "daily" };
  assert.deepEqual(await (await api(bob, "templates")).json(), []);
  assert.equal((await api(bob, schedule, daily)).status, 404);
  assert.equal((await api(alice, schedule, daily)).status, 200);
  await f.db.client.template.update({ where: { id }, data: { nextAt: new Date(Date.now() - 10000) } });
  await Promise.all([dispatchDue(f.jobs, async () => true), dispatchDue(f.jobs, async () => true)]);
  const [item] = await (await api(alice, "templates")).json();
  assert.equal(item.input.config.vision, false);
  assert.ok(Date.parse(item.nextAt) > Date.now());
  assert.equal((await (await api(alice, "runs")).json()).length, 1);
  const path = "runs/" + item.lastRunId;
  assert.equal((await api(alice, path + "/delete", {})).status, 409);
  assert.equal((await api(alice, path + "/share", { action: "create" })).status, 409);
  assert.equal((await api(alice, path + "/cancel", {})).status, 200);
  await f.jobs.stop();
  const r = (await f.db.get(alice, item.lastRunId))!;
  r.tokensIn = 55;
  r.steps = [{ id: "s", index: 1, action: { tool: "type", args: { text: "private" }, summary: "private" },
    summary: "Fill form", screenshotUrl: "private", createdAt: r.createdAt, durationMs: 40 }];
  await f.db.update(alice, r);
  f.images.set(r.id + "/1", Buffer.from("private"));
  const share = path + "/share";
  assert.equal((await api(bob, share, { action: "create" })).status, 404);
  const create = async () => (await (await api(alice, share, { action: "create" })).json()).token;
  const token = await create();
  const replay = await (await api("", "replay", { token })).json();
  assert.equal(replay.steps[0].summary, "Fill form");
  assert.doesNotMatch(JSON.stringify(replay), /private|screenshotUrl|approvals/);
  await api(alice, share, { action: "revoke" });
  assert.equal((await api("", "replay", { token })).status, 404);
  const expired = await create();
  await f.db.client.run.update({ where: { id: r.id }, data: { replayExpires: new Date(0) } });
  assert.equal((await api("", "replay", { token: expired })).status, 404);
  const next = await create();
  assert.equal((await api(bob, path + "/delete", {})).status, 404);
  assert.equal((await api(alice, path + "/delete", {})).status, 200);
  assert.equal((await api("", "replay", { token: next })).status, 404);
  assert.equal((await api(alice, path)).status, 404);
  await purgeMedia(f.jobs);
  assert.equal(f.images.size, 0);
  assert.equal((await (await api(alice, "usage")).json())[0].tokensIn, 55);
  assert.deepEqual(await (await api(bob, "usage")).json(), []);
  process.env.BROWSER_USER_DAILY_LIMIT = "1";
  assert.equal((await api(alice, "runs", input)).status, 429);
  await f.db.client.template.update({ where: { id }, data: { nextAt: new Date(Date.now() - 1) } });
  await dispatchDue(f.jobs, async () => true);
  assert.match((await (await api(alice, "templates")).json())[0].lastError, /limit/);
  await f.db.client.template.update({ where: { id }, data: { nextAt: new Date(Date.now() - 1) } });
  await dispatchDue(f.jobs, async () => false);
  const paused = (await (await api(alice, "templates")).json())[0];
  assert.match(paused.lastError, /Account unavailable/);
  assert.equal(paused.lastRunId, null);
  assert.equal((await api(alice, "templates/" + id + "/delete", {})).status, 200);
  const other = createRun(input);
  await f.db.admit(bob, "127.0.0.1", other);
  other.status = "failed";
  await f.db.update(bob, other);
  assert.equal((await (await api(alice, "runs/clear", {})).json()).removed, 0);
  assert.equal((await (await api(bob, "runs/clear", {})).json()).removed, 1);
});
