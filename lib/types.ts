import type { FailureCode } from "./reliability";

export type RunStatus = "queued" | "running" | "awaiting_approval" | "succeeded" | "failed" | "cancelled" | "timed_out";
export type Action = { tool: string; args: Record<string, unknown>; summary: string };
export type Source = { url: string; title: string; quote: string };
export type Step = {
  id: string; index: number; summary: string; action: Action;
  result?: { success: boolean; output?: unknown; error?: string; code?: FailureCode };
  attempts?: number; observationRetries?: number; pageIssue?: string; screenshotUrl?: string; url?: string; title?: string;
  durationMs: number; createdAt: string;
};
export type Approval = { id: string; stepId: string; prompt: string; kind?: "approval" | "clarification"; answer?: string; decision: "pending" | "approved" | "rejected" | "expired"; expiresAt: string };
export type RunEvent = { id: number; type: string; at: string };
export type Run = {
  usage?: { model: string; input: number; output: number; cost: number | null }[];
  fallbackModel?: string;
  templateName?: string;
  id: string; task: string; startUrl?: string; mode: "demo" | "live"; status: RunStatus;
  config: { approvalTimeoutMs?: number; vision?: boolean; maxSteps: number; allowedDomains: string[]; tokenBudget: number; timeoutMs: number };
  steps: Step[]; approvals: Approval[]; events: RunEvent[]; result?: unknown; failureReason?: string; failureCode?: FailureCode; sources?: Source[];
  tokensIn: number; tokensOut: number; createdAt: string; startedAt?: string; finishedAt?: string;
};
export const terminal = (status: RunStatus) => ["succeeded", "failed", "cancelled", "timed_out"].includes(status);
export const DEMO_TASK = "Find the three highest-rated books in the demo catalog and return their titles, prices, and ratings.";
