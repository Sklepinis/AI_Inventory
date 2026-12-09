import { CheckCircle2, CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { ErrorBanner, Field, PageHeader } from "../components/ui";
import { errMsg, http } from "../services/api";

interface ModelState { model_weights: string; active: string; loaded: boolean; error: string | null }

/** Platform owner: the AI model is shared by every organization. */
export default function PlatformSettingsPage() {
  const [m, setM] = useState<ModelState | null>(null);
  const [weights, setWeights] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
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
    </>
  );
}
