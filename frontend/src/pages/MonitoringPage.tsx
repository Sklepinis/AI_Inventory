import { Slider } from "../components/controls";
import { EDIT, useAuth } from "../hooks/useAuth";
import { Camera, Pause, Play, Square, Radio, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBanner, PageHeader, SOURCE_LABEL, StatusBadge } from "../components/ui";
import { MonitorState, useMonitor } from "../hooks/useMonitor";
import { fmtDate, http } from "../services/api";
import { Operation } from "../types";

const STATE_TEXT: Record<MonitorState, [string, string]> = {
  idle: ["Inactive", "bg-slate-200 text-slate-700"],
  running: ["Running", "bg-emerald-100 text-emerald-800"],
  paused: ["Paused", "bg-amber-100 text-amber-800"],
  interrupted: ["Interrupted", "bg-red-100 text-red-800"],
};

function Countdown({ to }: { to: number | null }) {
  const [, force] = useState(0);
  useEffect(() => { const t = setInterval(() => force((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  if (!to) return <>—</>;
  const s = Math.max(0, Math.round((to - Date.now()) / 1000));
  return <>{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</>;
}

export default function MonitoringPage() {
  const canRun = useAuth().can("monitoring", EDIT);
  const m = useMonitor();
  const video = useRef<HTMLVideoElement>(null);
  const [ops, setOps] = useState<Operation[]>([]);
  const [lastCapture, setLastCapture] = useState<string | null>(null);

  useEffect(() => {
    if (video.current) video.current.srcObject = m.stream;
  }, [m.stream]);

  useEffect(() => {
    const load = () => http.get("/api/monitoring").then((r) => { setOps(r.data.recent_operations); setLastCapture(r.data.last_capture_at); }).catch(() => {});
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [m.tick]);

  const [label, cls] = STATE_TEXT[m.state];
  const active = m.state === "running" || m.state === "paused";
  return (
    <>
      <PageHeader title="Camera monitoring" subtitle="Automatic periodic capture and recognition" />
      <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <span>Monitoring works <b>only while this app is open in the browser</b> and the camera is available. Closing the tab or window stops it - a browser cannot capture photos in the background.
          Every frame becomes a recognition operation that must be confirmed - the inventory is never changed automatically.</span>
      </div>
      <ErrorBanner message={m.error} />
      {m.message && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{m.message}</div>}

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <div className="card overflow-hidden">
          <div className="relative aspect-video bg-slate-900">
            {m.stream ? <video ref={video} autoPlay playsInline muted className="h-full w-full object-contain" />
              : <div className="grid h-full place-items-center text-slate-400"><Camera className="h-10 w-10" /></div>}
            {m.state === "running" && <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-1 text-xs font-medium text-white"><Radio className="h-3 w-3 animate-pulse" /> MONITORING</span>}
          </div>
          <div className="flex flex-wrap items-center gap-2 p-4">
            {!canRun && <span className="text-sm text-slate-500">You can see monitoring results; starting it is not part of your access role.</span>}
            {!active && canRun && <button className="btn btn-primary" onClick={m.start}><Play className="h-4 w-4" /> Start monitoring</button>}
            {m.state === "running" && <button className="btn" onClick={m.pause}><Pause className="h-4 w-4" /> Pause</button>}
            {m.state === "paused" && <button className="btn btn-primary" onClick={m.resume}><Play className="h-4 w-4" /> Resume</button>}
            {active && <button className="btn" onClick={m.stop}><Square className="h-4 w-4" /> Stop</button>}
            {m.state === "running" && <button className="btn btn-ghost" onClick={m.captureNow}>Capture now</button>}
          </div>
        </div>

        <div className="space-y-4">
          <div className="card space-y-4 p-4">
            <div className="flex items-center justify-between"><h2>Status</h2><span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${cls}`}>{label}</span></div>
            <Slider label="Capture interval" value={m.intervalMin} min={1} max={60} onChange={m.setIntervalMin} disabled={!canRun}
                    format={(v) => `every ${v} min`} marks={[[1, "1 min"], [30, "30"], [60, "60 min"]]} />
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-slate-500">Next frame in</dt><dd className="font-semibold"><Countdown to={m.nextAt} /></dd></div>
              <div><dt className="text-slate-500">Frames this session</dt><dd className="font-semibold">{m.captures}</dd></div>
              <div><dt className="text-slate-500">Waiting to be sent</dt><dd className="font-semibold">{m.pending}</dd></div>
              <div><dt className="text-slate-500">Last frame</dt><dd className="font-semibold">{fmtDate(lastCapture)}</dd></div>
            </dl>
          </div>
        </div>
      </div>

      <div className="card mt-6">
        <div className="flex items-center justify-between px-4 pt-4"><h2>Latest monitoring frames</h2>
          <Link to="/recognition-history" className="text-sm text-brand-700 hover:underline">Full history →</Link></div>
        {ops.length ? (
          <ul className="divide-y divide-slate-100/80 pt-2">
            {ops.map((o) => (
              <li key={o.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                {o.image_url && <img src={o.image_url} alt="" className="h-10 w-14 rounded object-cover" />}
                <div className="min-w-0 flex-1">
                  <div>#{o.id} · {fmtDate(o.created_at)} · {SOURCE_LABEL[o.source]}</div>
                  <div className="truncate text-slate-500">{Object.entries(o.counts).map(([n, c]) => `${n}: ${c}`).join(", ") || o.error || "—"}</div>
                </div>
                <StatusBadge status={o.status} />
                {o.status === "PENDING_REVIEW" && <Link className="btn" to={`/recognition-history?open=${o.id}`}>Review</Link>}
              </li>
            ))}
          </ul>
        ) : <p className="px-4 py-8 text-center text-sm text-slate-500">No monitoring frames yet.</p>}
      </div>
    </>
  );
}
