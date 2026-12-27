// Offline CLI, benchmark and browser-test storage only.
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Run } from "./types";

export const dataDir = () => path.resolve(process.env.BROWSER_DATA_DIR || ".data");
const runs = new Map<string, Run>();
const writes = new Map<string, Promise<void>>();

export async function initialize() {
  await mkdir(path.join(dataDir(), "runs"), { recursive: true });
}
export async function saveRun(run: Run, type: string) {
  run.events.push({ id: run.events.length + 1, type, at: new Date().toISOString() });
  runs.set(run.id, run);
  const contents = JSON.stringify(run);
  const previous = writes.get(run.id) || Promise.resolve();
  const write = previous.catch(() => {}).then(async () => {
    const file = path.join(dataDir(), "runs", run.id + ".json");
    await writeFile(file + ".tmp", contents);
    await rename(file + ".tmp", file);
  });
  writes.set(run.id, write);
  try { await write; } finally { if (writes.get(run.id) === write) writes.delete(run.id); }
}
export async function getRun(id: string) {
  await writes.get(id);
  return runs.get(id);
}
export async function screenshot(id: string, index: string, image: Buffer, signal: AbortSignal) {
  const dir = path.join(dataDir(), "screenshots", id);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, index + ".jpg"), image, { signal });
}
