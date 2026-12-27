import { createHash, randomBytes } from "node:crypto";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { createRun } from "../lib/create-run";
import { addressHash, day } from "../lib/run-limits";
import { terminal, type Run } from "../lib/types";
import { publicReplay } from "../lib/workspace";
import type { Jobs } from "./jobs";

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const schedule = z.object({
  nextAt: z.iso.datetime().nullable(),
  repeat: z.enum(["once", "daily", "weekly"]),
});
const template = z.object({ name: z.string().trim().min(1).max(80), input: z.unknown() });

export function readReplay(jobs: Jobs): RequestHandler {
  return async (req, res) => {
    res.set({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" });
    const token = req.body?.token;
    if (typeof token === "string" && /^[\w-]{43}$/.test(token)) {
      const row = await jobs.db.client.run.findUnique({
        where: { replayHash: digest(token), deletedAt: null, replayExpires: { gt: new Date() } },
        select: { snapshot: true },
      });
      if (row) return void res.json(publicReplay(row.snapshot as unknown as Run));
    }
    res.status(404).json({ error: "This replay has expired or was revoked." });
  };
}

export function workspace(jobs: Jobs) {
  const router = Router();
  const db = jobs.db.client;
  router.get("/usage", async (_req, res) => {
    res.json(await jobs.db.usage(res.locals.session.userId));
  });
  router.get("/templates", async (_req, res) => {
    res.json(await db.template.findMany({
      where: { userId: res.locals.session.userId }, orderBy: { updatedAt: "desc" },
      select: { id: true, name: true, input: true, nextAt: true, repeat: true, lastError: true, lastRunId: true },
    }));
  });
  router.post("/templates", async (req, res) => {
    const parsed = template.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: "Enter a name up to 80 characters." });
    let run;
    try { run = createRun(parsed.data.input); }
    catch { return void res.status(400).json({ error: "Check the task, website and settings." }); }
    const { task, mode, startUrl, config } = run;
    // Visual consent is per run. Never carry it to an unattended execution.
    const input = { task, mode, ...(startUrl ? { startUrl } : {}), config: { ...config, vision: false } };
    const saved = await db.template.create({
      data: { userId: res.locals.session.userId, ipHash: addressHash(req.ip!), name: parsed.data.name, input },
      select: { id: true },
    });
    res.status(201).json(saved);
  });
  router.post("/templates/:templateId/schedule", async (req, res) => {
    const parsed = schedule.safeParse(req.body);
    if (!parsed.success || (parsed.data.nextAt && Date.parse(parsed.data.nextAt) <= Date.now())) {
      return void res.status(400).json({ error: "Choose a future start time." });
    }
    const { nextAt, repeat } = parsed.data;
    const where = { id: req.params.templateId, userId: res.locals.session.userId };
    const owned = z.uuid().safeParse(where.id).success && await db.template.findUnique({ where });
    if (!owned) return void res.status(404).json({ error: "Template not found." });
    if (nextAt && (owned.input as { mode: string }).mode === "live" && !process.env.GEMINI_API_KEY) {
      return void res.status(503).json({ error: "Live mode is unavailable." });
    }
    await db.template.update({ where, data: { repeat, nextAt, ipHash: addressHash(req.ip!), lastError: null } });
    res.json({ nextAt, repeat });
  });
  router.post("/templates/:templateId/delete", async (req, res) => {
    const where = { id: req.params.templateId, userId: res.locals.session.userId };
    if (!z.uuid().safeParse(where.id).success || !(await db.template.deleteMany({ where })).count) {
      return void res.status(404).json({ error: "Template not found." });
    }
    res.json({ removed: true });
  });
  return router;
}

export function historyActions(router: Router, jobs: Jobs) {
  router.post("/clear", async (_req, res) => {
    res.json({ removed: await jobs.db.erase(res.locals.session.userId) });
  });
  router.post("/:id/delete", async (_req, res) => {
    const { session, run } = res.locals;
    if (!terminal(run.status)) return void res.status(409).json({ error: "Stop the run before deleting it." });
    res.json({ removed: await jobs.db.erase(session.userId, run.id) });
  });
  router.route("/:id/share")
    .get(async (_req, res) => {
      const { session, run } = res.locals;
      const row = await jobs.db.client.run.findUnique({
        where: { userId: session.userId, id: run.id, deletedAt: null }, select: { replayExpires: true },
      });
      res.json({ expires: row?.replayExpires ?? null });
    })
    .post(async (req, res) => {
      const { session, run } = res.locals;
      if (!terminal(run.status)) return void res.status(409).json({ error: "Only finished runs can be shared." });
      const action = req.body?.action;
      if (action !== "create" && action !== "revoke") return void res.status(400).json({ error: "Select a sharing action." });
      const token = action === "create" ? randomBytes(32).toString("base64url") : null;
      const expires = token ? new Date(Date.now() + 7 * day) : null;
      await jobs.db.client.run.update({
        where: { userId: session.userId, id: run.id, deletedAt: null },
        data: { replayHash: token ? digest(token) : null, replayExpires: expires },
      });
      res.json({ token, expires });
    });
}
