import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { terminal, type Approval, type Run } from "@/lib/types";
import { duration, Icon, Status } from "./ui";

type Props = {
  run: Run;
  pending: boolean;
  connected: boolean;
  tab: "browser" | "result";
  setTab: (tab: Props["tab"]) => void;
  mutate: (suffix: string, body: unknown) => void;
  edit: () => void;
  share: () => void;
};

function Prompt({ run, approval, pending, mutate }: Pick<Props, "run" | "pending" | "mutate"> & { approval: Approval }) {
  const path = `approvals/${approval.id}`;
  const deadline = new Date(approval.expiresAt).toLocaleTimeString();
  if (approval.kind === "clarification") {
    return <form className="prompt" onSubmit={event => {
      event.preventDefault();
      const answer = new FormData(event.currentTarget).get("answer");
      mutate(path, { decision: "approved", answer });
    }}>
      <h3>The agent has a question</h3>
      <label>{approval.prompt}<textarea name="answer" aria-label="Your reply" rows={2} required maxLength={1000} disabled={pending} /></label>
      <small>Your reply is saved and sent to the model. Leave out private information. Reply by {deadline}.</small>
      <button type="submit" className="primary" disabled={pending}>Send reply</button>
    </form>;
  }
  return <section className="prompt" role="alert">
    <h3>Your approval is needed</h3>
    <p>{approval.prompt}</p>
    <details><summary>Inspect proposed action</summary>
      <pre>{JSON.stringify(run.steps.find(step => step.id === approval.stepId)?.action, null, 2)}</pre>
    </details>
    <small>Expires at {deadline}. Rejecting ends this run.</small>
    <div className="actions">
      <button className="secondary" disabled={pending} onClick={() => mutate(path, { decision: "rejected" })}>Reject</button>
      <button className="primary" disabled={pending} onClick={() => mutate(path, { decision: "approved" })}>Approve action</button>
    </div>
  </section>;
}

function ResultPanel({ run }: { run: Run }) {
  const [notice, setNotice] = useState("");
  if (run.result === undefined) {
    return <p className="empty">{terminal(run.status) ? "No result was returned." : "Waiting for a result…"}</p>;
  }
  const json = JSON.stringify(run.sources?.length ? { result: run.result, sources: run.sources } : run.result, null, 2);
  function download() {
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `run-${run.id}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }
  async function copy() {
    try { await navigator.clipboard.writeText(json); setNotice("Copied to clipboard."); }
    catch { setNotice("Clipboard unavailable. Download the JSON instead."); }
  }
  return <div className="result">
    <header><h2>Result</h2>
      <div className="actions">
        <button className="secondary" onClick={copy}><Icon name="copy" size={15} />Copy</button>
        <button className="secondary" onClick={download}><Icon name="download" size={15} />JSON</button>
      </div>
    </header>
    {notice && <small role="status">{notice}</small>}
    <Result value={run.result} />
    {!!run.sources?.length && <section className="sources" aria-label="Sources">
      <h3>Sources</h3>
      {run.sources.map((source, i) => <div key={i}>
        <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title || source.url} <Icon name="external" size={14} /></a>
        <blockquote>{source.quote}</blockquote>
      </div>)}
    </section>}
    <details><summary>View raw JSON</summary><pre>{json}</pre></details>
  </div>;
}

function Elapsed({ run }: { run: Run }) {
  const [, tick] = useState(0);
  const active = !terminal(run.status);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => tick(n => n + 1), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return <span>{duration(run)}</span>;
}

export default function Inspector({ run, pending, connected, tab, setTab, mutate, edit, share }: Props) {
  const [selected, setSelected] = useState<number | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const active = !terminal(run.status);
  const approval = run.approvals.find(item => item.decision === "pending");
  const index = selected ?? run.steps.length - 1;
  const step = run.steps[index];
  // Failed or interrupted steps may only have an earlier capture. Keep the
  // selected action's details and label the screenshot with its actual step.
  const captured = run.steps.slice(0, index + 1).reverse().find(item => item.screenshotUrl);
  const url = captured?.url || step?.url || run.startUrl;
  useEffect(() => {
    if (selected === null && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [run.steps.length, selected]);

  return <section className="inspector" aria-label="Run inspector">
    <header className="run-heading">
      <div>
        <div className="meta" role="status">
          <Status run={run} />
          {run.mode === "demo" && <span>Demo · Sample data</span>}
          {run.templateName && <span>Scheduled · {run.templateName}</span>}
          {run.fallbackModel && <span>Fallback · {run.fallbackModel}</span>}
          <Elapsed run={run} />
          <span>{(run.tokensIn + run.tokensOut).toLocaleString()} tokens</span>
        </div>
        <h1>{run.task}</h1>
      </div>
      {active ? <button className="secondary stop" disabled={pending} onClick={() => {
        setSelected(null); setTab("browser"); mutate("cancel", {});
      }}><Icon name="stop" size={15} />Stop</button> :
        <div className="actions run-actions">
          <button className="secondary" onClick={share}>Share replay</button>
          <button className="secondary" onClick={edit}>Reuse task</button>
        </div>}
    </header>
    {active && !connected && <div className="alert" role="status">Connection interrupted. Reconnecting…</div>}
    {run.failureReason && <div className="alert error" role="alert">
      <span>{run.failureReason}</span>{run.failureCode && <code>{run.failureCode}</code>}
    </div>}
    <div className="execution">
      <section className="viewer" aria-label="Run output">
        <div className="tabs" role="tablist" aria-label="Run views">
          {(["browser", "result"] as const).map(name => <button key={name} role="tab" id={name + "-tab"} aria-controls="output"
            aria-selected={tab === name} tabIndex={tab === name ? 0 : -1}
            onClick={() => setTab(name)} onKeyDown={event => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === "Home" ? "browser" : event.key === "End" ? "result" : tab === "browser" ? "result" : "browser";
              setTab(next);
              document.getElementById(next + "-tab")?.focus();
            }}>
            <Icon name={name} size={17} />{name === "browser" ? "Browser" : "Result"}
          </button>)}
        </div>
        <div id="output" role="tabpanel" aria-labelledby={tab + "-tab"}>
          {tab === "result" ? <ResultPanel run={run} /> : <>
            {url && url !== "about:blank" && <div className="browser-url"><Icon name="globe" size={16} /><span title={url}>{url}</span>
              {captured?.screenshotUrl && <a href={captured.screenshotUrl} aria-label="Open full screenshot" target="_blank" rel="noreferrer"><Icon name="external" size={16} /></a>}
            </div>}
            {captured?.screenshotUrl ? <figure>
              <a href={captured.screenshotUrl} target="_blank" rel="noreferrer">
                <Image unoptimized width={1280} height={850} src={captured.screenshotUrl}
                  alt={`Browser screenshot from step ${captured.index}: ${captured.summary}`} />
              </a>
              {captured !== step && <figcaption>Last screenshot from step {captured.index}</figcaption>}
            </figure> : <div className="empty">{active ? <><Icon name="loading" />Waiting for a screenshot…</> : "No screenshot was captured."}</div>}
            {step && <details className="step-details"><summary>Step {step.index} · Action and result</summary>
              <pre>{JSON.stringify({ action: step.action, result: step.result, pageIssue: step.pageIssue, attempts: step.attempts, observationRetries: step.observationRetries }, null, 2)}</pre>
            </details>}
          </>}
        </div>
      </section>
      <section className="steps" aria-label="Run steps">
        {approval && <Prompt key={approval.id} approval={approval} run={run} mutate={mutate} pending={pending} />}
        <header><h2>Steps</h2><span>{run.steps.length} / {run.config.maxSteps}</span></header>
        {!run.steps.length && <p>{active ? "Preparing the browser…" : "No steps recorded."}</p>}
        <ol ref={list}>{run.steps.map((item, i) => {
          const interrupted = run.status === "cancelled" && i === run.steps.length - 1 &&
            !item.result?.success && item.durationMs === 0;
          const elapsed = item.durationMs < 100 ? `${item.durationMs}ms` : `${(item.durationMs / 1000).toFixed(1)}s`;
          const outcome = interrupted ? "Stopped" : item.result ? (item.result.success ? elapsed : "Failed") :
            active ? "In progress" : "Interrupted";
          return <li key={item.id}>
          <button aria-current={i === index ? "step" : undefined} onClick={() => {
            setSelected(i); setTab("browser");
            if (window.matchMedia("(max-width: 980px)").matches) document.querySelector(".viewer")?.scrollIntoView({ block: "start" });
          }}>
            <span className="step-number">{item.index}</span>
            <span className="step-copy">{item.summary}
              <small>{item.action.tool} · {outcome}
                {item.attempts && ` · ${item.attempts} attempts`}</small>
              {item.result?.error && !interrupted && <small className="step-error">{item.result.error}</small>}
            </span>
            <Icon name={interrupted ? "stopped" : item.result ? item.result.success ? "check" : "failed" : active ? "loading" : "stopped"} size={16} />
          </button>
        </li>;
        })}</ol>
        {active && selected !== null && <button className="secondary" onClick={() => setSelected(null)}>Follow latest step</button>}
      </section>
    </div>
  </section>;
}
export function Result({ value }: { value: unknown }) {
  if (typeof value === "string") return <p className="result-prose">{value}</p>;
  const object = value && typeof value === "object" ? value as Record<string, unknown> : null;
  const rows = (Array.isArray(value) ? value : object ? Object.values(object).find(Array.isArray) : null) as unknown[] | null;
  const records = rows?.every(row => row && typeof row === "object" && !Array.isArray(row)) ? rows as Record<string, unknown>[] : null;
  const columns = records ? [...new Set(records.flatMap(Object.keys))] : [];
  return <>{object && typeof object.summary === "string" && <p className="result-prose">{object.summary}</p>}{records?.length ? <div className="table-scroll"><table className="result-table"><thead><tr>{columns.map(key => <th key={key}>{key}</th>)}</tr></thead><tbody>{records.map((row, i) => <tr key={i}>{columns.map(key => <td key={key}>{typeof row[key] === "object" ? JSON.stringify(row[key]) : String(row[key] ?? "—")}</td>)}</tr>)}</tbody></table></div> : <pre>{JSON.stringify(value, null, 2)}</pre>}{object && typeof object.note === "string" && <p className="result-note">{object.note}</p>}</>;
}
