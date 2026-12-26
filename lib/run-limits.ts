import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { terminal, type Run } from "./types";

export type LimitKeys = { user: string; ip: string };
const day = 86_400_000;
const hash = (value: string) => createHash("sha256").update(value).digest();

export class AdmissionError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfter?: number) {
    super(message);
  }
}

// Next's Web Request has no peer address. In local mode all callers share
// one identity. Service mode requires an authenticated, header-rewriting proxy.
export function runIdentity(headers: Headers): LimitKeys {
  const secret = process.env.BROWSER_PROXY_SECRET;
  let user = "local", ip = "127.0.0.1";
  if (secret) {
    if (secret.length < 32) throw new AdmissionError("Invalid proxy configuration.", 503);
    const supplied = headers.get("x-browser-proxy-secret") ?? "";
    if (!timingSafeEqual(hash(secret), hash(supplied))) throw new AdmissionError("Trusted proxy required.", 403);
    user = headers.get("x-authenticated-user") ?? "";
    ip = headers.get("x-real-ip") ?? "";
    if (!/^[A-Za-z0-9_.:@|-]{1,160}$/.test(user) || !isIP(ip) || ip.includes("%")) {
      throw new AdmissionError("A single authenticated user and client IP are required.", 400);
    }
    ip = ipaddr.process(ip).toString();
  }
  return { user: hash("user:" + user).toString("hex"), ip: hash("ip:" + ip).toString("hex") };
}

function limit(value: string | undefined, fallback: number) {
  if (!value) return fallback;
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new AdmissionError("Invalid run limit configuration.", 503);
  }
  return Number(value);
}

export function checkLimits(runs: Iterable<Run>, keys: Map<string, LimitKeys>, caller: LimitKeys, now: number) {
  const workspace: number[] = [], user: number[] = [], ip: number[] = [];
  let outstanding = 0;
  for (const run of runs) {
    if (!terminal(run.status)) outstanding++;
    const created = Date.parse(run.createdAt);
    if (created <= now - day) continue;
    workspace.push(created);
    const identity = keys.get(run.id);
    if (identity?.user === caller.user) user.push(created);
    if (identity?.ip === caller.ip && created > now - 60_000) ip.push(created);
  }

  function check(times: number[], max: number, period: number, scope: string) {
    if (times.length < max) return;
    const reset = times.sort((a, b) => b - a)[max - 1] + period;
    throw new AdmissionError(`${scope} limit of ${max} runs reached.`, 429, Math.ceil((reset - now) / 1000));
  }
  check(ip, limit(process.env.BROWSER_IP_MINUTE_LIMIT, 10), 60_000, "Per-IP minute");
  check(user, limit(process.env.BROWSER_USER_DAILY_LIMIT, process.env.BROWSER_PROXY_SECRET ? 20 : 50), day, "Per-user daily");
  check(workspace, 50, day, "Workspace daily");
  if (outstanding >= 10) throw new AdmissionError("The local queue is full. Wait for a run to finish.", 429, 1);
}
