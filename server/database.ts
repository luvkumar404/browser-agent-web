import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma, type Template } from "@prisma/client";
import { addressHash, checkLimits, day } from "../lib/run-limits";
import type { Usage } from "../lib/workspace";
import type { Run } from "../lib/types";

const unfinished = ["queued", "running", "awaiting_approval"];

export function record(run: Run, type: string) {
  run.events.push({ id: run.events.length + 1, type, at: new Date().toISOString() });
  // Detach the revision before any asynchronous database work.
  return JSON.parse(JSON.stringify(run)) as Run;
}
function data(run: Run) {
  return { status: run.status, snapshot: run as unknown as Prisma.InputJsonObject };
}

export class Database {
  readonly client: PrismaClient;
  constructor(connectionString: string) {
    const adapter = new PrismaPg({ connectionString, max: 5, connectionTimeoutMillis: 8000, statement_timeout: 10000 });
    this.client = new PrismaClient({ adapter });
  }

  async recover() {
    const interrupted = await this.client.run.findMany({ where: { status: { in: unfinished } } });
    for (const row of interrupted) {
      const run = row.snapshot as unknown as Run;
      run.status = "failed";
      run.finishedAt = new Date().toISOString();
      run.failureReason = "The server restarted during this run. Start a new run to try again.";
      for (const item of run.approvals) if (item.decision === "pending") item.decision = "expired";
      await this.update(row.userId, record(run, "run.finished"));
    }
  }

  async admit(userId: string, ip: string, run: Run, schedule?: Template) {
    return this.client.$transaction(async tx => {
      // A transaction-scoped lock serializes quota checks and reservations even
      // on separate connections behind Neon's pooler.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(3810412)`;
      const identity = { userId, ipHash: schedule?.ipHash ?? addressHash(ip), createdAt: new Date() };
      if (schedule?.nextAt) {
        // Claim this occurrence in the same transaction as the new run.
        // Changes, cancellations and a second tick invalidate the claim.
        const interval = schedule.repeat === "daily" ? day : schedule.repeat === "weekly" ? day * 7 : 0;
        const due = schedule.nextAt.getTime();
        const elapsed = Math.max(0, identity.createdAt.getTime() - due);
        const nextAt = interval ? new Date(due + (Math.floor(elapsed / interval) + 1) * interval) : null;
        const claim = await tx.template.updateMany({
          where: { id: schedule.id, userId, nextAt: schedule.nextAt, updatedAt: schedule.updatedAt },
          data: { nextAt, lastRunId: run.id, lastError: null },
        });
        if (!claim.count) return false;
      }
      const recent = await tx.run.findMany({
        where: { createdAt: { gt: new Date(identity.createdAt.getTime() - day) } },
        select: { userId: true, ipHash: true, createdAt: true },
      });
      const outstanding = await tx.run.count({ where: { status: { in: unfinished } } });
      checkLimits(recent, outstanding, identity);
      run.createdAt = identity.createdAt.toISOString();
      await tx.run.create({ data: { id: run.id, ...identity, ...data(record(run, "run.queued")) } });
      return true;
    }, { timeout: 15000, maxWait: 10000 });
  }

  async update(userId: string, run: Run) {
    await this.client.run.update({ where: { id: run.id, userId, deletedAt: null }, data: data(run), select: { id: true } });
  }

  async get(userId: string, id: string) {
    const row = await this.client.run.findUnique({ where: { id, userId, deletedAt: null }, select: { snapshot: true } });
    return row?.snapshot as unknown as Run | undefined;
  }

  list(userId: string) {
    // Avoid reading the full step log or extracted content for the sidebar.
    return this.client.$queryRaw`
      SELECT id, status, snapshot->>'task' AS task, snapshot->>'mode' AS mode,
             snapshot->'approvals' AS approvals, snapshot->>'templateName' AS "templateName",
             snapshot->>'startUrl' AS "startUrl",
             snapshot->>'createdAt' AS "createdAt", snapshot->>'startedAt' AS "startedAt",
             snapshot->>'finishedAt' AS "finishedAt", snapshot->'tokensIn' AS "tokensIn",
             snapshot->'tokensOut' AS "tokensOut", jsonb_array_length(snapshot->'steps') AS "stepCount"
      FROM "Run" WHERE "userId" = ${userId} AND "deletedAt" IS NULL ORDER BY "createdAt" DESC`;
  }

  usage(userId: string) {
    return this.client.$queryRaw<Usage[]>`
      SELECT "createdAt", snapshot->'tokensIn' AS "tokensIn", snapshot->'tokensOut' AS "tokensOut",
             snapshot->'usage' AS usage FROM "Run" WHERE "userId" = ${userId} ORDER BY "createdAt" DESC`;
  }

  // Strip task content and invalidate every share atomically. Keep only
  // accounting data so deleting history cannot reset usage or quotas.
  async erase(userId: string, id?: string) {
    const [removed] = await this.client.$transaction([
      this.client.$executeRaw`
      UPDATE "Run" SET "deletedAt" = NOW(), "purgePending" = true,
        "replayHash" = NULL, "replayExpires" = NULL,
        snapshot = jsonb_build_object('tokensIn', snapshot->'tokensIn', 'tokensOut', snapshot->'tokensOut', 'usage', snapshot->'usage')
      WHERE "userId" = ${userId} AND "deletedAt" IS NULL
        AND (${id ?? null}::uuid IS NULL OR id = ${id ?? null}::uuid)
        AND status IN ('succeeded', 'cancelled', 'timed_out', 'failed')`,
      this.client.$executeRaw`
        UPDATE "Template" SET "lastRunId" = NULL
        WHERE "userId" = ${userId} AND "lastRunId" IN (
          SELECT id FROM "Run" WHERE "userId" = ${userId} AND "deletedAt" IS NOT NULL
        )`,
    ]);
    return removed;
  }
}
