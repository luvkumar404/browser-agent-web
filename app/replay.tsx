import { useEffect, useState } from "react";
import { publicReplay, type Replay } from "@/lib/workspace";
import type { Run } from "@/lib/types";
import type { Api } from "./requests";
import { Result } from "./inspector";
import { Icon, Modal } from "./ui";

function Timeline({ replay }: { replay: Replay }) {
  const [index, select] = useState(0);
  const step = replay.steps[index];
  return <div className="timeline">
    <h2>{replay.task}</h2>
    {step && <>
      <header><strong>Step {step.index} of {replay.steps.length}</strong>
        <div className="actions">
          <button className="secondary" disabled={!index} onClick={() => select(index - 1)}>Previous</button>
          <button className="secondary" disabled={index + 1 >= replay.steps.length} onClick={() => select(index + 1)}>Next</button>
        </div>
      </header>
      <div className="replay-step" aria-live="polite">
        <small>{step.tool} · {step.durationMs} ms · {step.success === undefined ? "Interrupted" : step.success ? "Completed" : "Failed"}</small>
        <p>{step.summary}</p>
      </div>
    </>}
    <h3>Result · {replay.status.replaceAll("_", " ")}</h3>
    {replay.result !== undefined ? <div className="result"><Result value={replay.result} /></div>
      : <p>No result was recorded.</p>}
  </div>;
}

export function PublicReplay({ token }: { token: string }) {
  const [replay, setReplay] = useState<Replay>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/replay", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
      credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: controller.signal,
    }).then(async response => {
      if (!response.ok) throw new Error();
      setReplay(await response.json());
    }).catch(() => { if (!controller.signal.aborted) setError("Replay unavailable. The link may have expired or been revoked."); });
    return () => controller.abort();
  }, [token]);
  return <main className="replay-page">
    <header><button onClick={() => { location.hash = ""; }}>Browser Agent</button><small>Shared replay · Read only</small></header>
    {replay ? <Timeline replay={replay} /> : <p role="status">{error || "Loading replay…"}</p>}
  </main>;
}

type Link = { token?: string; expires: string | null };
export function ShareDialog({ api, run, close }: { api: Api; run: Run; close: () => void }) {
  const path = "/api/runs/" + run.id + "/share";
  const [link, setLink] = useState<Link>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    api<Link>(path).then(setLink).catch(() => setNotice("Could not check sharing status."));
  }, [api, path]);
  async function change(action: "create" | "revoke") {
    setBusy(true);
    try {
      setLink(await api<Link>(path, { action }));
      setNotice(action === "revoke" ? "Link revoked." : "");
    } catch { setNotice("Could not update sharing."); }
    finally { setBusy(false); }
  }
  const active = link?.expires && new Date(link.expires) > new Date();
  const url = link?.token ? location.origin + "/#replay=" + link.token : "";
  return <Modal title="Share replay" close={close}>
    <div className="config">
      <p>Anyone with the link can see the task, step summaries and final result for seven days. Check for private details before sharing.</p>
      <details><summary>Preview shared content</summary><Timeline replay={publicReplay(run)} /></details>
      {active && <small>Expires {new Date(link.expires!).toLocaleString()}. Creating another link revokes this one.</small>}
      {url && <label>Replay link<input readOnly value={url} onFocus={e => e.target.select()} /></label>}
      <div className="actions">
        {url ? <button className="primary" onClick={async () => {
          try { await navigator.clipboard.writeText(url); setNotice("Link copied."); }
          catch { setNotice("Select and copy the link above."); }
        }}><Icon name="copy" />Copy link</button> :
          <button className="primary" disabled={!link || busy} onClick={() => change("create")}>{active ? "Replace link" : "Create link"}</button>}
        {active && <button className="secondary stop" disabled={busy} onClick={() => change("revoke")}>Revoke link</button>}
      </div>
      {notice && <small role="status">{notice}</small>}
    </div>
  </Modal>;
}
