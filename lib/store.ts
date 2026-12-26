import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Run } from "./types";
import { terminal } from "./types";
import { checkLimits, type LimitKeys } from "./run-limits";

export const dataDir = () => path.resolve(/*turbopackIgnore: true*/ process.env.BROWSER_DATA_DIR || ".data");
const globals = globalThis as typeof globalThis & { browserStore?: { runs: Map<string, Run>; ready?: Promise<void>; writes: Map<string, Promise<void>> }; browserLimitKeys?: Map<string, LimitKeys> };
const limitKeys = globals.browserLimitKeys ??= new Map<string, LimitKeys>();
const state: NonNullable<typeof globals.browserStore> = globals.browserStore ??= { runs: new Map<string, Run>(), writes: new Map<string, Promise<void>>() };
export const validId = (id: string) => /^[0-9a-f-]{36}$/.test(id);
export async function initialize() {
  state.ready ??= (async () => {
    await mkdir(path.join(dataDir(), "runs"), { recursive: true });
    for (const name of await readdir(path.join(dataDir(), "runs"))) {
      if (!name.endsWith(".json")) continue;
      const { _limits, ...run }: Run & { _limits?: LimitKeys } = JSON.parse(await readFile(path.join(dataDir(), "runs", name), "utf8"));
      if (_limits) limitKeys.set(run.id, _limits);
      if (!terminal(run.status)) {
        run.status = "failed"; run.failureReason = "The local server restarted during this run. Start a new run to try again.";
        run.finishedAt = new Date().toISOString();
        for (const approval of run.approvals) if (approval.decision === "pending") approval.decision = "expired";
        await persist(run);
      }
      state.runs.set(run.id, run);
    }
  })();
  await state.ready;
}
async function persist(run: Run) {
  // Keep quota keys in the atomic disk record, never on the public run object.
  const contents = JSON.stringify({ ...run, _limits: limitKeys.get(run.id) });
  const previous = state.writes.get(run.id) || Promise.resolve();
  const write = previous.catch(() => {}).then(async () => {
    const file = path.join(dataDir(), "runs", `${run.id}.json`);
    await writeFile(`${file}.tmp`, contents);
    await rename(`${file}.tmp`, file);
  });
  state.writes.set(run.id, write);
  try { await write; } finally { if (state.writes.get(run.id) === write) state.writes.delete(run.id); }
}
export async function saveRun(run: Run, type: string) {
  run.events.push({ id: run.events.length + 1, type, at: new Date().toISOString() });
  state.runs.set(run.id, run);
  await persist(run);
}
export async function admitRun(run: Run, caller: LimitKeys) {
  await initialize();
  // No await between checking quotas and saveRun inserting into state.runs.
  // A concurrent request sees the reservation even while disk I/O is pending.
  checkLimits(state.runs.values(), limitKeys, caller, Date.now());
  limitKeys.set(run.id, caller);
  try { await saveRun(run, "run.queued"); }
  catch (error) {
    state.runs.delete(run.id);
    limitKeys.delete(run.id);
    throw error;
  }
}
export async function getRun(id: string) { await initialize(); if (!validId(id)) return undefined; await state.writes.get(id); return state.runs.get(id); }
export async function listRuns() { await initialize(); return [...state.runs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)); }
