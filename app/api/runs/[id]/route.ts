import { getRun } from "@/lib/store";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const run = await getRun((await context.params).id);
  return run ? Response.json(run, { headers: { "Cache-Control": "no-store" } }) : Response.json({ error: "Run not found." }, { status: 404 });
}
