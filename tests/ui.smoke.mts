import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";

import { fixture } from "./service-fixture";

const service = await fixture(true);
const base = service.origin;
const token = service.token("user_fixture_a");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
page.setDefaultTimeout(12000);
const button = (name: string) => page.getByRole("button", { name, exact: true });
const inspector = page.getByRole("region", { name: "Run inspector" });
const errors: string[] = [];
page.on("pageerror", error => { errors.push(error.message); console.error(error.message); });
try {
  await page.context().addCookies([{ name: "__session", value: token, url: base }]);
  // Only the external Clerk browser runtime is simulated. The actual Clerk
  // React provider and backend verifier use the fixture's signed session.
  await page.route("https://fixture.clerk.accounts.dev/**", route => route.fulfill({
    contentType: "application/javascript", headers: { "Access-Control-Allow-Origin": "*" },
    body: `{
      const user = {id:"user_fixture_a", organizationMemberships:[]};
      const session = {id:"sess_test",status:"active",user,lastActiveToken:{jwt:{claims:{sub:user.id}}},getToken:async()=>${JSON.stringify(token)}};
      const resources = {session, user, client:{sessions:[session]}, organization:null};
      window.Clerk = {...resources, loaded:true, status:"ready", __internal_lastEmittedResources:resources,
        openUserProfile(){window.document.title="Profile opened"},
        async signOut(){window.document.title="Signed out"},
        addListener(fn){fn(resources);return ()=>{}}, on(event,fn){if(event==="status")fn("ready")},off(){}};
    }`,
  }));
  const authHeaders: string[] = [];
  page.on("request", request => {
    if (request.url().endsWith("/events")) authHeaders.push(request.headers().authorization);
  });
  await mkdir("artifacts", { recursive: true });
  const ready = page.waitForResponse(response => response.url().endsWith("/health"), { timeout: 45000 });
  const response = await page.goto(base);
  assert.equal(response?.status(), 200);
  await ready;
  await page.getByRole("heading", { name: "What should the browser do?" }).waitFor();
  const history = page.getByRole("navigation", { name: "Run history" });
  await history.getByText("No runs yet", { exact: true }).waitFor();
  assert.equal(await page.getByRole("main").getByRole("alert").count(), 0);
  await page.route("**/api/runs", route => route.fulfill({ status: 503, json: { error: "Service unavailable." } }), { times: 1 });
  await button("Refresh history").click();
  await history.getByText(/Could not load history/).waitFor();
  assert.equal(await history.getByText("No runs yet").count(), 0);
  await button("Refresh history").click();
  await history.getByText("No runs yet", { exact: true }).waitFor();
  assert.equal(await page.getByText(/Could not load history/).count(), 0);
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.evaluate(() => [...document.fonts].some(font => font.family.includes("Fustat") && font.status === "loaded")));
  assert.ok(await button("Run").isDisabled());
  await page.screenshot({ path: "artifacts/workspace-desktop.png", fullPage: true });
  await button("Collapse sidebar").click();
  await button("Expand sidebar").click();
  await page.getByLabel("Task instruction").fill("Short");
  assert.ok(await button("Run").isDisabled());
  for (const [name, host] of [["Research a topic", "developer.mozilla.org"], ["Collect book prices", "books.toscrape.com"], ["Explore a website", "example.com"]]) {
    await button(name).click();
    assert.ok((await page.getByLabel("Website", { exact: true }).inputValue()).includes(host));
    assert.ok(await button("Run").isEnabled());
  }
  const liveDraft = await page.getByLabel("Task instruction").inputValue();
  await button("Demo").click();
  await page.getByText("Sample data", { exact: true }).waitFor();
  await button("Live").click();
  assert.equal(await page.getByLabel("Task instruction").inputValue(), liveDraft);
  await button("Demo").click();
  await button("Settings").click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.ok(await button("Settings").evaluate(el => el === document.activeElement));
  await button("Settings").click();
  await page.getByRole("dialog").waitFor();
  await page.getByLabel("Maximum steps").fill("12");
  await page.getByLabel("Approval timeout in seconds").fill("45");
  const dialog = page.getByRole("dialog");
  await button("Done").click();
  await button("Account").click();
  await button("Manage account").click();
  await page.waitForFunction(() => document.title === "Profile opened");
  await button("Account").click();
  await button("Sign out").click();
  await page.waitForFunction(() => document.title === "Signed out");
  await button("Close").click();
  await button("Save template").click();
  await dialog.getByLabel("Template name").fill("Book shortlist");
  await dialog.getByRole("button", { name: "Save template" }).click();
  await button("Schedule").click();
  await dialog.getByLabel("Repeat").selectOption("weekly");
  await button("Save schedule").click();
  await page.getByText(/Next run .*weekly/).waitFor();
  await page.screenshot({ path: "artifacts/templates.png" });
  await button("Stop schedule").click();
  await dialog.getByRole("button", { name: "Stop schedule" }).click();
  await button("Schedule").waitFor();
  await button("Use template").click();
  const creation = page.waitForRequest(request => request.url().endsWith("/api/runs") && request.method() === "POST");
  await button("Run").click();
  assert.equal((await creation).postDataJSON().config.approvalTimeoutMs, 45000);
  assert.equal((await creation).postDataJSON().config.maxSteps, 12);
  await page.getByRole("button", { name: "Approve action", exact: true }).waitFor({ timeout: 30000 });
  await page.screenshot({ path: "artifacts/workspace-approval.png", fullPage: true });
  assert.equal(await page.getByText("Your approval is needed", { exact: true }).count(), 1);
  await page.getByRole("button", { name: "Approve action", exact: true }).click();
  await page.getByText("The three highest-rated books in the demo catalog.", { exact: true }).waitFor({ timeout: 20000 });
  assert.equal(await page.getByRole("cell", { name: "The Creative Act", exact: true }).count(), 1);
  await page.screenshot({ path: "artifacts/workspace-result.png", fullPage: true });
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  const download = await downloadEvent; assert.match(download.suggestedFilename(), /^run-.*\.json$/);
  await button("Share replay").click();
  await button("Create link").click();
  const replayUrl = await dialog.getByLabel("Replay link").inputValue();
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
  guest.setDefaultTimeout(10000);
  await guest.goto(replayUrl);
  await guest.getByText("Step 1 of 5").waitFor();
  await guest.getByRole("button", { name: "Next", exact: true }).click();
  await guest.getByText("Step 2 of 5").waitFor();
  await guest.screenshot({ path: "artifacts/public-replay.png" });
  assert.ok(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button("Revoke link").click();
  await dialog.getByText("Link revoked.").waitFor();
  await guest.reload();
  await guest.getByText(/Replay unavailable/).waitFor();
  await guest.close();
  await button("Close").click();
  await button("Usage").click();
  await page.getByLabel("Usage period").selectOption("7");
  await page.getByText("1 run", { exact: true }).waitFor();
  await page.screenshot({ path: "artifacts/usage.png" });
  await button("History").click();
  await page.getByRole("heading", { name: "History" }).waitFor();
  await page.getByLabel("Search history").fill("no match");
  await page.getByText("No matching runs.").waitFor();
  await page.getByLabel("Search history").fill("books");
  await page.getByLabel("Filter by mode").selectOption("demo");
  await page.getByLabel("Filter by status").selectOption("succeeded");
  await page.screenshot({ path: "artifacts/history.png" });
  await page.getByRole("row").filter({ hasText: "Demo" }).first().getByRole("button", { name: /Demo/ }).click();
  await page.getByRole("tab", { name: "Browser", exact: true }).click();
  const image = page.getByRole("img", { name: /Browser screenshot/ }).first();
  await image.waitFor();
  await image.evaluate(async el => { if (el instanceof HTMLImageElement) await el.decode(); });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "artifacts/workspace-mobile.png", fullPage: true });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Mobile page must not overflow horizontally");

  await button("New task").click();
  await page.screenshot({ path: "artifacts/mobile-home.png" });
  await button("Demo").click();
  await button("Run").click();
  await button("Approve action").waitFor();
  const steps = inspector.getByRole("listitem");
  assert.equal(await steps.count(), 4);
  const capture = await image.getAttribute("src");
  assert.ok(capture?.includes("4-before"));
  await button("Stop").click();
  await inspector.getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await steps.count(), 4);
  assert.equal(await image.getAttribute("src"), capture);
  await page.screenshot({ path: "artifacts/mobile-stopped.png", fullPage: true });
  await button("Open menu").click();
  await page.getByRole("dialog").getByRole("button", { name: /Sample book catalog.*Stopped/ }).first().click();
  await inspector.getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await image.getAttribute("src"), capture);
  await steps.first().getByRole("button").click();
  assert.ok((await image.getAttribute("src"))?.endsWith("/1"));
  await button("New task").click();
  await button("Open menu").click();
  await button("History").click();
  await page.getByLabel("Filter by status").selectOption("cancelled");
  await button("Delete run").click();
  await dialog.getByRole("button", { name: "Delete run" }).click();
  await page.getByText("No matching runs.").waitFor();
  await button("Clear history").click();
  await dialog.getByRole("button", { name: "Clear history" }).click();
  await page.locator("main").getByText("No runs yet.").waitFor();
  await button("Open menu").click();
  await button("Templates").click();
  await button("Delete template Book shortlist").click();
  await dialog.getByRole("button", { name: "Delete template" }).click();
  await button("Create a task").click();
  // Simulate a live run without contacting the provider or consuming credits.
  const run = {
    id: "timeout-test", mode: "live", status: "queued", config: { maxSteps: 25, allowedDomains: [] }, createdAt: new Date().toISOString(),
    task: "Find the most recent article about web in MDN", steps: [], approvals: [], tokensIn: 0, tokensOut: 0,
  };
  const failureReason = "Gemini (test) did not respond within 90 seconds.";
  await page.route("**/api/runs", route => route.fulfill({
    json: route.request().method() === "POST" ? run : [],
  }));
  await page.route("**/api/runs/timeout-test/events", route => route.fulfill({
    contentType: "text/event-stream",
    body: `event: snapshot\ndata: ${JSON.stringify({ ...run, status: "timed_out", failureReason })}\n\n`,
  }));
  const warning = page.waitForEvent("console", message => message.type() === "warning" && message.text().includes(failureReason));
  await button("Live").click();
  await page.getByLabel("Task instruction").fill(run.task);
  await button("Run").click();
  await inspector.getByText("Failed · Timed out", { exact: true }).waitFor();
  assert.equal(await inspector.getByRole("alert").innerText(), failureReason);
  assert.equal(await inspector.getByText("Waiting for a page…").count(), 0);
  await warning;

  const question = { id: "city", kind: "clarification", decision: "pending", prompt: "Which city?", expiresAt: new Date(Date.now() + 60000).toISOString() };
  await page.route("**/api/runs/timeout-test/events", route => route.fulfill({
    contentType: "text/event-stream",
    body: `event: snapshot\ndata: ${JSON.stringify({ ...run, status: "awaiting_approval", approvals: [question] })}\n\n`,
  }));
  await page.route("**/api/runs/timeout-test/approvals/city", route => route.fulfill({
    json: { ...run, status: "succeeded", result: "Received" },
  }));
  await button("Reuse task").click();
  await button("Run").click();
  await inspector.getByLabel("Your reply").fill("Delhi");
  assert.equal(await inspector.getByText("Approve action").count(), 0);
  const reply = page.waitForRequest(request => request.url().endsWith("/approvals/city"));
  await inspector.getByRole("button", { name: "Send reply" }).click();
  assert.deepEqual((await reply).postDataJSON(), { decision: "approved", answer: "Delhi" });
  await inspector.getByText("Finished", { exact: true }).waitFor();
  const source = { title: "MDN Blog", url: "https://developer.mozilla.org/en-US/blog/", quote: "Observed article excerpt" };
  await page.route("**/api/runs/timeout-test/events", route => route.fulfill({
    contentType: "text/event-stream",
    body: `event: snapshot\ndata: ${JSON.stringify({ ...run, status: "succeeded", result: "Article", sources: [source] })}\n\n`,
  }));
  await button("Reuse task").click();
  await button("Run").click();
  await inspector.getByText(source.quote, { exact: true }).waitFor();
  assert.equal(await inspector.getByRole("link", { name: source.title }).getAttribute("href"), source.url);
  const citedDownload = page.waitForEvent("download");
  await inspector.getByRole("button", { name: "JSON", exact: true }).click();
  const exported = JSON.parse(await readFile(await (await citedDownload).path(), "utf8"));
  assert.deepEqual(exported, { result: "Article", sources: [source] });
  // Interrupt a new action before its screenshot has been taken.
  const interrupted = { ...run, steps: [
    { index: 1, id: "one", summary: "Open the catalog", durationMs: 120, action: { tool: "navigate" }, result: { success: true }, screenshotUrl: capture },
    { index: 2, id: "two", summary: "Read the page", durationMs: 0, action: { tool: "extract" } },
  ] };
  await page.route("**/api/runs/timeout-test/events", route => route.fulfill({
    contentType: "text/event-stream",
    body: `event: snapshot\ndata: ${JSON.stringify({ ...interrupted, status: "running" })}\n\n`,
  }));
  await page.route("**/api/runs/timeout-test/cancel", route => route.fulfill({
    json: { ...interrupted, status: "cancelled" },
  }));
  await button("Reuse task").click();
  await page.getByLabel("Website", { exact: true }).fill("example.com");
  await button("Settings").click();
  await page.getByLabel("Allowed domains").fill("EXAMPLE.COM, www.example.com");
  await page.getByLabel("Allow visual analysis for this run").check();
  await button("Done").click();
  const nextCreation = page.waitForRequest(request => request.url().endsWith("/api/runs") && request.method() === "POST");
  await button("Run").click();
  const payload = (await nextCreation).postDataJSON();
  assert.equal(payload.startUrl, "https://example.com");
  assert.deepEqual(payload.config.allowedDomains, ["example.com", "www.example.com"]);
  assert.equal(payload.config.vision, true);
  await inspector.getByText("Running", { exact: true }).waitFor();
  await button("Stop").click();
  await inspector.getByText("Stopped", { exact: true }).waitFor();
  await inspector.getByText("Last screenshot from step 1").waitFor();
  assert.equal(await steps.count(), 2);
  assert.equal(await image.getAttribute("src"), capture);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.ok(authHeaders.length >= 2 && authHeaders.every(value => value === "Bearer " + token));
  assert.deepEqual(errors, []);
  console.log("UI smoke passed: Fustat, examples, draft switching, focus return, task creation, Stop and replay, SSE updates, approval, results, JSON download, history replay, screenshot delivery, and mobile layout.");
  console.log("Screenshots saved to artifacts/workspace-{desktop,result,mobile}.png");
} catch (error) { console.error(error); process.exitCode = 1; }
finally { await browser.close(); await service.close(); }
process.exit(process.exitCode ?? 0);
