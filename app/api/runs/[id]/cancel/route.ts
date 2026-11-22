import { getRun } from "@/lib/store";
import { cancelRun } from "@/lib/runner";
import { apiError, guardMutation } from "@/lib/http";
export const runtime = "nodejs";
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    guardMutation(request);
    const run = await getRun((await context.params).id);
    if (!run) return apiError(new Error("Run not found."), 404);
    await cancelRun(run); return Response.json(run);
  } catch (error) { return apiError(error); }
}
