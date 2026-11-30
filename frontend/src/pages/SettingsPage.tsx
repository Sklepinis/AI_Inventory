import { CheckCircle2, CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { ErrorBanner, Field, PageHeader } from "../components/ui";
import { errMsg, http } from "../services/api";
import TrainingPanel from "../components/TrainingPanel";
import { Settings } from "../types";

export default function SettingsPage() {
  const [s, setS] = useState<Settings | null>(null);
  const [conf, setConf] = useState(0.5);
  const [px, setPx] = useState(1280);
  const [weights, setWeights] = useState("");
  const [known, setKnown] = useState(true);
  const [minArea, setMinArea] = useState(1);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const apply = (d: Settings) => { setS(d); setConf(d.confidence_threshold); setPx(d.max_image_px); setWeights(d.model_weights); setKnown(d.known_only); setMinArea(d.min_area_pct); };
  useEffect(() => { http.get("/api/settings").then((r) => apply(r.data)).catch((e) => setError(errMsg(e))); }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault(); setError(""); setSaved(false);
    try { apply((await http.put("/api/settings", { confidence_threshold: conf, max_image_px: px, model_weights: weights.trim(), known_only: known, min_area_pct: minArea })).data); setSaved(true); }
    catch (err) { setError(errMsg(err)); }
  }

  return (
    <>
      <PageHeader title="Settings" subtitle="Recognition parameters and the AI model" />
      <ErrorBanner message={error} />
      <div className="grid gap-6 lg:grid-cols-2">
        <form onSubmit={save} className="card space-y-4 p-5">
          <h2>Recognition</h2>
          <label className="block">
            <span className="label">Confidence threshold: {Math.round(conf * 100)}%</span>
            <input type="range" min={0.05} max={0.95} step={0.05} value={conf} onChange={(e) => setConf(Number(e.target.value))} className="w-full accent-emerald-600" />
            <span className="text-xs text-slate-500">Detections with lower confidence are marked as doubtful and highlighted in the review.</span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={known} onChange={(e) => setKnown(e.target.checked)} />
            <span><b>Only count objects from my categories</b> (default)<span className="block text-xs text-slate-500">Ignores people, furniture and anything else the model sees that has no category with that YOLO class. Can be overridden per photo.</span></span>
          </label>
          <label className="block">
            <span className="label">Ignore objects smaller than: {minArea}% of the image</span>
            <input type="range" min={0} max={20} step={0.5} value={minArea} onChange={(e) => setMinArea(Number(e.target.value))} className="w-full accent-emerald-600" />
            <span className="text-xs text-slate-500">Removes tiny background objects. 0 keeps everything the model finds.</span>
          </label>
          <Field label="Maximum image dimension (px)">
            <input className="input" type="number" min={320} max={4608} value={px} onChange={(e) => setPx(Number(e.target.value))} />
          </Field>
          <Field label="Model weights file">
            <input className="input" value={weights} onChange={(e) => setWeights(e.target.value)} placeholder="yolo11n.pt or ./models/best.pt" />
          </Field>
          <div className="flex items-center gap-3">
            <button className="btn btn-primary">Save</button>
            {saved && <span className="text-sm text-emerald-700">Saved</span>}
          </div>
        </form>

        {s && (
          <div className="card space-y-3 p-5">
            <h2>AI model</h2>
            <div className={`flex items-start gap-2 rounded-lg px-3 py-2 text-sm ${s.model.error ? "bg-red-50 text-red-800" : s.model.loaded ? "bg-emerald-50 text-emerald-900" : "bg-slate-100 text-slate-700"}`}>
              {s.model.error ? <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
              <span>{s.model.error ?? (s.model.loaded ? "The model is loaded and ready." : "The model will be loaded on the first recognition.")}</span>
            </div>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt className="text-slate-500">Active weights</dt><dd className="font-medium">{s.model.weights}</dd>
              <dt className="text-slate-500">Type</dt><dd className="font-medium">{s.model.is_custom ? "Custom model" : "Demonstration COCO model"}</dd>
            </dl>
            {!s.model.is_custom && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                The demonstration model only recognises 80 generic COCO classes (e.g. bottle, cup, book, laptop). Specific warehouse
                products need a model trained on your own data. Enter its file above (or set the <code>YOLO_MODEL_PATH</code> environment variable).
              </p>
            )}
          </div>
        )}
      </div>
      <TrainingPanel />
    </>
  );
}
