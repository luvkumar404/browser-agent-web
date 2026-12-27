import { createHash } from "node:crypto";
import ipaddr from "ipaddr.js";

export class AdmissionError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfter?: number) {
    super(message);
  }
}

export function addressHash(ip: string) {
  return createHash("sha256").update(ipaddr.process(ip).toString()).digest("hex");
}
function limit(value: string | undefined, fallback: number) {
  if (!value) return fallback;
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new AdmissionError("Invalid run limit configuration.", 503);
  }
  return Number(value);
}

export const day = 86_400_000;
type Entry = { userId: string; ipHash: string; createdAt: Date };
export function checkLimits(runs: Entry[], outstanding: number, caller: Entry) {
  const now = caller.createdAt.getTime();
  function check(rows: Entry[], max: number, period: number, scope: string) {
    const times = rows.map(r => r.createdAt.getTime()).filter(t => t > now - period);
    if (times.length < max) return;
    const reset = times.sort((a, b) => b - a)[max - 1] + period;
    throw new AdmissionError(`${scope} limit of ${max} runs reached.`, 429, Math.ceil((reset - now) / 1000));
  }
  check(runs.filter(r => r.ipHash === caller.ipHash), limit(process.env.BROWSER_IP_MINUTE_LIMIT, 10), 60_000, "Per-IP minute");
  check(runs.filter(r => r.userId === caller.userId), limit(process.env.BROWSER_USER_DAILY_LIMIT, 20), day, "Per-user daily");
  check(runs, 50, day, "Workspace daily");
  if (outstanding >= 10) throw new AdmissionError("The queue is full. Wait for a run to finish.", 429, 1);
}
