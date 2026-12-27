import { randomUUID } from "node:crypto";
import { navigate, observe, observedTarget, openBrowser, snapshot, waitForCondition } from "./browser";
import { demoAction } from "./demo";
import { decide, extractData, ModelError, ModelTimeoutError } from "./model";
import { Evidence, evidencePolicy } from "./evidence";
import { actionSignature, approvalReason, failureCode, pageProblem, RunError } from "./reliability";
import * as local from "./store";
import { terminal, type Approval, type Run, type Step } from "./types";
import { answerSchema, parseAction } from "./validation";

type Hooks = {
  onStep?: (step: Step) => void;
  onPrompt?: (approval: Approval) => void;
  onPage?: (page: import("playwright").Page) => Promise<void>;
};
export type Storage = {
  saveRun: (run: Run, type: string) => Promise<void>;
  screenshot: (id: string, index: string, image: Buffer, signal: AbortSignal) => Promise<void>;
};
type Control = Hooks & { abort: AbortController; close?: () => Promise<void>; storage: Storage };
const active = new Map<string, Control>();
const waiting: Array<() => void> = [];

// Reserve a slot synchronously and release it only after Chromium has closed.
export function enqueue(run: Run, storage: Storage = local) {
  return new Promise<void>((resolve, reject) => {
    waiting.push(() => { void runNow(run, {}, storage).then(resolve, reject); });
    pump();
  });
}
function pump() {
  while (active.size < 2 && waiting.length) waiting.shift()!();
}
export async function runNow(run: Run, hooks: Hooks = {}, storage: Storage = local) {
  const control = { abort: new AbortController(), ...hooks, storage };
  active.set(run.id, control);
  try { await execute(run, control); }
  finally { active.delete(run.id); pump(); }
}

export async function cancelRun(run: Run, storage: Storage = local, interrupted = false) {
  if (terminal(run.status)) return;
  run.status = interrupted ? "failed" : "cancelled";
  if (interrupted) run.failureReason = "The server stopped during this run. Start a new run to try again.";
  run.finishedAt = new Date().toISOString();
  for (const approval of run.approvals) if (approval.decision === "pending") approval.decision = "expired";
  const control = active.get(run.id);
  control?.abort.abort();
  await Promise.all([storage.saveRun(run, "run.finished"), control?.close?.()]);
}
export async function decideApproval(run: Run, approvalId: string, decision: "approved" | "rejected", answer?: unknown, storage: Storage = local) {
  const approval = run.approvals.find(a => a.id === approvalId);
  if (!approval || approval.decision !== "pending" || run.status !== "awaiting_approval") throw new Error("This approval is no longer pending.");
  if (Date.now() >= Date.parse(approval.expiresAt)) throw new Error("This approval has expired.");
  if (approval.kind === "clarification" && decision === "approved") {
    const reply = answerSchema.safeParse(answer);
    if (!reply.success) throw new Error("Provide a reply of 1 to 1000 characters.");
    approval.answer = reply.data;
  } else if (answer !== undefined) {
    throw new Error("Only clarification questions accept text replies.");
  }
  approval.decision = decision;
  await storage.saveRun(run, "approval.decided");
}
async function approve(run: Run, step: Step, control: Control, label: string) {
  const { saveRun } = control.storage;
  const signal = control.abort.signal;
  const timeout = run.config.approvalTimeoutMs ?? 60000;
  const approval: Approval = {
    kind: step.action.tool === "ask_user" && step.action.args.kind === "clarification" ? "clarification" : "approval",
    id: randomUUID(), stepId: step.id,
    prompt: step.action.tool === "ask_user" ? String(step.action.args.question)
      : `Allow ${step.action.tool} on ${step.url}? ${approvalReason(step.action, label)} ${step.summary}`,
    decision: "pending",
    expiresAt: new Date(Math.min(Date.now() + timeout, Date.parse(run.startedAt!) + run.config.timeoutMs)).toISOString(),
  };
  run.approvals.push(approval); run.status = "awaiting_approval";
  await saveRun(run, "approval.requested");
  signal.throwIfAborted();
  control.onPrompt?.(approval);
  const entry = approval;
  while (entry.decision === "pending") {
    signal.throwIfAborted();
    if (Date.now() >= Date.parse(entry.expiresAt)) { entry.decision = "expired"; throw new RunError("approval", "Approval expired. No action was taken."); }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  signal.throwIfAborted();
  if (entry.decision !== "approved") throw new RunError("approval", "The action was rejected. No action was taken.");
  run.status = "running"; await saveRun(run, "run.resumed");
  return entry.answer;
}

async function execute(run: Run, control: Control) {
  if (terminal(run.status)) return;
  const { id } = run;
  const { saveRun, screenshot } = control.storage;
  const signal = control.abort.signal;
  let timedOut = false;
  let diagnostic: string | undefined;
  const timer = setTimeout(() => { timedOut = true; control.abort.abort(); void control.close?.(); }, run.config.timeoutMs);
  let session: Awaited<ReturnType<typeof openBrowser>> | undefined;
  try {
    run.status = "running"; run.startedAt = new Date().toISOString(); await saveRun(run, "run.started");
    signal.throwIfAborted();
    session = await openBrowser(run);
    control.close = () => session!.browser.close().catch(() => {});
    signal.throwIfAborted();
    const { page } = session;
    await control.onPage?.(page);
    if (run.mode === "live" && run.startUrl) {
      await navigate(page, run.startUrl, run.config.allowedDomains, signal);
    }
    const evidence = new Evidence(run);
    const policy = evidencePolicy(run.task);
    let rejectedAnswers = 0;
    const signatures: string[] = [];
    let requestedImage: Buffer | undefined;
    for (let index = 0; index < run.config.maxSteps; index++) {
      signal.throwIfAborted();
      const observation = await observe(page, session.status, signal, run.mode === "live" && policy.kind === "price");
      signal.throwIfAborted();
      if (run.mode === "live") evidence.observe(observation);
      const action = parseAction(run.mode === "demo" ? demoAction(index, observation.elements, run.steps.find(s => s.action.tool === "extract")?.result?.output) : await decide(run, { ...observation, previousSources: evidence.snippets() }, signal, requestedImage));
      requestedImage = undefined;
      signal.throwIfAborted();
      const signature = actionSignature(action, observation);
      signatures.push(signature);
      if (signatures.slice(-5).filter(s => s === signature).length >= 3) throw new RunError("loop", "Loop detected: the same action was attempted three times. Run stopped.");
      const start = Date.now();
      const step: Step = { id: randomUUID(), index: index + 1, summary: action.summary, action, durationMs: 0, createdAt: new Date().toISOString(), url: observation.url, title: observation.title };
      if (observation.issue && observation.issue !== "initial") step.pageIssue = observation.issue;
      if (observation.retries) step.observationRetries = observation.retries;
      run.steps.push(step); await saveRun(run, "step.action");
      signal.throwIfAborted();
      control.onStep?.(step);
      let accepted: ReturnType<Evidence["verify"]> | undefined;
      try {
        const a = action.args;
        const ids = new Set(observation.elements.map(el => el.id));
        const target = () => observedTarget(page, ids, Number(a.elementId));
        let answer: string | undefined;
        const interactive = ["click", "type", "select"].includes(action.tool);
        if (observation.issue === "blocked" && (interactive || action.tool === "extract")) {
          throw new RunError("blocked", "Access challenge detected. Choose another source or report failure.");
        }
        if (action.tool === "extract" && observation.issue) {
          if (observation.issue === "http_error") throw new RunError("navigation", "This page returned an HTTP error. Choose another source.");
          throw new RunError("blank", "This page has no usable text. Wait for content or open a different source.");
        }
        if (interactive && !ids.has(Number(a.elementId))) throw new Error("Choose an element ID from the current observation.");
        if ((run.mode === "live" && interactive) || action.tool === "ask_user" || (run.mode === "demo" && action.tool === "click")) {
          const before = await page.screenshot({ type: "jpeg", quality: 65, timeout: 5000 });
          await screenshot(id, `${index + 1}-before`, before, signal);
          signal.throwIfAborted();
          step.screenshotUrl = `/api/runs/${run.id}/screenshots/${index + 1}-before`;
          await saveRun(run, "step.screenshot");
          signal.throwIfAborted();
          answer = await approve(run, step, control, observation.elements.find(el => el.id === a.elementId)?.name ?? "");
        }
        signal.throwIfAborted();
        if (terminal(run.status)) return;
        if (interactive) {
          // A shop can replace a control or turn it into a different action
          // while approval is pending, without changing the URL.
          const current = await snapshot(page);
          const original = observation.elements.find(el => el.id === a.elementId);
          const next = current.elements.find(el => el.id === a.elementId);
          if (current.url !== observation.url || !next || next.disabled ||
              JSON.stringify(original) !== JSON.stringify(next)) {
            throw new RunError("navigation", "The control changed before the action. Nothing was executed. Choose a current element and request fresh approval.");
          }
          if (pageProblem(current, session.status()) === "blocked") throw new RunError("blocked", "Access challenge detected. Choose another source.");
          signal.throwIfAborted();
        }
        session.allowWrites(interactive);
        let output: unknown = "Action completed.";
        switch (action.tool) {
          case "navigate":
            if (run.mode === "live") {
              await navigate(page, String(a.url), run.config.allowedDomains, signal, () => { step.attempts = 2; });
            } else await page.goto(String(a.url), { waitUntil: "domcontentloaded" });
            break;
          case "click": await target().click(); break;
          case "type": {
            const sensitive = await target().evaluate(el => /password|credit|card|cvv|cvc|ssn|one-time|cc-/i.test([el.getAttribute("type"), el.getAttribute("name"), el.getAttribute("autocomplete"), el.getAttribute("aria-label")].join(" ")));
            if (sensitive) throw new Error("Credential and payment fields are blocked in v1.");
            await target().fill(String(a.text)); if (a.submit) await target().press("Enter"); break;
          }
          case "select": {
            const option = String(a.option);
            const labels = observation.elements.find(el => el.id === a.elementId)?.options;
            await target().selectOption(labels?.includes(option) ? { label: option } : { value: option });
            break;
          }
          case "scroll": await page.mouse.wheel(0, Number(a.amount) * (a.direction === "up" ? -1 : 1)); break;
          case "go_back": await page.goBack({ waitUntil: "domcontentloaded" }); break;
          case "wait_for": await waitForCondition(page, a, ids); break;
          case "extract":
            if (run.mode === "demo") {
              output = await page.locator("article").evaluateAll(elements => elements.slice(0, 3).map(el => ({
                title: el.querySelector("h2")?.textContent, price: el.querySelector("strong")?.textContent,
                rating: Number(el.querySelector(".rating")?.textContent?.match(/[\d.]+/)?.[0]),
              })));
            } else if (a.schema) {
              output = await extractData(run, observation, a.schema, signal);
            } else {
              output = { requestedFields: a.fields, page: observation };
            }
            break;
          case "ask_user": output = answer === undefined ? "User approved." : { answer }; break;
          case "finish":
            if (a.success && run.mode === "live") accepted = evidence.verify(a.result, a.sources);
            output = accepted ? accepted.result : a.result;
            break;
          case "screenshot": break;
        }
        session.allowWrites(false);
        signal.throwIfAborted();
        step.url = page.url(); step.title = await page.title();
        const share = run.mode === "live" && run.config.vision && action.tool === "screenshot";
        const image = await page.screenshot({
          type: "jpeg", quality: 65, timeout: 5000,
          mask: share ? [page.locator("input, textarea, select, [contenteditable], iframe")] : [],
        });
        await screenshot(id, String(index + 1), image, signal);
        if (share) requestedImage = image;
        signal.throwIfAborted();
        step.screenshotUrl = `/api/runs/${run.id}/screenshots/${index + 1}`;
        step.result = { success: true, output };
      } catch (error) {
        session.allowWrites(false);
        step.result = { success: false, code: failureCode(error), error: error instanceof Error ? error.message.slice(0, 1000) : "Browser action failed." };
        if (error instanceof ModelError || (error instanceof RunError && ["budget", "storage"].includes(error.code)) || signal.aborted || run.approvals.some(approval => approval.stepId === step.id && approval.decision !== "approved")) throw error;
      }
      step.durationMs = Date.now() - start;
      await saveRun(run, "step.result");
      signal.throwIfAborted();
      if (action.tool === "finish") {
        if (!step.result.success) {
          // A rejected answer is feedback for the next decision, never a successful run.
          if (++rejectedAnswers >= 2 || index + 1 === run.config.maxSteps) {
            if (step.result.code !== "unverified") throw new RunError("browser", "Could not record the final step.");
            throw new RunError("unverified", step.result.error ?? "The result could not be verified.");
          }
          continue;
        }
        if (!action.args.success) {
          if (run.mode === "live" && policy.kind !== "ordinary") {
            throw new RunError("unverified", "The agent could not verify the requested information from accessible sources.");
          }
          run.result = action.args.result;
          throw new RunError("agent", "The agent could not complete the task. See the final result.");
        }
        run.result = step.result.output;
        run.sources = accepted?.sources;
        run.status = "succeeded";
        return;
      }
      if (run.mode === "demo") await new Promise(resolve => setTimeout(resolve, 650));
    }
    throw new RunError("step_limit", `Step limit reached (${run.config.maxSteps}). Run stopped.`);
  } catch (error) {
    if (!terminal(run.status)) {
      run.status = timedOut || error instanceof ModelTimeoutError ? "timed_out" : "failed";
      run.failureCode = run.status === "timed_out" ? "timeout" : failureCode(error);
      run.failureReason = timedOut ? "Run exceeded its time budget." : error instanceof Error ? error.message : "Unexpected agent failure.";
      // Browser exceptions can contain page text, URLs or form values.
      if (!timedOut && !(error instanceof ModelError || error instanceof RunError)) {
        diagnostic = error instanceof Error ? error.name : "Unknown error";
      }
    }
  } finally {
    clearTimeout(timer);
    for (const approval of run.approvals) if (approval.decision === "pending") approval.decision = "expired";
    await session?.browser.close().catch(() => {});
    run.finishedAt ??= new Date().toISOString();
    if (run.failureReason) {
      console.error("run.failed", { id, status: run.status, steps: run.steps.length, reason: diagnostic ?? run.failureReason });
    }
    if (run.events.at(-1)?.type !== "run.finished") await saveRun(run, "run.finished");
  }
}
