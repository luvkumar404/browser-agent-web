import { getRun } from "@/lib/store";
import { terminal } from "@/lib/types";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!await getRun(id)) return Response.json({ error: "Run not found." }, { status: 404 });
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const stream = new ReadableStream({
    start(controller) {
      let revision = -1;
      const close = () => { if (closed) return; closed = true; clearTimeout(timer); controller.close(); };
      request.signal.addEventListener("abort", close, { once: true });
      const tick = async () => {
        if (closed) return;
        try {
          const run = await getRun(id);
          if (closed || !run) return;
          if (revision !== run.events.length) {
            revision = run.events.length;
            // Each revision carries a complete snapshot, so reconnects cannot miss a step.
            controller.enqueue(encoder.encode(`id: ${revision}\nevent: snapshot\ndata: ${JSON.stringify(run)}\n\n`));
          } else controller.enqueue(encoder.encode(": heartbeat\n\n"));
          if (terminal(run.status)) { request.signal.removeEventListener("abort", close); close(); }
          else timer = setTimeout(tick, 500);
        } catch { close(); }
      };
      void tick();
    },
    cancel() { closed = true; clearTimeout(timer); },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" } });
}
