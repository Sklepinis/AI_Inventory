import { Download, GraduationCap } from "lucide-react";
import { useEffect, useState } from "react";
import { downloadFile, errMsg, http } from "../services/api";
import { TrainingStats } from "../types";
import { ErrorBanner } from "./ui";

/** How much labelled data the confirmed photos provide, and a download for training the model. */
export default function TrainingPanel() {
  const [s, setS] = useState<TrainingStats | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { http.get("/api/training/stats").then((r) => setS(r.data)).catch((e) => setError(errMsg(e))); }, []);

  async function download() {
    setBusy(true); setError("");
    try { await downloadFile("/api/training/export", {}, "training_dataset.zip"); }
    catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }
  const tone = (n: number) => (s && n >= s.target ? "bg-emerald-500" : s && n >= s.minimum ? "bg-amber-500" : "bg-red-500");

  return (
    <section className="card mt-6 space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2"><GraduationCap className="h-5 w-5 text-brand-600" /> Training data</h2>
        <button className="btn" onClick={download} disabled={busy || !s?.images}><Download className="h-4 w-4" /> Download training dataset (ZIP)</button>
      </div>
      <ErrorBanner message={error} />
      {s && (
        <>
          <p className="text-sm text-slate-600">
            Every photo you <b>confirm</b> becomes a training example - including your label corrections.
            You have <b>{s.images}</b> confirmed photo{s.images === 1 ? "" : "s"} with <b>{s.boxes}</b> labelled object{s.boxes === 1 ? "" : "s"}
            {s.corrected > 0 && <>, of which <b>{s.corrected}</b> had a corrected label</>}.
          </p>
          {s.classes.length ? (
            <ul className="space-y-3">
              {s.classes.map((c) => (
                <li key={c.name}>
                  <div className="mb-1.5 flex justify-between text-sm"><span className="text-slate-700">{c.name}</span>
                    <span className="tabular-nums text-slate-500"><b className="text-slate-900">{c.boxes}</b> / {s.target} objects · {c.images} photos</span></div>
                  <div className="h-2 rounded-full bg-slate-100"><div className={`h-2 rounded-full ${tone(c.boxes)}`} style={{ width: `${Math.min(100, (c.boxes / s.target) * 100)}%` }} /></div>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-slate-500">No labelled photos yet - confirm some recognitions first.</p>}
          <p className="text-xs text-slate-500">
            Aim for about {s.target} objects per class, from varied angles and lighting, with similar classes (for example cup and bottle) equally represented.
            {s.ready ? " You have enough to train." : " Red: too few - amber: getting there - green: enough."}
          </p>
          <details className="rounded-xl bg-slate-50 p-3 text-sm">
            <summary className="cursor-pointer font-medium text-slate-700">How to train on your PC</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-slate-600">
              <li>Download the dataset above.</li>
              <li>In a terminal: <code className="rounded bg-slate-200/70 px-1">cd backend</code>, then activate the environment (<code className="rounded bg-slate-200/70 px-1">.venv\Scripts\activate</code>).</li>
              <li>Run <code className="rounded bg-slate-200/70 px-1">python -m scripts.train --zip "C:\Users\you\Downloads\training_dataset.zip"</code> (uses the GPU automatically).</li>
              <li>When it finishes, set <b>Model weights file</b> above to the path it prints (e.g. <code className="rounded bg-slate-200/70 px-1">./models/custom_….pt</code>; in Docker <code className="rounded bg-slate-200/70 px-1">/srv/models/custom_….pt</code>) and save.</li>
            </ol>
          </details>
        </>
      )}
    </section>
  );
}
