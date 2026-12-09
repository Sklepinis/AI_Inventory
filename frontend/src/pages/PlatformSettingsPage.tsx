import { CheckCircle2, CircleAlert, GraduationCap, Terminal } from "lucide-react";
import { useEffect, useState } from "react";
import { ErrorBanner, Field, PageHeader } from "../components/ui";
import { errMsg, http } from "../services/api";

interface ModelState { model_weights: string; active: string; loaded: boolean; error: string | null }
interface Learning {
  organizations: { id: number; name: string; images: number; boxes: number; corrected: number; taught: number; classes: number }[];
  classes: { name: string; boxes: number; images: number; organizations: number }[];
  target: number; minimum: number; command: string;
}

/** Platform owner: the AI model is shared by every organization. */
export default function PlatformSettingsPage() {
  const [m, setM] = useState<ModelState | null>(null);
  const [weights, setWeights] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [learn, setLearn] = useState<Learning | null>(null);
  useEffect(() => { http.get("/api/platform/training").then((r) => setLearn(r.data)).catch(() => {}); }, []);
  const apply = (d: ModelState) => { setM(d); setWeights(d.model_weights); };
  useEffect(() => { http.get("/api/platform/model").then((r) => apply(r.data)).catch((e) => setError(errMsg(e))); }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault(); setError(""); setSaved(false);
    try { apply((await http.put("/api/platform/model", { model_weights: weights.trim() })).data); setSaved(true); }
    catch (err) { setError(errMsg(err)); }
  }

  return (
    <>
      <PageHeader title="Platform settings" subtitle="Settings shared by every organization" />
      <ErrorBanner message={error} />
      <div className="grid gap-6 lg:grid-cols-2">
        <form onSubmit={save} className="card space-y-4 p-5">
          <h2>AI model</h2>
          <p className="text-sm text-slate-500">All organizations use this model. Each organization sets its own confidence threshold and filters in its own Settings.</p>
          <Field label="Model weights file">
            <input className="input" value={weights} onChange={(e) => setWeights(e.target.value)} placeholder="yolo11m.pt or ./models/general-everyday.pt" />
          </Field>
          <div className="flex items-center gap-3"><button className="btn btn-primary">Save</button>{saved && <span className="text-sm text-emerald-700">Saved</span>}</div>
        </form>
        {m && (
          <div className="card space-y-3 p-5">
            <h2>Status</h2>
            <div className={`flex items-start gap-2 rounded-lg px-3 py-2 text-sm ${m.error ? "bg-red-50 text-red-800" : m.loaded ? "bg-emerald-50 text-emerald-900" : "bg-slate-100 text-slate-700"}`}>
              {m.error ? <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
              <span>{m.error ?? (m.loaded ? "The model is loaded and ready." : "The model will be loaded on the next recognition.")}</span>
            </div>
            <dl className="grid grid-cols-2 gap-2 text-sm"><dt className="text-slate-500">Active weights</dt><dd className="font-medium">{m.active}</dd></dl>
          </div>
        )}
      </div>

      {learn && (
        <section className="card mt-6 p-5">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl text-white" style={{ background: "var(--hero)" }}><GraduationCap className="h-5 w-5" /></span>
            <div>
              <h2>Learning from your organizations</h2>
              <p className="mt-1 text-sm text-slate-500">Every recognition a user confirms (with their corrections) and every "Teach the AI" photo is a labelled example.
                Training on them makes the shared model better at exactly the items your organizations stock.</p>
            </div>
          </div>
          <div className="mt-5 grid gap-6 lg:grid-cols-2">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="table-head"><tr><th className="th">Organization</th><th className="th text-right">Photos</th><th className="th text-right">Corrections</th><th className="th text-right">Taught</th></tr></thead>
                <tbody className="divide-y divide-slate-100/80">
                  {learn.organizations.map((o) => (
                    <tr key={o.id}><td className="td font-medium">{o.name}</td><td className="td text-right tabular-nums">{o.images}</td>
                      <td className="td text-right tabular-nums">{o.corrected}</td><td className="td text-right tabular-nums">{o.taught}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <div className="mb-2 text-sm font-semibold text-slate-700">Examples per class <span className="font-normal text-slate-400">(aim for {learn.target}+)</span></div>
              {learn.classes.length ? (
                <ul className="space-y-2.5">
                  {learn.classes.slice(0, 10).map((c) => (
                    <li key={c.name}>
                      <div className="mb-1 flex justify-between text-sm"><span className="text-slate-700">{c.name}</span><span className="tabular-nums text-slate-500">{c.boxes} / {learn.target}</span></div>
                      <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="bar-grow h-full rounded-full"
                        style={{ width: `${Math.min(100, (c.boxes / learn.target) * 100)}%`, background: c.boxes >= learn.target ? "#10b981" : c.boxes >= learn.minimum ? "linear-gradient(90deg,#f7914a,#ef5b78)" : "rgb(var(--s400))" }} /></div>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-slate-500">Nothing yet - confirmed recognitions and taught items appear here.</p>}
            </div>
          </div>
          <div className="mt-5 rounded-2xl bg-slate-900 p-4 text-sm" style={{ color: "rgb(var(--surface))" }}>
            <div className="mb-1 flex items-center gap-2 font-semibold"><Terminal className="h-4 w-4" /> Train on the server (GPU recommended), in the backend folder:</div>
            <code className="block select-all font-mono text-xs opacity-90">{learn.command}</code>
            <p className="mt-2 text-xs opacity-70">It installs models/learned.pt - then set it above as the model weights file (Docker: /srv/models/learned.pt).</p>
          </div>
        </section>
      )}
    </>
  );
}
