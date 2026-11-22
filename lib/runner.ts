import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { openBrowser, snapshot } from "./browser";
import { demoAction } from "./demo";
import { decide } from "./model";
import { assertSafeUrl } from "./safety";
import { dataDir, getRun, saveRun } from "./store";
import { terminal, type Run, type Step } from "./types";
import { parseAction } from "./validation";

type Control = { abort: AbortController; close?: () => Promise<void> };
const globals = globalThis as typeof globalThis & { browserQueue?: { waiting: string[]; active: Map<string, Control> } };
const queue: NonNullable<typeof globals.browserQueue> = globals.browserQueue ??= { waiting: [] as string[], active: new Map<string, Control>() };
export function enqueue(id: string) { queue.waiting.push(id); void pump(); }
async function pump() {
  while (queue.active.size < 2 && queue.waiting.length) {
    const id = queue.waiting.shift()!;
    const control = { abort: new AbortController() };
    queue.active.set(id, control);
    void execute(id, control).catch(error => console.error("run.persistence_error", { id, error: String(error) })).finally(() => { queue.active.delete(id); void pump(); });
  }
}
export async function cancelRun(run: Run) {
  if (terminal(run.status)) return;
  run.status = "cancelled"; run.finishedAt = new Date().toISOString();
  for (const approval of run.approvals) if (approval.decision === "pending") approval.decision = "expired";
  const control = queue.active.get(run.id);
  control?.abort.abort();
  await Promise.all([saveRun(run, "run.finished"), control?.close?.()]);
}
export async function decideApproval(run: Run, approvalId: string, decision: "approved" | "rejected") {
  const approval = run.approvals.find(a => a.id === approvalId);
  if (!approval || approval.decision !== "pending" || run.status !== "awaiting_approval") throw new Error("This approval is no longer pending.");
  if (Date.now() >= Date.parse(approval.expiresAt)) throw new Error("This approval has expired.");
  approval.decision = decision;
  await saveRun(run, "approval.decided");
}
async function approve(run: Run, step: Step, signal: AbortSignal) {
  const approval = { id: randomUUID(), stepId: step.id, prompt: step.action.tool === "ask_user" ? String(step.action.args.question) : `Allow ${step.action.tool} on ${step.url}? ${step.summary}`, decision: "pending" as const, expiresAt: new Date(Date.now() + 60000).toISOString() };
  run.approvals.push(approval); run.status = "awaiting_approval";
  await saveRun(run, "approval.requested");
  const entry = run.approvals[run.approvals.length - 1];
  while (entry.decision === "pending") {
    signal.throwIfAborted();
    if (Date.now() >= Date.parse(entry.expiresAt)) { entry.decision = "expired"; throw new Error("Approval expired after 60 seconds. No action was taken."); }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  signal.throwIfAborted();
  if (entry.decision !== "approved") throw new Error("The action was rejected. No action was taken.");
  run.status = "running"; await saveRun(run, "run.resumed");
}

async function execute(id: string, control: Control) {
  const run = await getRun(id);
  if (!run || terminal(run.status)) return;
  const signal = control.abort.signal;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; control.abort.abort(); void control.close?.(); }, run.config.timeoutMs);
  let session: Awaited<ReturnType<typeof openBrowser>> | undefined;
  try {
    run.status = "running"; run.startedAt = new Date().toISOString(); await saveRun(run, "run.started");
    session = await openBrowser(run);
    control.close = () => session!.browser.close().catch(() => {});
    signal.throwIfAborted();
    const { page } = session;
    if (run.mode === "live" && run.startUrl) {
      await assertSafeUrl(run.startUrl, run.config.allowedDomains);
      await page.goto(run.startUrl, { waitUntil: "domcontentloaded" });
    }
    const signatures: string[] = [];
    for (let index = 0; index < run.config.maxSteps; index++) {
      signal.throwIfAborted();
      const observation = await snapshot(page);
      const action = parseAction(run.mode === "demo" ? demoAction(index, observation.elements, run.steps.find(s => s.action.tool === "extract")?.result?.output) : await decide(run, observation, signal));
      signal.throwIfAborted();
      const signature = JSON.stringify({ tool: action.tool, args: action.args, url: observation.url });
      signatures.push(signature);
      if (signatures.slice(-5).filter(s => s === signature).length >= 3) throw new Error("Loop detected: the same action was attempted three times. Run stopped.");
      const start = Date.now();
      const step: Step = { id: randomUUID(), index: index + 1, summary: action.summary, action, durationMs: 0, createdAt: new Date().toISOString(), url: observation.url, title: observation.title };
      run.steps.push(step); await saveRun(run, "step.action");
      try {
        const a = action.args;
        const interactive = ["click", "type", "select"].includes(action.tool);
        if ((run.mode === "live" && interactive) || action.tool === "ask_user" || (run.mode === "demo" && action.tool === "click")) {
          const dir = path.join(dataDir(), "screenshots", run.id);
          await mkdir(dir, { recursive: true });
          await writeFile(path.join(dir, `${index + 1}-before.jpg`), await page.screenshot({ type: "jpeg", quality: 65, timeout: 5000 }));
          step.screenshotUrl = `/api/runs/${run.id}/screenshots/${index + 1}-before`;
          await saveRun(run, "step.screenshot");
          await approve(run, step, signal);
        }
        signal.throwIfAborted();
        if (terminal(run.status)) return;
        session.allowWrites(interactive);
        const target = () => page.locator(`[data-agent-id="${Number(a.elementId)}"]`);
        let output: unknown = "Action completed.";
        switch (action.tool) {
          case "navigate":
            if (run.mode === "live") await assertSafeUrl(String(a.url), run.config.allowedDomains);
            await page.goto(String(a.url), { waitUntil: "domcontentloaded" }); break;
          case "click": await target().click(); break;
          case "type": {
            const sensitive = await target().evaluate(el => /password|credit|card|cvv|cvc|ssn|one-time|cc-/i.test([el.getAttribute("type"), el.getAttribute("name"), el.getAttribute("autocomplete"), el.getAttribute("aria-label")].join(" ")));
            if (sensitive) throw new Error("Credential and payment fields are blocked in v1.");
            await target().fill(String(a.text)); if (a.submit) await target().press("Enter"); break;
          }
          case "select": await target().selectOption(String(a.option)); break;
          case "scroll": await page.mouse.wheel(0, Number(a.amount) * (a.direction === "up" ? -1 : 1)); break;
          case "go_back": await page.goBack({ waitUntil: "domcontentloaded" }); break;
          case "wait_for": await page.getByText(String(a.text), { exact: false }).first().waitFor({ timeout: Number(a.timeoutMs || 5000) }); break;
          case "extract":
            output = run.mode === "demo" ? await page.locator("article").evaluateAll(elements => elements.slice(0, 3).map(el => ({ title: el.querySelector("h2")?.textContent, price: el.querySelector("strong")?.textContent, rating: Number(el.querySelector(".rating")?.textContent?.match(/[\d.]+/)?.[0]) }))) : { requestedFields: a.fields, page: await snapshot(page) };
            break;
          case "ask_user": output = "User approved."; break;
          case "finish": run.result = a.result; output = a.result; break;
          case "screenshot": break;
        }
        session.allowWrites(false);
        signal.throwIfAborted();
        step.url = page.url(); step.title = await page.title();
        const dir = path.join(dataDir(), "screenshots", run.id);
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, `${index + 1}.jpg`), await page.screenshot({ type: "jpeg", quality: 65, timeout: 5000 }));
        signal.throwIfAborted();
        step.screenshotUrl = `/api/runs/${run.id}/screenshots/${index + 1}`;
        step.result = { success: true, output };
      } catch (error) {
        session.allowWrites(false);
        step.result = { success: false, error: error instanceof Error ? error.message.slice(0, 1000) : "Browser action failed." };
        if (signal.aborted || run.approvals.some(approval => approval.stepId === step.id && approval.decision !== "approved")) throw error;
      }
      step.durationMs = Date.now() - start;
      await saveRun(run, "step.result");
      signal.throwIfAborted();
      if (action.tool === "finish") {
        run.status = action.args.success ? "succeeded" : "failed";
        if (!action.args.success) run.failureReason = "The agent could not complete the task. See the final result.";
        return;
      }
      if (run.mode === "demo") await new Promise(resolve => setTimeout(resolve, 650));
    }
    throw new Error(`Step limit reached (${run.config.maxSteps}). Run stopped.`);
  } catch (error) {
    if (run.status !== "cancelled") {
      run.status = timedOut ? "timed_out" : "failed";
      run.failureReason = timedOut ? "Run exceeded its time budget." : error instanceof Error ? error.message : "Unexpected agent failure.";
    }
  } finally {
    clearTimeout(timer);
    for (const approval of run.approvals) if (approval.decision === "pending") approval.decision = "expired";
    await session?.browser.close().catch(() => {});
    run.finishedAt ??= new Date().toISOString();
    await saveRun(run, "run.finished");
  }
}
