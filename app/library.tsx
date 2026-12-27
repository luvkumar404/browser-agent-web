import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useClerk } from "@clerk/react";
import { totals, type TaskInput, type Template, type Usage } from "@/lib/workspace";
import type { Api } from "./requests";
import { Icon, Modal } from "./ui";

type Close = { close: () => void };
export function Account({ close }: Close) {
  const clerk = useClerk();
  const [failed, setFailed] = useState(false);
  return <Modal title="Account" close={close}>
    <div className="config">
      <p>{clerk.user?.primaryEmailAddress?.emailAddress || clerk.user?.fullName || "Signed in"}</p>
      <button className="secondary" onClick={() => { close(); clerk.openUserProfile(); }}>Manage account</button>
      <button className="secondary stop" onClick={() => clerk.signOut({ redirectUrl: "/" }).catch(() => setFailed(true))}>Sign out</button>
      {failed && <p role="alert">Sign-out failed. Please try again.</p>}
    </div>
  </Modal>;
}

export function EditDialog({ title, submit, children, save, close, danger }: Close & {
  title: string; submit: string; children: ReactNode; save: (form: FormData) => Promise<void>; danger?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <Modal title={title} close={close}>
    <form className="config" onSubmit={async event => {
      event.preventDefault();
      setBusy(true);
      try { await save(new FormData(event.currentTarget)); close(); }
      catch (e) { setError(e instanceof Error ? e.message : "Request failed."); }
      finally { setBusy(false); }
    }}>
      {children}
      {error && <p className="alert error" role="alert">{error}</p>}
      <div className="actions">
        <button className="secondary" type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className={danger ? "primary danger" : "primary"} type="submit" disabled={busy}>{submit}</button>
      </div>
    </form>
  </Modal>;
}

function useList<T>(api: Api, path: string) {
  const [items, setItems] = useState<T[]>();
  const [error, setError] = useState("");
  const refresh = useCallback(() => api<T[]>(path)
    .then(rows => { setItems(rows); setError(""); })
    .catch(() => setError("Could not load this page. Try refreshing.")), [api, path]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 30000);
    return () => clearInterval(timer);
  }, [refresh]);
  return { items, refresh, error };
}

function localTime(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function Templates({ api, load, newTask, open }: {
  api: Api; load: (input: TaskInput) => void; newTask: () => void; open: (id: string) => void;
}) {
  const { items, refresh, error } = useList<Template>(api, "/api/templates");
  const [dialog, setDialog] = useState<{ item: Template; action: "schedule" | "delete" | "stop" }>();
  const close = () => setDialog(undefined);
  const item = dialog?.item;
  const suggested = new Date();
  suggested.setHours(suggested.getHours() + 1);
  const path = "/api/templates/" + item?.id;
  return <section className="library">
    <header><h1>Templates</h1><button className="secondary" onClick={refresh}><Icon name="refresh" size={16} />Refresh</button></header>
    {error && <p className="alert error" role="alert">{error}</p>}
    {!items && !error && <p>Loading templates…</p>}
    {!items?.length && items && <div className="blank-state">
      <h2>Save a task to use again</h2>
      <p>Choose Save template in the task composer. You can then schedule it or reuse it with different settings.</p>
      <button className="primary" onClick={newTask}>Create a task</button>
    </div>}
    {items?.map(t => <article key={t.id} className="template">
      <div>
        <h2>{t.name}</h2>
        <p>{t.input.task}</p>
        <small>{t.input.mode === "demo" ? "Demo" : t.input.startUrl || "Live"} · {t.input.config.maxSteps} steps max</small>
        {t.nextAt && <p className="next-time"><Icon name="clock" size={16} />Next run {new Date(t.nextAt).toLocaleString()} · {t.repeat}</p>}
        {t.lastError && <p role="alert" className="step-error">Schedule paused. {t.lastError}</p>}
        {t.lastRunId && <button className="last-run" onClick={() => open(t.lastRunId!)}>View last run</button>}
      </div>
      <div className="actions">
        <button className="primary" onClick={() => load(t.input)}>Use template</button>
        <button className="secondary" onClick={() => setDialog({ item: t, action: "schedule" })}>{t.nextAt ? "Reschedule" : "Schedule"}</button>
        {t.nextAt && <button className="secondary" onClick={() => setDialog({ item: t, action: "stop" })}>Stop schedule</button>}
        <button className="icon-btn" aria-label={"Delete template " + t.name} onClick={() => setDialog({ item: t, action: "delete" })}><Icon name="trash" /></button>
      </div>
    </article>)}
    {item && dialog?.action === "schedule" && <EditDialog title="Schedule task" submit="Save schedule" close={close} save={async data => {
      const nextAt = new Date(String(data.get("start"))).toISOString();
      await api(path + "/schedule", { nextAt, repeat: data.get("repeat") });
      await refresh();
    }}>
      <strong>{item.name}</strong>
      <label>Start time<input type="datetime-local" name="start" required min={localTime(new Date())}
        defaultValue={localTime(item.nextAt ? new Date(item.nextAt) : suggested)} /></label>
      <label>Repeat<select name="repeat" defaultValue={item.repeat}>
        <option value="once">Once</option><option value="daily">Every 24 hours</option><option value="weekly">Every 7 days</option>
      </select></label>
      <small>Times shown in {Intl.DateTimeFormat().resolvedOptions().timeZone}. Runs continue after you sign out and count toward limits. Live runs can incur charges. Open History to approve actions before they expire.</small>
    </EditDialog>}
    {item && dialog?.action === "delete" && <EditDialog title="Delete template?" submit="Delete template" danger close={close}
      save={async () => { await api(path + "/delete", {}); await refresh(); }}>
      <p>Delete “{item.name}” and its schedule? Existing runs will stay in History.</p>
    </EditDialog>}
    {item && dialog?.action === "stop" && <EditDialog title="Stop schedule?" submit="Stop schedule" close={close}
      save={async () => { await api(path + "/schedule", { nextAt: null, repeat: "once" }); await refresh(); }}>
      <p>Stop future runs of “{item.name}”? Runs already in progress will continue.</p>
    </EditDialog>}
  </section>;
}

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 });
export function Dashboard({ api }: { api: Api }) {
  const { items, refresh, error } = useList<Usage>(api, "/api/usage");
  const [days, setDays] = useState(30);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - days + 1);
  const rows = items?.filter(row => !days || new Date(row.createdAt) >= start) || [];
  const { input, output, cost, unpriced, models } = totals(rows);
  const total = input + output;
  return <section className="library usage">
    <header><h1>Usage</h1>
      <div className="actions"><select aria-label="Usage period" value={days} onChange={e => setDays(Number(e.target.value))}>
        <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={0}>All time</option>
      </select><button className="icon-btn" aria-label="Refresh usage" onClick={refresh}><Icon name="refresh" /></button></div>
    </header>
    {error && <p role="alert" className="alert error">{error}</p>}
    {!items && !error && <p>Loading usage…</p>}
    {items && <>
      <div className="usage-head">
        <div><h2>Total tokens</h2><strong>{total.toLocaleString()}</strong><p>{rows.length} {rows.length === 1 ? "run" : "runs"}</p></div>
        <div><h2>Estimated cost</h2><strong>{total && total === unpriced ? "Unavailable" : money.format(cost)}</strong><p>USD · Model usage</p></div>
      </div>
      <div className="token-bar" data-empty={!total} aria-hidden="true"><div style={{ width: total ? (input / total * 100) + "%" : 0 }} /></div>
      <div className="legend"><span>{input.toLocaleString()} input</span><span>{output.toLocaleString()} output</span></div>
      {models.size ? <div className="table-scroll"><table>
        <thead><tr><th>Model</th><th>Input</th><th>Output</th><th>Est. cost</th></tr></thead>
        <tbody>{[...models].map(([model, group]) => <tr key={model}>
          <td>{model}</td><td>{group.input.toLocaleString()}</td><td>{group.output.toLocaleString()}</td>
          <td>{group.cost === null ? "Unavailable" : money.format(group.cost)}</td>
        </tr>)}</tbody>
      </table></div> : <p>No model calls recorded in this period. Demo tasks use no model tokens.</p>}
      <small>Includes deleted runs. Estimates use paid model rates and exclude free allowances and storage.
        {unpriced > 0 && " " + unpriced.toLocaleString() + " tokens have no recorded price and are excluded from cost."}</small>
    </>}
  </section>;
}
