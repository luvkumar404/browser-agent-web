import type { Run, RunStatus } from "./types";

export type TaskInput = Pick<Run, "mode" | "task" | "startUrl"> & { config: Partial<Run["config"]> };
export type Template = {
  id: string; name: string; input: TaskInput; nextAt: string | null;
  repeat: "once" | "daily" | "weekly"; lastError: string | null; lastRunId: string | null;
};
export type Usage = {
  createdAt: string; tokensIn: number; tokensOut: number; usage?: Run["usage"];
};
export type Replay = {
  task: string; status: RunStatus; result?: unknown;
  steps: { index: number; summary: string; tool: string; durationMs: number; success?: boolean }[];
};

export function publicReplay(run: Run): Replay {
  return {
    task: run.task, status: run.status, result: run.result,
    steps: run.steps.map(({ index, summary, action, durationMs, result }) =>
      ({ index, summary, tool: action.tool, durationMs, success: result?.success })),
  };
}

export function totals(rows: Usage[]) {
  const models = new Map<string, { input: number; output: number; cost: number | null }>();
  let input = 0, output = 0, cost = 0, unpriced = 0;
  for (const row of rows) {
    input += row.tokensIn;
    output += row.tokensOut;
    if (!row.tokensIn && !row.tokensOut) continue;
    const entries = row.usage?.length ? row.usage :
      [{ model: "Unrecorded model", input: row.tokensIn, output: row.tokensOut, cost: null }];
    for (const item of entries) {
      const group = models.get(item.model) ?? { input: 0, output: 0, cost: 0 };
      group.input += item.input;
      group.output += item.output;
      if (item.cost === null) {
        unpriced += item.input + item.output;
        group.cost = null;
      } else {
        cost += item.cost;
        if (group.cost !== null) group.cost += item.cost;
      }
      models.set(item.model, group);
    }
  }
  return { input, output, cost, unpriced, models };
}
