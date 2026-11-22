import { readFile } from "node:fs/promises";
import path from "node:path";
import { dataDir, getRun } from "@/lib/store";
export const runtime = "nodejs";
export async function GET(_request: Request, context: { params: Promise<{ id: string; index: string }> }) {
  const { id, index } = await context.params;
  if (!/^[1-9]\d?(?:-before)?$/.test(index) || !await getRun(id)) return new Response(null, { status: 404 });
  try {
    const bytes = await readFile(path.join(dataDir(), "screenshots", id, `${index}.jpg`));
    return new Response(bytes, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
  } catch { return new Response(null, { status: 404 }); }
}
