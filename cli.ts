import { loadEnvConfig } from "@next/env";
import path from "node:path";
import { createInterface } from "node:readline";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { createRun } from "./lib/create-run";
import { cancelRun, decideApproval, runNow } from "./lib/runner";
import { dataDir, initialize, saveRun } from "./lib/store";
import { DEMO_TASK, terminal, type Approval, type Run } from "./lib/types";

const help = `Usage
  npm run agent -- --demo
  npm run agent -- "Read example.com and return its title" --url https://example.com

Options
  --url URL            Starting page for a live run
  --allow HOST         Exact allowed domain, repeatable
  --max-steps N        Step limit (1–50, default 25)
  --approval-ms N      Approval or reply limit (5000–300000, default 60000)
  --timeout-ms N       Run time limit (10000–300000)
  --token-budget N     Token budget (2000–100000)
  --vision             Allow requested screenshots to be sent to Gemini
  --demo               Run the offline book catalog without a model key
  --help               Show this help

Approvals require an explicit yes. Ctrl+C cancels. Use npm run --silent agent
for JSON on stdout. Progress and questions go to stderr.`;

const log = (message: string) => console.error(stripVTControlCharacters(message));

async function follow(run: Run) {
  let input: ReturnType<typeof createInterface> | undefined;
  let waiting = false;
  const cancel = () => { void cancelRun(run); };
  function prompt(request: Approval) {
    const clarification = request.kind === "clarification";
    const action = run.steps.find(step => step.id === request.stepId)?.action;
    log(JSON.stringify({ prompt: request.prompt, action }));
    if (process.stdin.readableEnded) return cancel();
    if (!input) {
      input = createInterface({ input: process.stdin, output: process.stderr, terminal: !!process.stdin.isTTY });
      input.on("SIGINT", cancel);
      input.on("close", () => { if (waiting) cancel(); });
    }
    waiting = true;
    input.question(clarification ? "Reply without private information (blank cancels): " : "Approve? [y/N] ", line => {
      waiting = false;
      if (terminal(run.status)) return;
      const reply = line.trim();
      const approved = clarification ? !!reply : /^(y|yes)$/i.test(reply);
      void decideApproval(run, request.id, approved ? "approved" : "rejected",
        clarification && approved ? reply : undefined).catch(error => {
        log(error.message);
        if (request.decision === "pending" && Date.now() < Date.parse(request.expiresAt)) prompt(request);
      });
    });
  }
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  try {
    await runNow(run.id, {
      onStep: step => log(`[${step.index}/${run.config.maxSteps}] ${step.action.tool} — ${JSON.stringify(step.summary)}`),
      onPrompt: prompt,
    });
  } finally {
    waiting = false;
    input?.close();
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      demo: { type: "boolean" }, vision: { type: "boolean" }, help: { type: "boolean", short: "h" },
      url: { type: "string" }, allow: { type: "string", multiple: true },
      "max-steps": { type: "string" }, "approval-ms": { type: "string" }, "timeout-ms": { type: "string" }, "token-budget": { type: "string" },
    },
  });
  if (values.help) return console.log(help);
  if (values.demo && (positionals.length || values.url)) throw new Error("The demo has a fixed task and URL.");
  if (!values.demo && !positionals.length) throw new Error(help);
  loadEnvConfig(process.cwd(), true);
  const run = createRun({
    mode: values.demo ? "demo" : "live", task: values.demo ? DEMO_TASK : positionals.join(" "), startUrl: values.url,
    config: {
      allowedDomains: values.allow, vision: values.vision,
      maxSteps: values["max-steps"] === undefined ? undefined : Number(values["max-steps"]),
      approvalTimeoutMs: values["approval-ms"] === undefined ? undefined : Number(values["approval-ms"]),
      timeoutMs: values["timeout-ms"] === undefined ? undefined : Number(values["timeout-ms"]),
      tokenBudget: values["token-budget"] === undefined ? undefined : Number(values["token-budget"]),
    },
  });
  if (run.mode === "live" && !process.env.GEMINI_API_KEY) throw new Error("Set GEMINI_API_KEY for live runs or use --demo.");
  // The store recovers interrupted jobs at startup. Never open another process's active store.
  process.env.BROWSER_DATA_DIR = path.join(dataDir(), "cli", run.id);
  await initialize();
  await saveRun(run, "run.queued");
  log(`Run records: ${dataDir()}`);
  await follow(run);
  console.log(JSON.stringify({ id: run.id, status: run.status, result: run.result, sources: run.sources, error: run.failureReason, failureCode: run.failureCode,
    steps: run.steps.length, tokensIn: run.tokensIn, tokensOut: run.tokensOut }, null, 2));
  if (run.status !== "succeeded") process.exitCode = run.status === "cancelled" ? 130 : 1;
}

main().catch(error => {
  log(error instanceof Error ? error.message : "Agent failed.");
  process.exitCode = 1;
});
