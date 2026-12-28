import { useState } from "react";
import { terminal, type Run } from "@/lib/types";
import { Icon, Status, duration } from "./ui";
import { EditDialog } from "./library";
import type { Api } from "./requests";

export type Summary = Run & { stepCount: number };

export function History({ items, notice, open, refresh, api }: {
  items: Summary[]; notice: string; open: (id: string) => void; refresh: () => Promise<void>; api: Api;
}) {
  const [query, search] = useState("");
  const [status, filter] = useState("");
  const [mode, choose] = useState("");
  const [remove, setRemove] = useState<Summary | "all">();
  const visible = items.filter(item => (!mode || mode === item.mode) && (!status || status === item.status)
    && [item.task, item.startUrl, item.templateName, item.mode].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const clear = remove === "all";
  return <section className="history-page">
    <header><h1>History</h1><div className="actions">
      <button className="secondary" onClick={refresh}><Icon name="refresh" size={16} />Refresh</button>
      <button className="secondary stop" disabled={!items.some(i => terminal(i.status))} onClick={() => setRemove("all")}>Clear history</button>
    </div></header>
    <div className="filters">
      <label><Icon name="search" /><input type="search" aria-label="Search history" placeholder="Search tasks, websites or templates" value={query} onChange={e => search(e.target.value)} /></label>
      <select aria-label="Filter by status" value={status} onChange={e => filter(e.target.value)}>
        <option value="">All statuses</option><option value="succeeded">Finished</option><option value="failed">Failed</option>
        <option value="timed_out">Timed out</option><option value="cancelled">Stopped</option><option value="running">Running</option>
        <option value="awaiting_approval">Needs input</option><option value="queued">Queued</option>
      </select>
      <select aria-label="Filter by mode" value={mode} onChange={e => choose(e.target.value)}>
        <option value="">All modes</option><option value="live">Live</option><option value="demo">Demo</option>
      </select>
    </div>
    {notice && <p role="status">{notice}</p>}
    {visible.length === 0 && !notice && <p>{items.length ? "No matching runs." : "No runs yet."}</p>}
    {visible.length > 0 && <div className="table-scroll">
      <table><thead><tr>{["Task", "Status", "Steps", "Duration", "Tokens", "Created", ""].map(key => <th key={key}>{key}</th>)}</tr></thead>
        <tbody>{visible.map(item => <tr key={item.id}>
          <td><button onClick={() => open(item.id)}>{item.templateName && <small>Scheduled · {item.templateName}</small>}{item.mode === "demo" && <small>Demo · Sample data</small>}{item.task}</button></td>
          <td><Status run={item} /></td>
          <td>{item.stepCount}</td><td>{duration(item)}</td>
          <td>{(item.tokensIn + item.tokensOut).toLocaleString()}</td>
          <td>{new Date(item.createdAt).toLocaleString()}</td>
          <td>{terminal(item.status) && <button className="icon-btn" aria-label="Delete run" title="Delete run" onClick={() => setRemove(item)}><Icon name="trash" size={17} /></button>}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {remove && <EditDialog title={clear ? "Clear history?" : "Delete run?"} submit={clear ? "Clear history" : "Delete run"} danger
      close={() => setRemove(undefined)} save={async () => {
        await api(clear ? "/api/runs/clear" : "/api/runs/" + remove.id + "/delete", {});
        await refresh();
      }}>
      <p>{clear ? "Delete every finished, failed or stopped run, including those hidden by filters? Active runs and schedules will continue." :
        "Delete “" + remove.task + "”?"}</p>
      <small>This removes the results and screenshots, revokes replay links and keeps usage totals. This cannot be undone.</small>
    </EditDialog>}
  </section>;
}
