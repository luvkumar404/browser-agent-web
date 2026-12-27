import { createRun } from "../lib/create-run";
import { AdmissionError } from "../lib/run-limits";
import type { Jobs } from "./jobs";

type CheckAccount = (userId: string) => Promise<boolean>;

export async function dispatchDue(jobs: Jobs, checkAccount: CheckAccount) {
  const db = jobs.db.client;
  const due = await db.template.findMany({
    where: { nextAt: { lte: new Date() } }, orderBy: { nextAt: "asc" }, take: 20,
  });
  for (const task of due) {
    try {
      if (!await checkAccount(task.userId)) throw new AdmissionError("Account unavailable.", 403);
      const run = createRun(task.input);
      if (run.mode === "live" && !process.env.GEMINI_API_KEY) throw new AdmissionError("Live mode is unavailable.", 503);
      run.templateName = task.name;
      await jobs.start(task.userId, "", run, task);
    } catch (error) {
      // Do not loop on rejected jobs or silently bill the user for retries.
      const lastError = error instanceof AdmissionError ? error.message : "Could not start this task.";
      await db.template.updateMany({
        where: { id: task.id, updatedAt: task.updatedAt, nextAt: task.nextAt },
        data: { nextAt: null, lastError },
      });
    }
  }
}

export async function purgeMedia(jobs: Jobs) {
  const db = jobs.db.client;
  const pending = await db.run.findMany({
    where: { purgePending: true }, select: { id: true }, take: 20, orderBy: { deletedAt: "asc" },
  });
  for (const { id } of pending) {
    try {
      await jobs.media.remove(id);
      await db.run.update({ where: { id }, data: { purgePending: false } });
    } catch { console.error("screenshot.cleanup_failed", { id }); }
  }
}

export function startScheduler(jobs: Jobs, checkAccount: CheckAccount) {
  function poll(action: (jobs: Jobs) => Promise<void>, ms: number) {
    let current: Promise<void> | undefined;
    function tick() {
      current ??= action(jobs).catch(() => console.error("scheduler.failed", action.name))
        .finally(() => { current = undefined; });
    }
    tick();
    const timer = setInterval(tick, ms);
    return () => { clearInterval(timer); return current; };
  }
  const stopRuns = poll(jobs => dispatchDue(jobs, checkAccount), 15000);
  const stopPurge = poll(purgeMedia, 60000);
  return () => Promise.all([stopRuns(), stopPurge()]);
}
