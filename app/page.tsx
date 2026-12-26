"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { DEMO_TASK, terminal, type Run, type Step } from "@/lib/types";

type IconName = "logo" | "plus" | "grid" | "history" | "book" | "settings" | "play" | "globe" | "chevron" | "check" | "stop" | "shield" | "copy" | "download" | "cursor" | "code" | "close" | "clock" | "external";
function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    logo: <><path d="M5 6h14v12H5zM9 3v3m6-3v3M8 10h.01M16 10h.01M9 14h6M2 10v4m20-4v4"/></>,
    plus: <path d="M12 5v14M5 12h14"/>, grid: <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
    history: <><path d="M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l3 2"/></>, book: <path d="M12 5v15M3 4c4-1 6 0 9 1 3-1 5-2 9-1v15c-4-1-6 0-9 1-3-1-5-2-9-1z"/>,
    settings: <><path d="m9 3-.7 2.3-2.4.5-1.5 2.6 1.2 2.1-.8 2.4 1.5 2.6 2.4.4L10 19h4l.8-2.2 2.4-.4 1.5-2.6-.8-2.4 1.2-2.1-1.5-2.6-2.4-.5L15 3z"/><circle cx="12" cy="11" r="3"/></>,
    play: <path d="m9 5 10 7-10 7z"/>, globe: <><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></>, chevron: <path d="m9 5 7 7-7 7"/>, check: <path d="m5 12 4 4L19 6"/>, stop: <rect x="6" y="6" width="12" height="12" rx="2"/>,
    shield: <><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6z"/><path d="m8 12 3 3 5-6"/></>, copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/></>, download: <path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>,
    cursor: <path d="m5 3 14 10-7 1-3 7z"/>, code: <path d="m8 6-6 6 6 6m8-12 6 6-6 6m-3-15-2 18"/>, close: <path d="m6 6 12 12M6 18 18 6"/>, clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>, external: <path d="M14 3h7v7m0-7L10 14M10 3H3v18h18v-7"/>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
const statusText = (status: string) => ({ awaiting_approval: "Needs approval", succeeded: "Completed", timed_out: "Timed out" }[status] || status.charAt(0).toUpperCase() + status.slice(1));
const duration = (run: Run) => run.startedAt ? `${Math.max(0, Math.round(((run.finishedAt ? Date.parse(run.finishedAt) : Date.now()) - Date.parse(run.startedAt)) / 1000))}s` : "—";
async function api<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const value = await response.json(); if (!response.ok) throw new Error(value.error || "Request failed."); return value;
}

export default function Home() {
  const [view, setView] = useState<"workspace" | "history" | "guide">("workspace");
  const [history, setHistory] = useState<(Run & { stepCount: number })[]>([]);
  const [run, setRun] = useState<Run | null>(null);
  const [task, setTask] = useState(DEMO_TASK);
  const [mode, setMode] = useState<"demo" | "live">("demo");
  const [startUrl, setStartUrl] = useState("");
  const [maxSteps, setMaxSteps] = useState(25);
  const [vision, setVision] = useState(false);
  const [approvalSeconds, setApprovalSeconds] = useState(60);
  const validApprovalTimeout = Number.isInteger(approvalSeconds) && approvalSeconds >= 5 && approvalSeconds <= 300;
  const [domains, setDomains] = useState("");
  const [settings, setSettings] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [tab, setTab] = useState<"browser" | "result">("browser");
  const [health, setHealth] = useState<{ modelConfigured: boolean; model: string } | null>(null);
  const [connected, setConnected] = useState(true);
  const active = !!run && !terminal(run.status);
  const refreshHistory = useCallback(async () => { try { setHistory(await api("/api/runs")); } catch (e) { setError(e instanceof Error ? e.message : "Could not load history."); } }, []);
  useEffect(() => {
    api<(Run & { stepCount: number })[]>("/api/runs").then(setHistory).catch(() => setError("Could not load run history."));
    api<{ modelConfigured: boolean; model: string }>("/health").then(setHealth).catch(() => setError("The local service is unavailable. Check your server terminal."));
  }, [refreshHistory]);
  const runId = run?.id;
  useEffect(() => {
    if (!runId || !active) return;
    const source = new EventSource(`/api/runs/${runId}/events`);
    source.addEventListener("snapshot", event => {
      const next: Run = JSON.parse((event as MessageEvent).data); setRun(next); setConnected(true);
      if (terminal(next.status)) {
        source.close();
        if (next.failureReason) console.warn("run.failed", next.id, next.failureReason);
        void refreshHistory();
        if (next.result !== undefined) setTab("result");
      }
    });
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    return () => source.close();
  }, [runId, active, refreshHistory]);
  useEffect(() => {
    if (!settings) return;
    const dialog = document.querySelector<HTMLElement>(".settings-modal");
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !dialog) return;
      const fields = [...dialog.querySelectorAll<HTMLElement>("button:not([disabled]), input, textarea")];
      const first = fields[0]; const last = fields[fields.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", trapFocus);
    return () => { document.body.style.overflow = overflow; document.removeEventListener("keydown", trapFocus); };
  }, [settings]);
  async function create(event: FormEvent) {
    event.preventDefault();
    if (!validApprovalTimeout) {
      setError("Choose a whole number from 5 to 300 seconds for the approval timeout in Run settings.");
      return;
    }
    setPending(true); setError(""); setNotice("");
    try {
      const next = await api<Run>("/api/runs", { task, mode, ...(mode === "live" && startUrl ? { startUrl } : {}), config: { maxSteps, approvalTimeoutMs: approvalSeconds * 1000, vision: mode === "live" && vision, allowedDomains: domains.split(",").map(s => s.trim().toLowerCase()).filter(Boolean) } });
      setRun(next); setVision(false); setSelected(null); setTab("browser"); void refreshHistory();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not start the run."); }
    finally { setPending(false); }
  }
  async function openRun(id: string) {
    try { const next = await api<Run>(`/api/runs/${id}`); setRun(next); setVision(false); setTask(next.task); setMode(next.mode); setStartUrl(next.startUrl || ""); setDomains(next.config.allowedDomains.join(", ")); setMaxSteps(next.config.maxSteps); setApprovalSeconds((next.config.approvalTimeoutMs ?? 60000) / 1000); setSelected(null); setTab(next.result !== undefined ? "result" : "browser"); setView("workspace"); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load run."); }
  }
  async function mutate(suffix: string, body: unknown) {
    if (!run) return; setPending(true); setError("");
    try { setRun(await api<Run>(`/api/runs/${run.id}/${suffix}`, body)); void refreshHistory(); }
    catch (e) { setError(e instanceof Error ? e.message : "Action failed."); }
    finally { setPending(false); }
  }
  const step: Step | undefined = run?.steps[selected ?? (run.steps.length - 1)];
  const approval = run?.approvals.find(a => a.decision === "pending");
  const newTask = () => { setVision(false); setRun(null); setSelected(null); setView("workspace"); setError(""); setNotice(""); };
  const exportedResult = run?.sources?.length ? { result: run.result, sources: run.sources } : run?.result;
  function exportResult() {
    if (!run) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(exportedResult, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = `run-${run.id}.json`; link.click(); URL.revokeObjectURL(url);
  }

  return <div className="app-shell">
    <aside className="sidebar">
      <Link className="brand" href="/" aria-label="Browser agent home"><span className="brand-icon"><Icon name="logo" size={25}/></span>browser<span className="brand-light">agent</span></Link>
      <div className="workspace-label">PERSONAL WORKSPACE</div>
      <button className="new-task" onClick={newTask}><Icon name="plus"/> New task <Icon name="plus" size={13}/></button>
      <nav aria-label="Main navigation">
        <button className={view === "workspace" ? "nav-item chosen" : "nav-item"} onClick={() => setView("workspace")}><Icon name="grid"/><span>Playground</span></button>
        <button className={view === "history" ? "nav-item chosen" : "nav-item"} onClick={() => { setView("history"); void refreshHistory(); }}><Icon name="history"/><span>Run history</span><span className="count">{history.length}</span></button>
        <button className={view === "guide" ? "nav-item chosen" : "nav-item"} onClick={() => setView("guide")}><Icon name="book"/><span>Getting started</span></button>
      </nav>
      <div className="recent-heading">RECENT RUNS <button aria-label="Refresh recent runs" onClick={() => void refreshHistory()}><Icon name="history" size={14}/></button></div>
      <div className="recent-runs">{history.length ? history.slice(0, 6).map(item => <button key={item.id} onClick={() => void openRun(item.id)} className={`recent-run ${run?.id === item.id ? "selected-run" : ""}`}><span className={`status-dot ${item.status}`}/><span>{item.mode === "demo" ? "Explore the book catalog" : item.task}</span></button>) : <p>Your runs will appear here.</p>}</div>
      <div className="sidebar-bottom"><div className="local-card"><Icon name="shield"/><div><strong>Your browser, isolated.</strong><p>A fresh session for every task.</p></div></div><button className="nav-item" onClick={() => setSettings(true)}><Icon name="settings"/> Run settings</button><div className="profile"><span className="avatar">L</span><div><strong>Local workspace</strong><span>Development environment</span></div><span className="version">v0.1</span></div></div>
    </aside>
    <div className="main-shell"><header className="topbar"><div><span className="breadcrumb">Workspace</span><span className="divider">/</span>{view === "workspace" ? "Playground" : view === "history" ? "Run history" : "Getting started"}</div><div className="environment"><span className="environment-dot"/> Local development <span className="topbar-divider"/><a href="/health" target="_blank" rel="noreferrer">Service status <Icon name="external" size={13}/></a></div></header>
      <main className="main-content">
        <div className="page-heading"><div><div className="eyebrow">THE WEB, WITH LESS BUSYWORK</div><h1>{view === "workspace" ? "A browser that works for you." : view === "history" ? "Every run. Every step." : "From a task to a result."}</h1><p>{view === "workspace" ? "Give your agent a task. Follow every step. Stay in control." : view === "history" ? "Review past tasks and inspect exactly what happened." : "Your first browser agent run is a few clicks away."}</p></div><span className="outline-badge"><Icon name="code" size={14}/> Developer preview</span></div>
        {error && <div className="alert error" role="alert"><span>{error}</span><button onClick={() => setError("")} aria-label="Dismiss error"><Icon name="close" size={16}/></button></div>}
        {notice && <div className="alert" role="status">{notice}</div>}
        {view === "workspace" && <>
          <form className="composer card" onSubmit={create}><div className="composer-heading"><span><Icon name="logo" size={18}/> What would you like to do?</span><div className="segmented"><button type="button" disabled={active} className={mode === "demo" ? "on" : ""} onClick={() => { setMode("demo"); setTask(DEMO_TASK); }}>Guided demo</button><button type="button" disabled={active} className={mode === "live" ? "on" : ""} onClick={() => { setMode("live"); if (task === DEMO_TASK) setTask(""); }}>Live agent</button></div></div>
            <label className="sr-only" htmlFor="task">Task instruction</label><textarea id="task" placeholder="Find the three most recent articles about web accessibility on MDN…" value={task} readOnly={mode === "demo"} disabled={active} onChange={e => setTask(e.target.value)} required minLength={10} maxLength={4000}/>
            <div className="composer-footer"><label className="url-input"><Icon name="globe" size={16}/><input aria-label="Starting URL" type="url" placeholder="Starting URL (optional)" disabled={active || mode === "demo"} value={mode === "demo" ? "https://demo.browser-agent.test/catalog" : startUrl} onChange={e => setStartUrl(e.target.value)}/></label><div className="composer-actions"><button className="settings-button" type="button" onClick={() => setSettings(true)} aria-label="Configure run limits"><Icon name="settings" size={16}/><span>{maxSteps} steps max</span></button><button className="primary" type="submit" disabled={pending || active || task.trim().length < 10}><Icon name="play" size={15}/>{pending && !active ? "Starting…" : "Run task"}</button></div></div>
          </form>
          <div className="under-composer"><span><Icon name="shield" size={14}/>{mode === "demo" ? "Real browser · Scripted sample task · No API key needed" : vision ? "Requested screenshots will be sent to Gemini" : "Interactions require approval · Credentials are blocked"}</span><span>{mode === "demo" ? "Sample data, clearly labeled" : health?.modelConfigured ? health.model : "API key required"}</span></div>
          {!run && <div className="suggestions"><span>TRY A LIVE TASK</span>{[{ label: "Research a topic", task: "Find the first three articles about accessibility on the MDN blog and summarize each one.", url: "https://developer.mozilla.org/en-US/blog/" }, { label: "Collect structured data", task: "List the first five books, with their titles and prices, from this catalog as JSON.", url: "https://books.toscrape.com" }, { label: "Explore a website", task: "Read example.com and return its page title, purpose, and the destination of its main link.", url: "https://example.com" }].map(example => <button key={example.label} onClick={() => { setMode("live"); setTask(example.task); setStartUrl(example.url); }}><Icon name="plus" size={14}/>{example.label}</button>)}</div>}
          <section className="execution card" aria-label="Run inspector"><div className="execution-toolbar"><div className="section-title"><span className={active ? "live-dot" : "idle-dot"}/>{run ? "Run inspector" : "Your workspace"}{run && <span className={`status-badge ${run.status}`}>{approval?.kind === "clarification" ? "Needs reply" : statusText(run.status)}</span>}</div><div className="run-metadata">{run ? <><span>{duration(run)}</span><span>{run.steps.length} / {run.config.maxSteps} steps</span>{active && <button className="cancel-button" disabled={pending} onClick={() => void mutate("cancel", {})}><Icon name="stop" size={12}/>Cancel run</button>}</> : <span>Ready when you are</span>}</div></div>
            {run?.failureReason && <div className="alert error run-failure" role="alert">
              <span>{run.failureReason}</span>{run.failureCode && <code>{run.failureCode}</code>}
            </div>}
            {(!run?.failureReason || run.steps.length > 0 || run.result !== undefined) && <div className="execution-grid"><div className="timeline"><div className="panel-heading"><span>ACTIVITY</span>{run && <span className="mono">{run.id.slice(0, 8)}</span>}</div>{!run?.steps.length ? <div className="timeline-empty"><span className="empty-small-icon"><Icon name="cursor" size={22}/></span><h3>{active ? "Preparing your browser…" : "A clear view of every action"}</h3><p>Navigation, observations, and results will appear here as your agent works.</p><div className="skeleton-line"/><div className="skeleton-line short"/></div> : <div className="steps">{run.steps.map((item, i) => <button className={`step ${step?.id === item.id ? "step-selected" : ""}`} key={item.id} onClick={() => { setSelected(i); setTab("browser"); }}><span className={`step-marker ${item.result ? item.result.success ? "done" : "bad" : "working"}`}>{item.result?.success ? <Icon name="check" size={12}/> : item.index}</span><span className="step-copy"><span className="step-title">{item.summary}</span><span className="step-subtitle"><code>{item.action.tool}</code>{item.attempts && <span>{item.attempts} attempts</span>}<span>{item.durationMs ? `${(item.durationMs / 1000).toFixed(1)}s` : "In progress"}</span></span>{step?.id === item.id && <span className="step-detail">{item.result?.error || (item.result ? "Action recorded. Inspect the details below." : "Waiting for the action to complete.")}</span>}</span><Icon name="chevron" size={12}/></button>)}</div>}
              {approval?.kind === "clarification" ? <form key={approval.id} className="approval clarification" onSubmit={event => {
                event.preventDefault();
                const answer = new FormData(event.currentTarget).get("answer");
                void mutate(`approvals/${approval.id}`, { decision: "approved", answer });
              }}>
                <h3>The agent has a question</h3>
                <label>{approval.prompt}
                  <textarea name="answer" aria-label="Your reply" rows={3} required maxLength={1000} disabled={pending} />
                </label>
                <small>Your reply is saved and sent to the model. Leave out private information. Reply by {new Date(approval.expiresAt).toLocaleTimeString()}.</small>
                <div>
                  <button type="button" disabled={pending} onClick={() => void mutate("cancel", {})}>Cancel run</button>
                  <button type="submit" className="primary" disabled={pending}>Send reply</button>
                </div>
              </form> : approval && <div className="approval" role="alert"><Icon name="shield"/><h3>Your approval is needed</h3><p>{approval.prompt}</p><details><summary>Inspect proposed action</summary><pre>{JSON.stringify(run?.steps.find(s => s.id === approval.stepId)?.action, null, 2)}</pre></details><small>Expires at {new Date(approval.expiresAt).toLocaleTimeString()}. Rejecting ends this run.</small><div><button disabled={pending} onClick={() => void mutate(`approvals/${approval.id}`, { decision: "rejected" })}>Reject</button><button className="primary" disabled={pending} onClick={() => void mutate(`approvals/${approval.id}`, { decision: "approved" })}>Approve action</button></div></div>}
            </div><div className="browser-panel"><div className="viewer-tabs"><div><button className={tab === "browser" ? "tab-active" : ""} onClick={() => setTab("browser")}><Icon name="globe" size={14}/>Browser view</button><button className={tab === "result" ? "tab-active" : ""} onClick={() => setTab("result")}><Icon name="code" size={14}/>Result {run?.result !== undefined && <span className="result-indicator"/>}</button></div><span className="viewer-caption">{run?.mode === "demo" ? "GUIDED DEMO" : "ISOLATED SESSION"}</span></div>
              {tab === "browser" ? <><div className="browser-address"><span className="browser-dots"><i/><i/><i/></span><div><Icon name="globe" size={12}/><span>{step?.url && step.url !== "about:blank" ? step.url : "Waiting for a page…"}</span></div><Icon name="shield" size={13}/></div><div className={`browser-canvas ${step?.screenshotUrl ? "has-image" : ""}`}>{step?.screenshotUrl ? <a href={step.screenshotUrl} target="_blank" rel="noreferrer" title="Open full screenshot"><Image unoptimized width={1280} height={850} src={step.screenshotUrl} alt={`Browser screenshot after step ${step.index}: ${step.summary}`}/></a> : <div className="browser-empty"><div className="browser-illustration"><div className="illustration-bar"><i/><i/><i/></div><div className="illustration-content"><div className="illustration-icon"><Icon name="globe" size={32}/></div><div className="illustration-lines"><i/><i/><i/></div><span className="illustration-cursor"><Icon name="cursor" size={26}/></span></div><span className="illustration-check"><Icon name="check" size={15}/></span></div><h3>{active ? "Opening a fresh browser" : "A front-row seat to your agent"}</h3><p>{active ? "Your first screenshot will appear after an action completes." : "Watch your task unfold, one screenshot at a time."}</p><span className="preview-label">BROWSER PREVIEW</span></div>}</div>{step && <details className="action-details"><summary>Step {step.index} · Action and result</summary><pre>{JSON.stringify({ action: step.action, result: step.result, pageIssue: step.pageIssue, attempts: step.attempts, observationRetries: step.observationRetries }, null, 2)}</pre></details>}</> : <div className="result-panel">{run?.result !== undefined ? <><div className="result-top"><h3>Final result</h3><div><button onClick={() => { navigator.clipboard.writeText(JSON.stringify(exportedResult, null, 2)).then(() => setNotice("Result copied to clipboard.")).catch(() => setError("Clipboard unavailable. Use Download JSON instead.")); }}><Icon name="copy" size={14}/>Copy</button><button onClick={exportResult}><Icon name="download" size={14}/>JSON</button></div></div><Result value={run.result}/>
                {run.sources?.length ? <section className="result-sources" aria-label="Sources">
                  <h3>Sources</h3>
                  {run.sources.map((source, i) => <div key={i}>
                    <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title || source.url} <Icon name="external" size={13}/></a>
                    <blockquote>{source.quote}</blockquote>
                  </div>)}
                </section> : null}
                <details><summary>View raw JSON</summary><pre>{JSON.stringify(exportedResult, null, 2)}</pre></details></> : <div className="result-empty"><Icon name="code" size={30}/><h3>Your answer goes here</h3><p>When the run finishes, review and export its structured result.</p></div>}</div>}
            </div></div>}
            <div className="execution-footer"><span><Icon name="shield" size={13}/>Fresh browser context · Downloads blocked</span><span>{run ? `${(run.tokensIn + run.tokensOut).toLocaleString()} tokens used` : "Observe. Decide. Act."}</span></div>
          </section>
          {active && !connected && <div className="alert" role="status">Live connection interrupted. Reconnecting automatically…</div>}
          <div className="workspace-footnote"><span>Built for useful work. Designed to keep you in control.</span><span><Icon name="clock" size={13}/>5 min time limit <span>·</span> {history.filter(r => r.status === "succeeded").length} completed runs</span></div>
        </>}
        {view === "history" && <section className="card history-card"><div className="history-heading"><h2>Run history <span>{history.length}</span></h2><button className="secondary" onClick={newTask}><Icon name="plus" size={15}/>New task</button></div>{history.length ? <div className="table-scroll"><table><thead><tr><th>Task</th><th>Status</th><th>Steps</th><th>Duration</th><th>Tokens</th><th>Created</th></tr></thead><tbody>{history.map(item => <tr key={item.id}><td><button onClick={() => void openRun(item.id)}>{item.mode === "demo" && <span className="demo-tag">Demo</span>}{item.task}</button></td><td><span className={`status-badge ${item.status}`}>{statusText(item.status)}</span></td><td>{item.stepCount}</td><td>{duration(item)}</td><td>{(item.tokensIn + item.tokensOut).toLocaleString()}</td><td>{new Date(item.createdAt).toLocaleDateString()}</td></tr>)}</tbody></table></div> : <div className="history-empty"><Icon name="history" size={34}/><h3>A fresh start.</h3><p>Run your first task to begin building your history.</p><button className="primary" onClick={newTask}>Open playground</button></div>}</section>}
        {view === "guide" && <div className="guide-grid">{[{ icon: "play" as const, title: "Start with the guided demo", text: "Run a scripted task in a real Chromium browser. Explore a sample book catalog, inspect screenshots, and approve an action. No model key is needed." }, { icon: "settings" as const, title: "Connect your model", text: "Copy .env.example to .env.local, set GEMINI_API_KEY, and restart the server. Choose Live agent to enter your own task. The default model is gemini-2.5-flash." }, { icon: "shield" as const, title: "Set the boundaries", text: "Use Run settings to set a step limit and exact allowed domains. Live clicks, typing, and selections pause for approval. Do not enter personal credentials or payment information." }, { icon: "history" as const, title: "Inspect what happened", text: "Select any timeline step to see its screenshot, action arguments, and output. Runs are saved locally for replay. Completed results can be copied or downloaded as JSON." }].map(item => <article className="card guide-card" key={item.title}><span className="guide-icon"><Icon name={item.icon} size={24}/></span><h2>{item.title}</h2><p>{item.text}</p></article>)}<div className="alert">This is a local MVP. It uses a single-process queue and disk storage. Public hosting, authentication, network isolation, Redis, and PostgreSQL are future milestones.</div></div>}
      </main>
    </div>
    {settings && <div className="modal-backdrop" onClick={() => setSettings(false)}><section className="settings-modal card" role="dialog" aria-modal="true" aria-labelledby="settings-title" onClick={e => e.stopPropagation()} onKeyDown={e => { if (e.key === "Escape") setSettings(false); }}><div className="modal-heading"><h2 id="settings-title">Run settings</h2><button aria-label="Close settings" onClick={() => setSettings(false)} autoFocus><Icon name="close"/></button></div><p>Limits apply to the next run you create.</p><label>Maximum steps<input type="number" min={1} max={50} value={maxSteps} onChange={e => setMaxSteps(Number(e.target.value))}/></label><label>Allowed domains<textarea placeholder="example.com, www.example.com" value={domains} onChange={e => setDomains(e.target.value)}/></label><small>Comma-separated, exact hostnames. Leave empty to allow public web domains. Include required subdomains.</small>
      {mode === "live" && <>
        <label className="vision-option"><input type="checkbox" checked={vision} onChange={event => setVision(event.target.checked)}/>Allow visual analysis for this run</label>
        <small>When the agent requests a screenshot, Gemini receives the visible page. Only enable this for public content.</small>
      </>}
      <label>Approval timeout in seconds<input type="number" min={5} max={300} value={approvalSeconds} onChange={event => setApprovalSeconds(Number(event.target.value))}/></label>
      <small>Choose 5–300 seconds for approvals and replies. The run time limit still applies.</small>
      <div className="settings-limits"><span>Time limit<strong>5 minutes</strong></span><span>Token budget<strong>30,000 tokens</strong></span><span>Concurrency<strong>2 local runs</strong></span></div><button className="primary full-width" disabled={!validApprovalTimeout} onClick={() => setSettings(false)}>Done</button></section></div>}
  </div>;
}

function Result({ value }: { value: unknown }) {
  if (typeof value === "string") return <p className="result-prose">{value}</p>;
  const object = value && typeof value === "object" ? value as Record<string, unknown> : null;
  const rows = (Array.isArray(value) ? value : object ? Object.values(object).find(Array.isArray) : null) as unknown[] | null;
  const records = rows?.every(row => row && typeof row === "object" && !Array.isArray(row)) ? rows as Record<string, unknown>[] : null;
  const columns = records ? [...new Set(records.flatMap(Object.keys))] : [];
  return <>{object && typeof object.summary === "string" && <p className="result-prose">{object.summary}</p>}{records?.length ? <div className="table-scroll"><table className="result-table"><thead><tr>{columns.map(key => <th key={key}>{key}</th>)}</tr></thead><tbody>{records.map((row, i) => <tr key={i}>{columns.map(key => <td key={key}>{typeof row[key] === "object" ? JSON.stringify(row[key]) : String(row[key] ?? "—")}</td>)}</tr>)}</tbody></table></div> : <pre>{JSON.stringify(value, null, 2)}</pre>}{object && typeof object.note === "string" && <p className="result-note">{object.note}</p>}</>;
}
