import { createRun } from "@/lib/create-run";
import { admitRun, listRuns } from "@/lib/store";
import { enqueue } from "@/lib/runner";
import { AdmissionError, runIdentity } from "@/lib/run-limits";
import { apiError, readJson } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  return Response.json((await listRuns()).map(run => ({ ...run, stepCount: run.steps.length, events: [], steps: [] })), { headers: { "Cache-Control": "no-store" } });
}
export async function POST(request: Request) {
  try {
    const caller = runIdentity(request.headers);
    const run = createRun(await readJson(request));
    if (run.mode === "live" && !process.env.GEMINI_API_KEY) return apiError(new Error("Add GEMINI_API_KEY to .env.local and restart the server, or try the guided demo."), 503);
    await admitRun(run, caller);
    enqueue(run.id);
    return Response.json(run, { status: 201 });
  } catch (error) {
    if (!(error instanceof AdmissionError)) return apiError(error);
    const response = apiError(error, error.status);
    if (error.retryAfter) response.headers.set("Retry-After", String(error.retryAfter));
    return response;
  }
}
