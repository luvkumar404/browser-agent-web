import { randomUUID } from "node:crypto";
import { createRunSchema } from "@/lib/validation";
import { listRuns, saveRun } from "@/lib/store";
import { enqueue } from "@/lib/runner";
import { DEMO_TASK, terminal, type Run } from "@/lib/types";
import { apiError, readJson } from "@/lib/http";
import { validateUrl } from "@/lib/safety";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  return Response.json((await listRuns()).map(run => ({ ...run, stepCount: run.steps.length, events: [], steps: [] })), { headers: { "Cache-Control": "no-store" } });
}
export async function POST(request: Request) {
  try {
    const input = createRunSchema.parse(await readJson(request));
    if (input.mode === "live" && !process.env.GEMINI_API_KEY) return apiError(new Error("Add GEMINI_API_KEY to .env.local and restart the server, or try the guided demo."), 503);
    if (input.startUrl && input.mode === "live") validateUrl(input.startUrl, input.config.allowedDomains);
    if (input.mode === "demo" && input.task !== DEMO_TASK) throw new Error("The guided demo supports the sample catalog task. Choose Live agent for your own tasks.");
    const runs = await listRuns();
    if (runs.filter(r => !terminal(r.status)).length >= 10) return apiError(new Error("The local queue is full. Wait for a run to finish."), 429);
    if (runs.filter(r => Date.now() - Date.parse(r.createdAt) < 86400000).length >= 50) return apiError(new Error("The local daily limit of 50 runs has been reached."), 429);
    const run: Run = { ...input, id: randomUUID(), status: "queued", steps: [], approvals: [], events: [], tokensIn: 0, tokensOut: 0, createdAt: new Date().toISOString() };
    await saveRun(run, "run.queued"); enqueue(run.id);
    return Response.json(run, { status: 201 });
  } catch (error) { return apiError(error); }
}
