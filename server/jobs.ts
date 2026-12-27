import type { Template } from "@prisma/client";
import type { Response } from "express";
import { cancelRun, enqueue, type Storage } from "../lib/runner";
import { RunError } from "../lib/reliability";
import { terminal, type Run } from "../lib/types";
import { Database, record } from "./database";
import type { Screenshots } from "./media";

// Only queued/running jobs need a mutable reference for approval and abort.
// All readers (including SSE) receive committed snapshots.
export class Job {
  readonly storage: Storage;
  readonly subscribers = new Set<(snapshot: Run) => void>();
  latest: Run;
  done = Promise.resolve();
  private writes = Promise.resolve();

  constructor(readonly userId: string, readonly run: Run, db: Database, media: Screenshots) {
    this.latest = structuredClone(run);
    this.storage = {
      screenshot: media.upload,
      saveRun: (current, event) => {
        const snapshot = record(current, event);
        const write = this.writes.then(async () => {
          try { await db.update(userId, snapshot); }
          catch { throw new RunError("storage", "Could not save the run."); }
          this.latest = snapshot;
          for (const send of this.subscribers) send(snapshot);
        });
        this.writes = write.catch(() => {});
        return write;
      },
    };
  }
}

export class Jobs {
  private jobs = new Map<string, Job>();
  constructor(readonly db: Database, readonly media: Screenshots) {}

  async start(userId: string, ip: string, run: Run, schedule?: Template) {
    if (!await this.db.admit(userId, ip, run, schedule)) return;
    const job = new Job(userId, run, this.db, this.media);
    this.jobs.set(run.id, job);
    job.done = enqueue(run, job.storage).catch(() => {
      console.error("run.persistence_error", { id: run.id });
    }).finally(() => this.jobs.delete(run.id));
    return job.latest;
  }

  owned(userId: string, id: string) {
    const job = this.jobs.get(id);
    return job?.userId === userId ? job : undefined;
  }

  async stop() {
    const jobs = [...this.jobs.values()];
    await Promise.allSettled(jobs.map(job => cancelRun(job.run, job.storage, true)));
    await Promise.all(jobs.map(job => job.done));
  }
}

export function snapshots(res: Response, initial: Run, expires: number, job?: Job) {
  if (res.destroyed) return;
  res.set({ "Content-Type": "text/event-stream", "X-Accel-Buffering": "no", "Cache-Control": "private, no-store, no-transform" });
  const heartbeat = setInterval(() => res.write(": heartbeat\n\n"), 15000);
  const expiry = setTimeout(() => res.end(), Math.max(0, expires - Date.now()));
  function send(run: Run) {
    if (res.writableEnded || res.destroyed) return;
    if (Date.now() >= expires) return res.end();
    if (res.writableNeedDrain) return res.end();
    res.write(`id: ${run.events.length}\nevent: snapshot\ndata: ${JSON.stringify(run)}\n\n`);
    if (terminal(run.status)) res.end();
  }
  res.on("close", () => {
    clearInterval(heartbeat);
    clearTimeout(expiry);
    job?.subscribers.delete(send);
  });
  job?.subscribers.add(send);
  send(job?.latest ?? initial);
}
