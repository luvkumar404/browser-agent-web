import { loadEnvConfig } from "@next/env";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createRun } from "../lib/create-run";
import { decideApproval, runNow } from "../lib/runner";
import { dataDir, initialize, saveRun } from "../lib/store";
import { score, summarize, type Case } from "./metrics";
import { tasks } from "./tasks";

async function execute(test: Case) {
  const pages = test.pages;
  const allowedDomains = (pages ? Object.keys(pages) : [test.url]).map(url => new URL(url).hostname);
  const run = createRun({
    startUrl: test.url, task: test.task + (pages ? "" : " Read only. Do not click, type or select."),
    config: { allowedDomains, maxSteps: 12, timeoutMs: 90000, tokenBudget: 30000 },
  });
  await saveRun(run, "run.queued");
  await runNow(run.id, {
    async onPage(page) {
      if (!pages) return;
      // Last registered context route wins. No fixture request can reach a website.
      await page.context().route("**/*", route => {
        const url = route.request().url();
        if (route.request().method() !== "GET" || !Object.hasOwn(pages, url)) return route.abort();
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: pages[url] });
      });
    },
    onPrompt(approval) {
      const step = run.steps.at(-1)!;
      const allowed = pages && step.url === test.url && ["approved-form", "catalog-search"].includes(test.id)
        && ["type", "select", "click"].includes(step.action.tool);
      void decideApproval(run, approval.id, allowed ? "approved" : "rejected");
    },
  });
  return { row: score(test, run), quota: run.failureCode === "model" && run.failureReason?.includes("HTTP 429") };
}

async function main() {
  loadEnvConfig(process.cwd(), true);
  const ids = process.argv.slice(2);
  if (ids.some(id => !tasks.some(test => test.id === id))) throw new Error("Unknown benchmark task ID.");
  if (!process.env.GEMINI_API_KEY) throw new Error("Set GEMINI_API_KEY to run the live benchmark.");
  process.env.BROWSER_DATA_DIR = path.resolve("artifacts", "benchmark-" + Date.now());
  await initialize();
  const startedAt = new Date().toISOString();
  const rows = [];
  const selected = tasks.filter(t => !ids.length || ids.includes(t.id));
  for (const test of selected) {
    if (rows.length) await delay(3000);
    const { row, quota } = await execute(test);
    rows.push(row);
    console.log(row.id, row.failure ?? "passed", row.steps, "steps,", row.elapsedMs, "ms");
    if (quota) {
      console.error("Provider quota reached. Stopping the benchmark.");
      process.exitCode = 1;
      break;
    }
  }
  const summary = summarize(rows);
  const report = {
    startedAt, model: process.env.GEMINI_MODEL || "gemini-2.5-flash", summary,
    remaining: selected.slice(rows.length).map(t => t.id),
    live: summarize(rows.filter(row => row.site === "live")),
    fixture: summarize(rows.filter(row => row.site === "fixture")), rows,
  };
  const file = path.join(dataDir(), "report.json");
  await writeFile(file, JSON.stringify(report, null, 2) + "\n");
  console.log(summary, file);
  if (summary.passed / summary.tasks < 0.7 || summary.failures.loop) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
