export function guardMutation(request: Request) {
  const origin = request.headers.get("origin");
  // Next.js can normalize the internal URL hostname. The incoming Host is the
  // browser-visible authority; do not trust forwarded host headers here.
  const authority = request.headers.get("host") || new URL(request.url).host;
  const expectedOrigin = `${new URL(request.url).protocol}//${authority}`;
  if (origin && origin !== expectedOrigin) throw new Error("Cross-origin requests are blocked.");
  if (Number(request.headers.get("content-length") || 0) > 16000) throw new Error("Request is too large.");
}
export async function readJson(request: Request) {
  guardMutation(request);
  const reader = request.body?.getReader();
  if (!reader) throw new Error("A JSON body is required.");
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const { done, value } = await reader.read(); if (done) break;
    size += value.length; if (size > 16000) { await reader.cancel(); throw new Error("Request is too large."); }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}
export function apiError(error: unknown, status = 400) {
  return Response.json({ error: error instanceof Error ? error.message : "Request failed." }, { status });
}
