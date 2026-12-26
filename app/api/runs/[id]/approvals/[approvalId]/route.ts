import { getRun } from "@/lib/store";
import { decideApproval } from "@/lib/runner";
import { apiError, readJson } from "@/lib/http";
export const runtime = "nodejs";
export async function POST(request: Request, context: { params: Promise<{ id: string; approvalId: string }> }) {
  try {
    const body = await readJson(request);
    if (!["approved", "rejected"].includes(body.decision)) throw new Error("Decision must be approved or rejected.");
    const { id, approvalId } = await context.params;
    const run = await getRun(id); if (!run) return apiError(new Error("Run not found."), 404);
    await decideApproval(run, approvalId, body.decision, body.answer); return Response.json(run);
  } catch (error) { return apiError(error, 409); }
}
