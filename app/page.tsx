"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import Image from "next/image";
import { ClerkProvider, useAuth } from "@clerk/react";
import Landing from "./landing";
import { requestJson, subscribe } from "./requests";
import { DEMO_TASK, terminal, type Run } from "@/lib/types";
import { Icon, Modal, Status } from "./ui";
import Inspector from "./inspector";

import type { TaskInput } from "@/lib/workspace";
import { Account, Dashboard, EditDialog, Templates } from "./library";
import { History, type Summary } from "./history";
import { PublicReplay, ShareDialog } from "./replay";

type View = "task" | "history" | "templates" | "usage";
const defaults = { maxSteps: 25, approvalSeconds: 60, domains: "", vision: false };
type Settings = typeof defaults;
const examples = [
  { icon: "search", label: "Research a topic", task: "Find the first three articles about accessibility on the MDN blog and summarize each one.", url: "https://developer.mozilla.org/en-US/blog/" },
  { icon: "books", label: "Collect book prices", task: "List the first five books, with their titles and prices, from this catalog as JSON.", url: "https://books.toscrape.com" },
  { icon: "compass", label: "Explore a website", task: "Read example.com and return its page title, purpose, and the destination of its main link.", url: "https://example.com" },
] as const;

function RunSettings({ live, settings, save, close }: {
  live: boolean; settings: Settings; save: (settings: Settings) => void; close: () => void;
}) {
  const [draft, setDraft] = useState(settings);
  return <Modal title="Run settings" close={close}>
    <form className="config" onSubmit={event => { event.preventDefault(); save(draft); close(); }}>
      <label className="numeric">Maximum steps
        <input type="number" min={1} max={50} required value={draft.maxSteps || ""}
          onChange={e => setDraft({ ...draft, maxSteps: Number(e.target.value) })} />
      </label>
      <label className="numeric">Approval timeout in seconds
        <input type="number" min={5} max={300} required value={draft.approvalSeconds || ""}
          onChange={e => setDraft({ ...draft, approvalSeconds: Number(e.target.value) })} />
      </label>
      <label>Allowed domains
        <textarea placeholder="example.com, www.example.com" rows={2} value={draft.domains}
          onChange={e => setDraft({ ...draft, domains: e.target.value })} />
        <small>Separate exact hostnames with commas. Leave empty to allow all public domains.</small>
      </label>
      {live && <label><span className="check-line">
        <input type="checkbox" checked={draft.vision} onChange={e => setDraft({ ...draft, vision: e.target.checked })} />
        Allow visual analysis for this run</span>
        <small>Gemini will receive requested screenshots. Only enable this for public content.</small>
      </label>}
      <small>Up to 5 minutes and 30,000 tokens per run. Two runs can execute at once.</small>
      <button type="submit" className="primary">Done</button>
    </form>
  </Modal>;
}

function watchLocation(changed: () => void) {
  window.addEventListener("hashchange", changed);
  return () => window.removeEventListener("hashchange", changed);
}

export default function Home() {
  const hash = useSyncExternalStore(watchLocation, () => window.location.hash, () => null);
  if (hash === null) return null;
  if (hash.startsWith("#replay=")) return <PublicReplay key={hash} token={hash.slice(8)} />;
  const key = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  if (!key) return <p role="alert">Clerk is not configured.</p>;
  return <ClerkProvider publishableKey={key}
    localization={{
      signIn: { start: { title: "Log in to Browser Agent", subtitle: "Welcome back to your workspace." } },
      signUp: { start: { title: "Sign up for Browser Agent", subtitle: "Create an account to run your first task." } },
    }}
    appearance={{
      variables: { colorPrimary: "#166143", fontFamily: '"Fustat Variable", Arial, sans-serif', borderRadius: "0.75rem" },
      elements: {
        modalBackdrop: { background: "rgba(15, 39, 33, .38)", backdropFilter: "blur(6px)" },
        modalContent: { marginBlock: "auto", paddingBlock: "20px" },
        headerTitle: { fontSize: "1.3rem", color: "#14382e" },
      },
    }}>
    <Session />
  </ClerkProvider>;
}

function Session() {
  const { isLoaded, isSignedIn, userId } = useAuth();
  return isLoaded && isSignedIn ? <Workspace key={userId} /> : <Landing />;
}

function Workspace() {
  const { getToken } = useAuth();
  const api = useCallback(<T,>(url: string, body?: unknown) => requestJson<T>(getToken, url, body), [getToken]);
  const [history, setHistory] = useState<Summary[]>([]);
  const [historyNotice, setHistoryNotice] = useState("Loading history…");
  const [run, setRun] = useState<Run | null>(null);
  const [view, setView] = useState<View>("task");
  const [draft, setDraft] = useState({ task: "", url: "" });
  const [mode, setMode] = useState<Run["mode"]>("live");
  const [settings, setSettings] = useState(defaults);
  const [modal, setModal] = useState<"settings" | "help" | "menu" | "share" | "save" | "account" | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [health, setHealth] = useState<{ modelConfigured: boolean; model: string } | null>(null);
  const [connected, setConnected] = useState(true);
  const [tab, setTab] = useState<"browser" | "result">("browser");
  const revision = useRef(0);
  const live = mode === "live";
  const task = live ? draft.task : DEMO_TASK;
  const active = !!run && !terminal(run.status);
  const runId = run?.id;
  const refreshHistory = useCallback(() => {
    const request = ++revision.current;
    return api<Summary[]>("/api/runs").then(items => {
      if (request !== revision.current) return;
      setHistory(items);
      setHistoryNotice("");
    }).catch(() => {
      if (request === revision.current) setHistoryNotice("Could not load history. Try refreshing.");
    });
  }, [api]);
  useEffect(() => {
    void refreshHistory();
    api<NonNullable<typeof health>>("/health").then(setHealth).catch(() => setError("The local service is unavailable."));
  }, [api, refreshHistory]);

  // Keep background runs current when the user moves to a new task.
  const background = history.some(item => item.id !== runId && !terminal(item.status));
  useEffect(() => {
    const timer = setInterval(refreshHistory, background ? 4000 : 20000);
    return () => clearInterval(timer);
  }, [background, refreshHistory]);

  useEffect(() => {
    if (!runId || !active) return;
    return subscribe(getToken, runId, next => {
      setRun(current => current?.id === next.id && !terminal(current.status) ? next : current);
      if (terminal(next.status)) {
        if (next.failureReason) console.warn("run.failed", next.id, next.failureReason);
        void refreshHistory();
        if (next.result !== undefined) setTab("result");
      }
    }, setConnected);
  }, [active, runId, refreshHistory, getToken]);

  function navigate(next: Run | null = null, page: View = "task") {
    setModal(null);
    setRun(next);
    setView(page);
    setTab(next?.result !== undefined ? "result" : "browser");
    setConnected(true);
    setError("");
    window.scrollTo(0, 0);
  }
  function newTask() {
    setDraft({ task: "", url: "" });
    setMode("live");
    setSettings(defaults);
    navigate();
  }
  function edit(item: TaskInput) {
    setMode(item.mode);
    setDraft({ task: item.mode === "live" ? item.task : "", url: item.startUrl || "" });
    setSettings({
      maxSteps: item.config.maxSteps ?? 25, domains: (item.config.allowedDomains ?? []).join(", "),
      approvalSeconds: (item.config.approvalTimeoutMs ?? 60000) / 1000, vision: false,
    });
    navigate();
  }
  async function request(action: () => Promise<void>) {
    if (pending) return;
    setPending(true);
    setError("");
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : "Request failed."); }
    finally { setPending(false); }
  }
  function taskInput(): TaskInput {
    const url = draft.url.trim();
    const startUrl = /^[a-z][a-z\d+.-]*:\/\//i.test(url) ? url : "https://" + url;
    return {
      task, mode, ...(live && url ? { startUrl } : {}),
      config: {
        maxSteps: settings.maxSteps, approvalTimeoutMs: settings.approvalSeconds * 1000,
        vision: live && settings.vision,
        allowedDomains: settings.domains.split(",").map(s => s.trim().toLowerCase()).filter(Boolean),
      },
    };
  }
  function create(event: FormEvent) {
    event.preventDefault();
    if (task.trim().length < 10) return;
    void request(async () => {
      const next = await api<Run>("/api/runs", taskInput());
      navigate(next);
      setSettings({ ...settings, vision: false });
      void refreshHistory();
    });
  }
  function openRun(id: string) {
    void request(async () => navigate(await api<Run>(`/api/runs/${id}`)));
  }
  function mutate(suffix: string, body: unknown) {
    if (!run) return;
    void request(async () => {
      const next = await api<Run>(`/api/runs/${run.id}/${suffix}`, body);
      setRun(current => current?.id === next.id && !terminal(current.status) ? next : current);
      if (next.status === "cancelled") setTab("browser");
      else if (next.result !== undefined) setTab("result");
      void refreshHistory();
    });
  }

  const items = history.map(item => item.id === runId && run ? { ...run, stepCount: run.steps.length } : item);
  const close = () => setModal(null);
  const brand = <button className="brand" onClick={newTask} disabled={pending}>
    <Image unoptimized width={31} height={31} src="/icon.svg" alt="" />Browser Agent
  </button>;
  const sidebar = <aside className="sidebar">
    <header>{brand}<button className="icon-btn" aria-label={modal === "menu" ? "Close menu" : "Collapse sidebar"}
      onClick={() => modal === "menu" ? close() : setCollapsed(true)}><Icon name={modal === "menu" ? "close" : "sidebar"} size={19} /></button></header>
    <button className="new-task" onClick={newTask} disabled={pending}><Icon name="plus" size={20} />New task</button>
    <div className="tools">
      <button aria-current={view === "templates" ? "page" : undefined} onClick={() => navigate(null, "templates")}><Icon name="templates" />Templates</button>
      <button aria-current={view === "usage" ? "page" : undefined} onClick={() => navigate(null, "usage")}><Icon name="usage" />Usage</button>
    </div>
    <div className="history-label">
      <button className={view === "history" ? "chosen" : ""} onClick={() => { navigate(null, "history"); void refreshHistory(); }} disabled={pending}>
        <Icon name="history" size={17} />History<Icon name="chevron" size={13} />
      </button>
      <button className="icon-btn" aria-label="Refresh history" onClick={refreshHistory}><Icon name="refresh" size={15} /></button>
    </div>
    <nav aria-label="Run history">
      {(historyNotice || items.length === 0) && <p role="status">{historyNotice || "No runs yet"}</p>}
      {items.map(item => <button key={item.id} className="history-item" aria-current={runId === item.id ? "page" : undefined}
        title={item.task} onClick={() => openRun(item.id)} disabled={pending}>
        <span>{item.mode === "demo" ? "Sample book catalog" : item.task}</span>
        <span className="history-meta"><Status run={item} />
          <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</time>
        </span>
      </button>)}
    </nav>
    <button className="account" onClick={() => setModal("account")}><Icon name="user" />Account</button>
    <footer>
      <a href="/health" target="_blank" rel="noreferrer" title={health?.modelConfigured ? health.model : "Service status"}>
        <span className={health ? "service online" : "service"} />{health ? "Service online" : "Service status"}<Icon name="external" size={14} />
      </a>
      <button className="icon-btn" aria-label="Help" onClick={() => setModal("help")}><Icon name="help" size={19} /></button>
    </footer>
  </aside>;

  return <div className={`shell${collapsed ? " collapsed" : ""}`}>
    <div className="desktop-nav">{sidebar}</div>
    {collapsed && <button className="icon-btn expand" aria-label="Expand sidebar" onClick={() => setCollapsed(false)}><Icon name="sidebar" size={20} /></button>}
    <header className="mobile-header">
      <button className="icon-btn" aria-label="Open menu" onClick={() => setModal("menu")}><Icon name="menu" size={21} /></button>
      {brand}
      <button className="icon-btn" aria-label="New task" onClick={newTask} disabled={pending}><Icon name="plus" size={22} /></button>
    </header>
    <main className={run || view !== "task" ? "workspace" : "home"}>
      {error && <div role="alert" className="alert error"><span>{error}</span>
        <button className="icon-btn" aria-label="Dismiss error" onClick={() => setError("")}><Icon name="close" /></button></div>}
      {view === "history" ? <History items={items} notice={historyNotice} open={openRun} refresh={refreshHistory} api={api} />
        : view === "usage" ? <Dashboard api={api} />
        : view === "templates" ? <Templates api={api} load={edit} open={openRun} newTask={newTask} />
        : run ? <Inspector key={run.id} run={run} pending={pending} connected={connected} tab={tab} setTab={setTab}
          mutate={mutate} edit={() => edit(run)} share={() => setModal("share")} />
        : <section className="compose">
          <h1>What should the browser do?</h1>
          <form className="composer" onSubmit={create}>
            <div className="address">
              <Icon name="globe" size={18} />
              <input aria-label="Website" placeholder="Enter a website (optional)" inputMode="url" autoCapitalize="none" spellCheck={false}
                value={live ? draft.url : "https://demo.browser-agent.test/catalog"} readOnly={!live}
                maxLength={2048} onChange={e => setDraft({ ...draft, url: e.target.value })} />
              {live && draft.url && <button type="button" className="icon-btn" aria-label="Clear website"
                onClick={() => setDraft({ ...draft, url: "" })}><Icon name="close" size={16} /></button>}
              {!live && <span>Sample data</span>}
            </div>
            <textarea id="task" aria-label="Task instruction" placeholder="Describe your task…" value={task}
              readOnly={!live} onChange={e => setDraft({ ...draft, task: e.target.value })} rows={4}
              required minLength={10} maxLength={4000} />
            <div className="controls">
              <div className="mode" role="group" aria-label="Run mode">
                <button type="button" aria-pressed={!live} onClick={() => setMode("demo")}><Icon name="demo" size={16} />Demo</button>
                <button type="button" aria-pressed={live} onClick={() => setMode("live")}><Icon name="live" size={16} />Live</button>
              </div>
              <button type="button" className="settings" onClick={() => setModal("settings")} title={`Settings · ${settings.maxSteps} steps max`}>
                <Icon name="settings" size={17} />Settings{settings.maxSteps !== 25 && <span>{settings.maxSteps}</span>}
              </button>
              <button type="button" className="settings save-task" aria-label="Save template" title="Save template"
                disabled={pending || task.trim().length < 10} onClick={() => setModal("save")}>
                <Icon name="templates" size={17} /><span>Save template</span>
              </button>
              <button type="submit" className="primary ts-button" disabled={pending || task.trim().length < 10}>
                <Icon name={pending ? "loading" : "play"} size={15} />{pending ? "Starting…" : "Run"}
              </button>
            </div>
          </form>
          {task && task.trim().length < 10 && <p className="hint">Enter at least 10 characters.</p>}
          {live && settings.vision && <p className="hint">Gemini will receive requested screenshots.</p>}
          {live && health && !health.modelConfigured && <p className="hint">Live requires a Gemini API key. Demo uses sample data.</p>}
          <div className="examples" role="group" aria-label="Example tasks">
            {examples.map(example => <button key={example.label} onClick={() => {
              setMode("live"); setDraft({ task: example.task, url: example.url }); setError("");
              document.getElementById("task")?.focus();
            }}><Icon name={example.icon} size={16} />{example.label}</button>)}
          </div>
        </section>}
    </main>
    {modal === "save" && <EditDialog title="Save template" submit="Save template" close={close} save={async data => {
      await api("/api/templates", { name: data.get("name"), input: taskInput() });
      navigate(null, "templates");
    }}>
      <label>Template name<input name="name" placeholder="Weekly research" required maxLength={80} /></label>
      <p>{task}</p>
      <small>Saves the task, website and settings. Visual analysis stays off until enabled for a single run.</small>
    </EditDialog>}
    {modal === "share" && run && <ShareDialog run={run} api={api} close={close} />}
    {modal === "account" && <Account close={close} />}
    {modal === "menu" && <Modal title="Navigation" drawer close={close}>{sidebar}</Modal>}
    {modal === "settings" && <RunSettings live={live} settings={settings} save={setSettings} close={close} />}
    {modal === "help" && <Modal title="Getting started" close={close}>
      <div className="guide">
        <p><strong>Demo</strong> runs a scripted task on a sample catalog. Approve the final action to save the reading list.</p>
        <p><strong>Live</strong> uses {health?.modelConfigured ? health.model : "Gemini"}. Set GEMINI_API_KEY in .env.local and restart the server to connect a model.</p>
        <p><strong>Settings</strong> limits steps, domains and approval time. Clicks, typing and selections need your approval. Leave out credentials and payment details.</p>
        <p><strong>Templates</strong> saves a task for reuse or scheduling. Scheduled runs still need your approval for interactions.</p>
        <p><strong>History</strong> lets you search, replay or delete runs. Share replay creates a read-only link that expires after seven days.</p>
        <p><strong>Usage</strong> tracks tokens and estimated model costs, including deleted runs.</p>
      </div>
    </Modal>}
  </div>;
}
