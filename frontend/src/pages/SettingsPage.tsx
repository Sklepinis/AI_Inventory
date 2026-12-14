import { CheckCircle2, CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Slider, Switch } from "../components/controls";
import { ErrorBanner, Field, PageHeader } from "../components/ui";
import { EDIT, useAuth } from "../hooks/useAuth";
import { errMsg, http } from "../services/api";
import TrainingPanel from "../components/TrainingPanel";
import { Settings } from "../types";

export default function SettingsPage() {
  const { can, isOwner } = useAuth();
  const seeRecog = can("settings.recognition"), editRecog = can("settings.recognition", EDIT);
  const [s, setS] = useState<Settings | null>(null);
  const [conf, setConf] = useState(0.5);
  const [px, setPx] = useState(1280);
  const [weights, setWeights] = useState("");
  const [known, setKnown] = useState(true);
  const [minArea, setMinArea] = useState(1);
  const [countIsSale, setCountIsSale] = useState(true);
  const [expiryDays, setExpiryDays] = useState(30);
  const [digestHour, setDigestHour] = useState(7);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const apply = (d: Settings) => { setS(d); setConf(d.confidence_threshold); setPx(d.max_image_px); setWeights(d.model_weights); setKnown(d.known_only); setMinArea(d.min_area_pct);
    setCountIsSale(d.count_decrease_is_sale); setExpiryDays(d.expiry_warning_days); setDigestHour(d.digest_hour); };
  useEffect(() => { http.get("/api/settings").then((r) => apply(r.data)).catch((e) => setError(errMsg(e))); }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault(); setError(""); setSaved(false);
    try { apply((await http.put("/api/settings", { confidence_threshold: conf, max_image_px: px, model_weights: weights.trim(), known_only: known, min_area_pct: minArea,
      count_decrease_is_sale: countIsSale, expiry_warning_days: expiryDays, digest_hour: digestHour })).data); setSaved(true); }
    catch (err) { setError(errMsg(err)); }
  }

  return (
    <>
      <PageHeader title="Settings" subtitle="Recognition parameters of your organization and the AI model" />
      <ErrorBanner message={error} />
      {seeRecog && <div className="grid gap-6 lg:grid-cols-2">
        <form onSubmit={save} className="card space-y-4 p-5">
          <h2>Recognition</h2>
          <fieldset disabled={!editRecog} className="space-y-4">
          <Slider label="Confidence threshold" value={conf} min={0.05} max={0.95} step={0.05} onChange={setConf}
                  format={(v) => `${Math.round(v * 100)}%`} marks={[[0.05, "5%"], [0.5, "50%"], [0.95, "95%"]]}
                  hint="Detections below this confidence are shown as Unknown and must be resolved in the review." />
          <Switch checked={known} onChange={setKnown} label="Only count objects from my categories"
                  hint="Ignores people, furniture and anything else that has no category with that model class. Can be changed per photo." />
          <Slider label="Ignore objects smaller than" value={minArea} min={0} max={20} step={0.5} onChange={setMinArea}
                  format={(v) => (v === 0 ? "off" : `${v}% of image`)} marks={[[0, "off"], [10, "10%"], [20, "20%"]]}
                  hint="Removes tiny background objects. 0 keeps everything the model finds." />
          <Switch checked={countIsSale} onChange={setCountIsSale} label="A lower AI count means the difference was sold"
                  hint="On: confirming a recognition that counts fewer units than in stock records a sale. Off: it is recorded as a count correction (shrinkage)." />
          <h2 className="!mt-6">Stock & e-mails</h2>
          <Slider label="Warn about expiry" value={expiryDays} min={1} max={180} onChange={setExpiryDays}
                  format={(v) => `${v} days ahead`} marks={[[1, "1 d"], [90, "90"], [180, "180 d"]]}
                  hint="Batches expiring within this period appear in Expiring soon, in the reports and in the daily e-mail." />
          <Slider label="Daily summary e-mail" value={digestHour} min={0} max={23} onChange={setDigestHour}
                  format={(v) => `after ${String(v).padStart(2, "0")}:00 UTC`} marks={[[0, "00"], [12, "12"], [23, "23"]]}
                  hint="Low stock, expiring batches and recognitions to confirm - each person chooses what they get in their profile." />
          <Field label="Maximum image dimension (px)">
            <input className="input" type="number" min={320} max={4608} value={px} onChange={(e) => setPx(Number(e.target.value))} />
          </Field>
          <Field label="Model weights file (shared by all organizations)">
            <input className="input" value={weights} onChange={(e) => setWeights(e.target.value)} placeholder="yolo11n.pt or ./models/best.pt"
                   disabled={!isOwner} title={isOwner ? undefined : "Only the platform owner can change the AI model"} />
          </Field>
          </fieldset>
          {editRecog ? <div className="flex items-center gap-3">
            <button className="btn btn-primary">Save</button>
            {saved && <span className="text-sm text-emerald-700">Saved</span>}
          </div> : <p className="text-xs text-slate-500">You can see these settings but not change them.</p>}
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
      </div>}
      {can("settings.training") && <TrainingPanel />}
    </>
  );
}
