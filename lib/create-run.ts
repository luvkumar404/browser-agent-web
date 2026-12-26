import { randomUUID } from "node:crypto";
import { validateUrl } from "./safety";
import { DEMO_TASK, type Run } from "./types";
import { createRunSchema } from "./validation";

export function createRun(value: unknown): Run {
  const input = createRunSchema.parse(value);
  if (input.startUrl && input.mode === "live") validateUrl(input.startUrl, input.config.allowedDomains);
  if (input.mode === "demo" && input.task !== DEMO_TASK) throw new Error("The guided demo supports the sample catalog task. Choose Live agent for your own tasks.");
  return {
    ...input, id: randomUUID(), status: "queued", steps: [], approvals: [], events: [],
    tokensIn: 0, tokensOut: 0, createdAt: new Date().toISOString(),
  };
}
