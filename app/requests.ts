import { createParser } from "eventsource-parser";
import { terminal, type Run } from "@/lib/types";

type Token = (options?: { skipCache: boolean }) => Promise<string | null>;

async function authorized(getToken: Token, url: string, init: RequestInit) {
  for (const skipCache of [false, true]) {
    const token = await getToken({ skipCache });
    if (!token) break;
    const headers = new Headers(init.headers);
    headers.set("Authorization", "Bearer " + token);
    const response = await fetch(url, { ...init, headers, cache: "no-store", redirect: "error" });
    if (response.status !== 401) return response;
    await response.body?.cancel();
  }
  throw new Error("Sign in again to access your runs.");
}

export async function requestJson<T>(getToken: Token, url: string, body?: unknown): Promise<T> {
  const response = await authorized(getToken, url, body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || "Request failed.");
  return value;
}

// EventSource cannot set Authorization. Every reconnect gets a current Clerk
// token, and the server always starts with the latest committed revision.
export function subscribe(getToken: Token, id: string, snapshot: (run: Run) => void, connected: (ok: boolean) => void) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout>;
  let delay = 1000;
  async function open() {
    try {
      const response = await authorized(getToken, `/api/runs/${id}/events`, {
        signal, headers: { Accept: "text/event-stream" },
      });
      if (!response.ok || !response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) {
        throw new Error("Stream unavailable");
      }
      const parser = createParser({ onEvent(event) {
        if (signal.aborted || event.event !== "snapshot") return;
        const run: Run = JSON.parse(event.data);
        if (run.id !== id) return;
        delay = 1000;
        connected(true);
        snapshot(run);
        if (terminal(run.status)) controller.abort();
      } });
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      try {
        while (!signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          parser.feed(value);
        }
      } finally { await reader.cancel(); }
    } catch {
      if (!signal.aborted) connected(false);
    }
    if (!signal.aborted) {
      timer = setTimeout(open, delay);
      delay = Math.min(10000, delay * 2);
    }
  }
  void open();
  return () => { controller.abort(); clearTimeout(timer); };
}

export type Api = <T>(url: string, body?: unknown) => Promise<T>;
