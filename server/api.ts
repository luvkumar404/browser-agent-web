import express, { type ErrorRequestHandler } from "express";
import { z } from "zod";
import { workspace, readReplay, historyActions } from "./workspace";
import { createRun } from "../lib/create-run";
import { AdmissionError } from "../lib/run-limits";
import { cancelRun, decideApproval } from "../lib/runner";
import { terminal, type Run } from "../lib/types";
import { RunError } from "../lib/reliability";
import { assertSafeUrl } from "../lib/safety";
import type { Authenticate } from "./auth";
import { Jobs, snapshots, type Job } from "./jobs";

declare module "express-serve-static-core" {
  interface Locals {
    session: Awaited<ReturnType<Authenticate>>;
    run: Run;
    job?: Job;
  }
}

const decision = z.object({ decision: z.enum(["approved", "rejected"]), answer: z.unknown().optional() });

export function createApi(jobs: Jobs, authenticate: Authenticate, origins: string[]) {
  const app = express();
  app.disable("x-powered-by");
  app.disable("etag");
  app.get("/health", async (_req, res) => {
    await jobs.db.client.$queryRaw`SELECT 1`;
    res.set("Cache-Control", "no-store").json({
      status: "ok", modelConfigured: Boolean(process.env.GEMINI_API_KEY),
      model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
    });
  });

  const api = express.Router();
  app.post("/api/replay", express.json({ limit: 512, inflate: false }), readReplay(jobs));
  const secured = express.Router();
  app.use("/api", secured);
  secured.use(async (req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin" });
    const origin = req.get("origin");
    if (origin !== undefined && !origins.includes(origin)) {
      res.status(403).json({ error: "Cross-origin requests are blocked." });
      return;
    }
    // Image elements and full-size links use the same-origin Clerk cookie.
    // All other requests, including SSE, require a bearer token.
    const header = req.get("authorization");
    const image = req.method === "GET" && /^\/runs\/[^/]+\/screenshots\/[^/]+$/.test(req.path);
    const token = header ? /^Bearer (\S+)$/i.exec(header)?.[1]
      : image && req.headers.cookie?.match(/(?:^|;\s*)__session=([^;]+)/)?.[1];
    try {
      if (!token) throw new Error();
      res.locals.session = await authenticate(token);
    } catch {
      res.status(401).json({ error: "Sign in to access your runs." });
      return;
    }
    next();
  });
  secured.use(express.json({ limit: 16000, inflate: false }));
  secured.use(workspace(jobs));
  secured.use("/runs", api);
  historyActions(api, jobs);
  api.get("/", async (_req, res) => {
    res.json(await jobs.db.list(res.locals.session.userId));
  });
  api.post("/", async (req, res) => {
    let run;
    try {
      run = createRun(req.body);
      if (run.mode === "live" && run.startUrl) await assertSafeUrl(run.startUrl, run.config.allowedDomains);
    } catch (error) {
      const message = error instanceof z.ZodError ? error.issues[0].message : (error as Error).message;
      res.status(400).json({ error: message });
      return;
    }
    if (run.mode === "live" && !process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: "Live mode is unavailable. Try the guided demo." });
      return;
    }
    const snapshot = await jobs.start(res.locals.session.userId, req.ip!, run);
    res.status(201).json(snapshot);
  });

  // Resolve ownership once, before all child routes. Never accept an owner
  // from an unverified request parameter, header or JSON body.
  api.param("id", async (_req, res, next, id: string) => {
    const userId = res.locals.session.userId;
    if (z.uuid().safeParse(id).success) {
      const job = jobs.owned(userId, id.toLowerCase());
      const run = job && !terminal(job.latest.status) ? job.latest : await jobs.db.get(userId, id);
      if (run) {
        res.locals.run = run;
        res.locals.job = job;
        return next();
      }
    }
    res.status(404).json({ error: "Run not found." });
  });
  api.get("/:id", (_req, res) => { res.json(res.locals.run); });
  api.get("/:id/events", (_req, res) => {
    snapshots(res, res.locals.run, res.locals.session.expires, res.locals.job);
  });
  api.post("/:id/cancel", async (_req, res) => {
    const { job, run } = res.locals;
    if (job) await cancelRun(job.run, job.storage);
    res.json(job?.latest ?? run);
  });
  api.post("/:id/approvals/:approvalId", async (req, res) => {
    const { job } = res.locals;
    const parsed = decision.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: "Decision must be approved or rejected." });
    if (!job || terminal(job.run.status)) return void res.status(409).json({ error: "This approval is no longer pending." });
    try {
      await decideApproval(job.run, req.params.approvalId, parsed.data.decision, parsed.data.answer, job.storage);
      res.json(job.latest);
    } catch (error) {
      if (error instanceof RunError) throw error;
      res.status(409).json({ error: (error as Error).message });
    }
  });
  api.get("/:id/screenshots/:index", async (req, res) => {
    const { index } = req.params;
    if (!/^[1-9]\d?(?:-before)?$/.test(index) || !res.locals.run.steps[parseInt(index, 10) - 1]?.screenshotUrl) {
      return void res.sendStatus(404);
    }
    const bytes = await jobs.media.read(res.locals.run.id, index);
    if (!bytes) return void res.sendStatus(404);
    res.type("image/jpeg").send(bytes);
  });
  api.use((_req, res) => { res.sendStatus(404); });
  secured.use((_req, res) => { res.sendStatus(404); });
  const errors: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof AdmissionError) {
      if (error.retryAfter) res.set("Retry-After", String(error.retryAfter));
      return void res.status(error.status).json({ error: error.message });
    }
    if (error.status === 413) return void res.status(413).json({ error: "Request is too large." });
    if (error.status === 400 || error.status === 415) return void res.status(error.status).json({ error: "Invalid JSON request." });
    res.status(503).json({ error: "Service unavailable." });
  };
  app.use(errors);
  return app;
}
