import { z } from "zod";
import { extractionSchema } from "./extraction";

export const domainSchema = z.string().trim().toLowerCase().max(253).regex(/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/, "Enter hostnames such as example.com, without a protocol or path.");
export const createRunSchema = z.object({
  task: z.string().trim().min(10, "Describe your task in at least 10 characters.").max(4000),
  startUrl: z.string().url().max(2048).optional(),
  mode: z.enum(["demo", "live"]).default("live"),
  config: z.object({
    approvalTimeoutMs: z.number().int().min(5000).max(300000).optional(),
    vision: z.boolean().optional(),
    maxSteps: z.number().int().min(1).max(50).default(25),
    allowedDomains: z.array(domainSchema).max(20).default([]),
    tokenBudget: z.number().int().min(2000).max(100000).default(30000),
    timeoutMs: z.number().int().min(10000).max(300000).default(300000),
  }).default({ maxSteps: 25, allowedDomains: [], tokenBudget: 30000, timeoutMs: 300000 }),
});
const elementId = z.number().int().positive();
const timeoutMs = z.number().int().min(100).max(10000).optional();
export const waitSchema = z.union([
  z.strictObject({ condition: z.literal("text").optional(), text: z.string().min(1).max(500), timeoutMs }),
  z.strictObject({ condition: z.literal("element"), elementId, timeoutMs }),
  z.strictObject({ condition: z.literal("element"), role: z.enum(["button", "link", "textbox", "searchbox", "heading", "combobox", "checkbox", "radio", "listitem", "dialog", "status", "row", "tab", "menuitem", "article"]), name: z.string().min(1).max(200).optional(), timeoutMs }),
  z.strictObject({ condition: z.literal("navigation"), url: z.string().url().max(2048).optional(), timeoutMs }),
]);
export const answerSchema = z.string().trim().min(1, "Enter a reply.").max(1000);
const argsSchemas: Record<string, z.ZodType> = {
  navigate: z.object({ url: z.string().url().max(2048) }),
  click: z.object({ elementId }),
  type: z.object({ elementId, text: z.string().max(2000), submit: z.boolean().optional() }),
  select: z.object({ elementId, option: z.string().max(500) }),
  scroll: z.object({ direction: z.enum(["up", "down"]), amount: z.number().int().min(1).max(2000) }),
  go_back: z.object({}), screenshot: z.object({}),
  extract: z.union([
    z.strictObject({ schema: extractionSchema }),
    z.strictObject({ fields: z.array(z.string().min(1).max(100)).min(1).max(20) }),
  ]),
  wait_for: waitSchema,
  ask_user: z.object({ question: z.string().trim().min(1).max(1000), kind: z.enum(["approval", "clarification"]).default("approval") }),
  finish: z.object({ result: z.unknown().refine(v => v !== undefined), success: z.boolean(), sources: z.unknown().optional() }),
};
export function parseAction(value: unknown) {
  const action = z.object({ tool: z.string(), args: z.record(z.string(), z.unknown()), summary: z.string().min(1).max(500) }).parse(value);
  if (!Object.hasOwn(argsSchemas, action.tool)) throw new Error("Unknown browser tool.");
  return { ...action, args: argsSchemas[action.tool].parse(action.args) as Record<string, unknown> };
}
