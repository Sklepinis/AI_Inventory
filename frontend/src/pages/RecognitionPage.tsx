import { Camera, FlipHorizontal, ImagePlus, Loader2, ScanSearch, Trash2, UploadCloud, Video, VideoOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import ReviewPanel from "../components/ReviewPanel";
import { ErrorBanner, PageHeader } from "../components/ui";
import { EDIT, useAuth } from "../hooks/useAuth";
import { useCamera } from "../hooks/useCamera";
import { useCatalog } from "../hooks/useCatalog";
import { useTrackedOperation } from "../hooks/useTrackedOperation";
import { errMsg, http } from "../services/api";
import { Item, RetryOptions } from "../types";

const MAX_MB = 10;

function validate(f: File): string | null {
  if (!["image/jpeg", "image/png"].includes(f.type)) return "Only JPG and PNG files are supported.";
  if (f.size > MAX_MB * 1024 * 1024) return `Failas didesnis nei ${MAX_MB} MB.`;
  if (f.size === 0) return "The file is empty.";
  return null;
}

export default function RecognitionPage() {
  const { categories, locations, reload } = useCatalog();
  const { op, setOp } = useTrackedOperation();
  const [tab, setTab] = useState<"upload" | "camera">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const [lowStock, setLowStock] = useState<Item[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const cam = useCamera();
  const canCamera = useAuth().can("recognition.camera", EDIT);
  const [focus, setFocus] = useState<"all" | "single">("all");
  const [knownOnly, setKnownOnly] = useState(true);

  useEffect(() => { http.get("/api/settings").then((r) => setKnownOnly(r.data.known_only)).catch(() => {}); }, []);

  useEffect(() => {
    if (!file) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function pick(f: File | undefined | null) {
    if (!f) return;
    const v = validate(f);
    if (v) { setError(v); return; }
    setError(""); setFile(f); setOp(null);
  }

  async function send(blob: Blob, name: string, source: "upload" | "camera") {
    setError(""); setProgress(0); setOp(null); setLowStock([]);
    const fd = new FormData();
    fd.append("file", blob, name);
    fd.append("focus", focus);
    fd.append("known_only", String(knownOnly));
    try {
      const r = await http.post(`/api/recognition/${source}`, fd, {
        onUploadProgress: (e) => setProgress(e.total ? Math.round((e.loaded / e.total) * 100) : null),
      });
      setOp(r.data);
    } catch (e) { setError(errMsg(e)); } finally { setProgress(null); }
  }

  async function shoot() {
    try { const b = await cam.capture(); setFile(new File([b], "camera.jpg", { type: "image/jpeg" })); cam.stop(); }
    catch (e) { setError(errMsg(e)); }
  }

  const uploading = progress !== null;
  const processing = op?.status === "PROCESSING";

  async function retry(opts?: RetryOptions) {
    if (!op) return;
    try { setOp((await http.post(`/api/recognition/${op.id}/retry`, opts ?? {})).data); } catch (e) { setError(errMsg(e)); }
  }

  return (
    <>
      <PageHeader title="AI recognition" subtitle="Upload or photograph your inventory - the AI counts the objects. The inventory is only changed after you confirm." />
      <ErrorBanner message={error} onClose={() => setError("")} />

      <div className="card mb-6 p-4">
        <div className="mb-4 inline-flex rounded-full bg-slate-100 p-1 text-sm" role="tablist">
          {([["upload", "Upload a photo", ImagePlus], ["camera", "Use the camera", Camera]] as const).filter(([k]) => k !== "camera" || canCamera).map(([k, label, Icon]) => (
            <button key={k} role="tab" aria-selected={tab === k}
                    className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 font-medium transition ${tab === k ? "bg-white shadow-sm" : "text-slate-500"}`}
                    onClick={() => { setTab(k); if (k === "upload") cam.stop(); }}>
              <Icon className="h-4 w-4" /> {label}
            </button>
          ))}
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl bg-slate-50 px-3 py-2.5 text-sm">
          <div className="flex items-center gap-2">
            <span className="text-slate-500">Count:</span>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5" role="group" aria-label="What to count">
              {([["all", "All items"], ["single", "One item"]] as const).map(([k, label]) => (
                <button key={k} aria-pressed={focus === k} onClick={() => setFocus(k)}
                        className={`rounded-md px-3 py-1 text-xs font-medium ${focus === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>{label}</button>
              ))}
            </div>
          </div>
          <label className="flex items-center gap-2" title="Ignore people, furniture and anything that is not one of your categories">
            <input type="checkbox" checked={knownOnly} onChange={(e) => setKnownOnly(e.target.checked)} />
            Only my categories
          </label>
          <span className="text-xs text-slate-400">{focus === "single" ? "Counts just the main object in the photo." : "Counts every matching object."}</span>
        </div>

        {tab === "upload" && !file && (
          <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
               onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files[0]); }}
               onClick={() => input.current?.click()} role="button" tabIndex={0}
               onKeyDown={(e) => e.key === "Enter" && input.current?.click()}
               className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-12 text-center transition ${drag ? "border-brand-500 bg-brand-50" : "border-slate-300 hover:bg-slate-50"}`}>
            <UploadCloud className="h-10 w-10 text-slate-400" />
            <p className="font-medium">Drag a photo here or click to choose</p>
            <p className="text-sm text-slate-500">JPG or PNG, up to {MAX_MB} MB</p>
            <input ref={input} type="file" accept="image/jpeg,image/png" hidden
                   onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
          </div>
        )}

        {tab === "camera" && !file && (
          <div className="space-y-3">
            {!cam.active ? (
              <div className="rounded-xl bg-slate-50 px-4 py-10 text-center">
                <VideoOff className="mx-auto mb-2 h-8 w-8 text-slate-400" />
                {cam.error && <p className="mx-auto mb-3 max-w-md text-sm text-red-700">{cam.error}</p>}
                <div className="flex flex-wrap justify-center gap-2">
                  <button className="btn btn-primary" onClick={() => cam.start()}><Video className="h-4 w-4" /> Open camera</button>
                  {cam.error && <button className="btn" onClick={() => setTab("upload")}><ImagePlus className="h-4 w-4" /> Upload a photo</button>}
                </div>
              </div>
            ) : (
              <>
                <video ref={cam.videoRef} playsInline muted className="max-h-[60vh] w-full rounded-xl bg-black object-contain" />
                <div className="flex flex-wrap gap-2">
                  <button className="btn btn-primary" onClick={shoot}><Camera className="h-4 w-4" /> Take photo</button>
                  {cam.canSwitch && <button className="btn" onClick={cam.switchCamera}><FlipHorizontal className="h-4 w-4" /> Switch camera ({cam.facing === "user" ? "front" : "rear"})</button>}
                  <button className="btn" onClick={cam.stop}><VideoOff className="h-4 w-4" /> Close camera</button>
                </div>
              </>
            )}
          </div>
        )}

        {file && preview && (
          <div className="space-y-3">
            <img src={preview} alt="Selected image" className="max-h-[50vh] max-w-full rounded-lg" />
            <p className="text-sm text-slate-500">{file.name} · {(file.size / 1024 / 1024).toFixed(2)} MB</p>
            {uploading && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={progress ?? 0}>
                <div className="h-full bg-brand-500 transition-all" style={{ width: `${progress}%` }} />
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-primary" disabled={uploading || processing}
                      onClick={() => send(file, file.name, tab === "camera" || file.name === "camera.jpg" ? "camera" : "upload")}>
                {uploading || processing ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanSearch className="h-4 w-4" />}
                {uploading ? `Uploading ${progress}%` : processing ? "Recognising…" : "Start recognition"}
              </button>
              <button className="btn" disabled={uploading} onClick={() => input.current?.click()}><ImagePlus className="h-4 w-4" /> Replace</button>
              <button className="btn" disabled={uploading} onClick={() => { setFile(null); setOp(null); }}><Trash2 className="h-4 w-4" /> Remove</button>
              <input ref={input} type="file" accept="image/jpeg,image/png" hidden
                     onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
            </div>
          </div>
        )}
      </div>

      {processing && (
        <div className="card flex items-center gap-3 p-6 text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-brand-600" /> The AI is analysing the image…
        </div>
      )}
      {op && !processing && (
        <ReviewPanel key={`${op.id}-${op.status}`} op={op} categories={categories} locations={locations} onRetry={retry}
                     onChanged={(o, low) => { setOp(o); if (low) setLowStock(low); reload(); }} />
      )}
      {op?.status === "CONFIRMED" && (
        <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          Inventory updated. {lowStock.length > 0 && <>Attention, low stock: <b>{lowStock.map((i) => i.name).join(", ")}</b>.</>}
          <button className="ml-3 underline" onClick={() => { setFile(null); setOp(null); }}>New photo</button>
        </div>
      )}
    </>
  );
}
