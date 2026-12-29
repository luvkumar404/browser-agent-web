import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { Run, RunStatus } from "@/lib/types";

const paths = {
  trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  templates: "M5 4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17l-7-5-7 5Z",
  usage: "M4 20V10m8 10V4m8 16v-7",
  user: "M20 21v-2a6 6 0 0 0-6-6h-4a6 6 0 0 0-6 6v2M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z",
  sidebar: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 4v16",
  menu: "M3 6h18M3 12h18M3 18h18",
  plus: "M5 12h14M12 5v14",
  history: "M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l3 2",
  refresh: "M20 5v5h-5M4 19v-5h5M4 9a8.5 8.5 0 0 1 16 0M20 15a8.5 8.5 0 0 1-16 0",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 9a3 3 0 1 1 4 2.83c-1 .5-1 1-1 2.17M12 17h.01",
  settings: "M3 7h4m5 0h9M3 17h9m5 0h4M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM17 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z",
  globe: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2c-5.5 5-5.5 15 0 20 5.5-5 5.5-15 0-20Z",
  live: "M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM7.8 7.8a6 6 0 0 0 0 8.4m8.4-8.4a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14",
  demo: "M9 3h6M10 3v7L4 19q-.7 2 1.5 2h13q2.2 0 1.5-2l-6-9V3M8 14h8",
  play: "M6 5q0-2 2-1l12 7q1.5 1 0 2L8 20q-2 1-2-1Z",
  pause: "M8 5v14M16 5v14",
  stop: "M6 5h12q1 0 1 1v12q0 1-1 1H6q-1 0-1-1V6q0-1 1-1Z",
  search: "M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 5.5 5.5",
  books: "M4 4v16M8 4v16M12 4v16M16 4l4 16",
  compass: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Zm-6-4-2.5 5.5L8 16l2.5-5.5z",
  chevron: "m9 5 7 7-7 7",
  check: "m5 12 4 4L19 6",
  done: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM7.5 12l3 3 6-6",
  failed: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 7v6m0 4h.01",
  stopped: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 9h6v6H9z",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2",
  loading: "M12 2a10 10 0 1 1-10 10",
  copy: "M9 8h10q2 0 2 2v9q0 2-2 2H9q-2 0-2-2v-9q0-2 2-2ZM16 5V4q0-1-1-1H4Q3 3 3 4v11q0 1 1 1",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
  browser: "M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM3 9h18M6 6.5h.01m3 0h.01",
  result: "M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h4",
  close: "m6 6 12 12M6 18 18 6",
  external: "M14 4h6v6m0-6L10 14M10 5H4v15h15v-6",
};
export type IconName = keyof typeof paths;
export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
    fill={name === "play" || name === "stop" ? "currentColor" : "none"}
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
    className={name === "loading" ? "spin" : undefined}><path d={paths[name]} /></svg>;
}

const statuses: Record<RunStatus, [string, IconName]> = {
  queued: ["Queued", "clock"], running: ["Running", "loading"], awaiting_approval: ["Needs approval", "clock"],
  succeeded: ["Finished", "done"], failed: ["Failed", "failed"], timed_out: ["Failed · Timed out", "failed"],
  cancelled: ["Stopped", "stopped"],
};
export function Status({ run }: { run: Run }) {
  const [label, icon] = statuses[run.status];
  const reply = run.approvals.some(a => a.decision === "pending" && a.kind === "clarification");
  return <span className={`status ${run.status}`}><Icon name={icon} size={15} />{reply ? "Needs reply" : label}</span>;
}

export function duration(run: Run) {
  if (!run.startedAt) return "—";
  const seconds = Math.max(0, Math.round(((run.finishedAt ? Date.parse(run.finishedAt) : Date.now()) - Date.parse(run.startedAt)) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function Modal({ title, close, children, drawer = false }: {
  title: string; close: () => void; children: ReactNode; drawer?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={ref} aria-label={title} className={drawer ? "drawer" : "modal"}
    onCancel={close} onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="modal-content">
      {!drawer && <header><h2>{title}</h2><button type="button" className="icon-btn" aria-label="Close" onClick={close}><Icon name="close" /></button></header>}
      {children}
    </div>
  </dialog>;
}
