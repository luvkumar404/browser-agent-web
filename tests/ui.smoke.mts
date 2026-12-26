import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";

const base = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
const errors: string[] = [];
page.on("pageerror", error => errors.push(error.message));
try {
  await mkdir("artifacts", { recursive: true });
  const ready = page.waitForResponse(response => response.url().endsWith("/health"));
  const response = await page.goto(base);
  assert.equal(response?.status(), 200);
  await ready;
  await page.getByRole("heading", { name: "A browser that works for you." }).waitFor();
  await page.screenshot({ path: "artifacts/workspace-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "Configure run limits" }).click();
  await page.getByRole("dialog").waitFor();
  await page.getByLabel("Maximum steps").fill("25");
  await page.getByLabel("Approval timeout in seconds").fill("45");
  const creation = page.waitForRequest(request => request.url().endsWith("/api/runs") && request.method() === "POST");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Run task", exact: true }).click();
  assert.equal((await creation).postDataJSON().config.approvalTimeoutMs, 45000);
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
  await page.getByRole("button", { name: "Run history", exact: false }).first().click();
  await page.getByRole("heading", { name: "Every run. Every step." }).waitFor();
  await page.getByRole("row").filter({ hasText: "Demo" }).first().getByRole("button").click();
  await page.getByRole("button", { name: "Browser view", exact: true }).click();
  const image = page.getByRole("img", { name: /Browser screenshot/ }).first();
  await image.waitFor();
  await image.evaluate(async el => { if (el instanceof HTMLImageElement) await el.decode(); });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "artifacts/workspace-mobile.png", fullPage: true });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Mobile page must not overflow horizontally");

  // Simulate a live run without contacting the provider or consuming credits.
  const run = {
    id: "timeout-test", mode: "live", status: "queued", config: { maxSteps: 25 },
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
  await page.getByRole("button", { name: "Live agent", exact: true }).click();
  await page.getByLabel("Task instruction").fill(run.task);
  await page.getByRole("button", { name: "Run task", exact: true }).click();
  const inspector = page.getByRole("region", { name: "Run inspector" });
  await inspector.getByText("Timed out", { exact: true }).waitFor();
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
  await page.getByRole("button", { name: "Run task", exact: true }).click();
  await inspector.getByLabel("Your reply").fill("Delhi");
  assert.equal(await inspector.getByText("Approve action").count(), 0);
  const reply = page.waitForRequest(request => request.url().endsWith("/approvals/city"));
  await inspector.getByRole("button", { name: "Send reply" }).click();
  assert.deepEqual((await reply).postDataJSON(), { decision: "approved", answer: "Delhi" });
  await inspector.getByText("Completed", { exact: true }).waitFor();
  const source = { title: "MDN Blog", url: "https://developer.mozilla.org/en-US/blog/", quote: "Observed article excerpt" };
  await page.route("**/api/runs/timeout-test/events", route => route.fulfill({
    contentType: "text/event-stream",
    body: `event: snapshot\ndata: ${JSON.stringify({ ...run, status: "succeeded", result: "Article", sources: [source] })}\n\n`,
  }));
  await page.getByRole("button", { name: "Run task", exact: true }).click();
  await inspector.getByText(source.quote, { exact: true }).waitFor();
  assert.equal(await inspector.getByRole("link", { name: source.title }).getAttribute("href"), source.url);
  const citedDownload = page.waitForEvent("download");
  await inspector.getByRole("button", { name: "JSON", exact: true }).click();
  const exported = JSON.parse(await readFile(await (await citedDownload).path(), "utf8"));
  assert.deepEqual(exported, { result: "Article", sources: [source] });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log("UI smoke passed: task creation, SSE updates, approval, results, JSON download, history replay, screenshot delivery, and mobile layout.");
  console.log("Screenshots saved to artifacts/workspace-{desktop,result,mobile}.png");
} finally { await browser.close(); }
