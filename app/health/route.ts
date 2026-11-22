import { initialize } from "@/lib/store";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    await initialize();
    return Response.json({ status: "ok", execution: "local", modelConfigured: Boolean(process.env.GEMINI_API_KEY), model: process.env.GEMINI_MODEL || "gemini-2.5-flash" });
  } catch { return Response.json({ status: "unavailable" }, { status: 503 }); }
}
