import type { Action } from "./types";

export type FailureCode = "storage" | "domain" | "blocked" | "blank" | "navigation" | "timeout" | "model" |
  "budget" | "approval" | "loop" | "step_limit" | "unverified" | "browser" | "agent";

export class RunError extends Error {
  constructor(readonly code: FailureCode, message: string) { super(message); }
}

export function failureCode(error: unknown): FailureCode {
  if (error instanceof RunError) return error.code;
  return error instanceof Error && error.name === "TimeoutError" ? "timeout" : "browser";
}

type PageContent = { url: string; text: string; title: string; scrollY: number };

export function pageProblem(page: Pick<PageContent, "url" | "title" | "text"> & { busy?: boolean }, status?: number) {
  if (page.url === "about:blank") return "initial";
  if (status && [401, 403, 429].includes(status)) return "blocked";
  if (status && status >= 400) return "http_error";
  if (!/^https?:\/\//.test(page.url)) return "unavailable";
  const text = page.text.trim();
  if (/^(access denied|just a moment|robot check|captcha|verify you are human|attention required)/i.test(page.title.trim()) ||
      /verify (?:that )?you('re| are) (?:a )?human|unusual traffic from your computer network|complete the captcha|press and hold to confirm|are you a robot\?/i.test(text.slice(0, 1000))) return "blocked";
  if (!text || /^(?:loading|please wait)[\s.…]*$/i.test(text)) return "blank";
  if (page.busy || /^(?:loading(?: (?:products|prices|results|items))?|fetching (?:products|prices|results)|please wait)[\s.…]*$/im.test(text) ||
      (/enable javascript to (?:see|view|load) products/i.test(text) && !hasPrice(text))) return "loading";
  return undefined;
}

export function hasPrice(text: string) {
  return /(?:₹|INR|Rs\.?|USD|\$|€|EUR|£|GBP)\s*[\d.,]*[1-9]/i.test(text);
}

// Only identical actions without observable progress count towards a loop.
export function actionSignature(action: Action, page: PageContent) {
  const keys = Object.keys(action.args).sort();
  return JSON.stringify([action.tool, keys.map(k => [k, action.args[k]]), page.url, page.scrollY, page.text]);
}

export function approvalReason(action: Action, label: string) {
  if (action.tool === "type" && action.args.submit) return "This will enter text and submit the form.";
  if (action.tool === "click" && /\b(delete|remove|buy|purchase|pay|checkout|place order|confirm|send|submit|subscribe)\b/i.test(label)) {
    return "This control may submit data, make a purchase or change a record.";
  }
  return "This interaction may change the page.";
}
