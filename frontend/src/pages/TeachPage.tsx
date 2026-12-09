import { Camera, Check, GraduationCap, ImagePlus, Lightbulb, Plus, SkipForward, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Empty, ErrorBanner, PageHeader, Spinner } from "../components/ui";
import { EDIT, useAuth } from "../hooks/useAuth";
import { errMsg, http } from "../services/api";
import { TeachOverview, TeachSample } from "../types";

type Box = [number, number, number, number]; // x1, y1, x2, y2 as fractions of the image
const DEFAULT_BOX: Box = [0.2, 0.2, 0.8, 0.8];

/** Draw (drag on empty space) or move (drag inside) the box around the item. */
function BoxEditor({ src, box, onChange }: { src: string; box: Box; onChange: (b: Box) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: "draw" | "move"; x: number; y: number; start: Box } | null>(null);
  const pt = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const down = (e: React.PointerEvent) => {
    const [x, y] = pt(e);
    const inside = x > box[0] && x < box[2] && y > box[1] && y < box[3];
    drag.current = { mode: inside ? "move" : "draw", x, y, start: box };
    ref.current!.setPointerCapture(e.pointerId);
    if (!inside) onChange([x, y, x, y]);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = pt(e);
    if (d.mode === "draw") onChange([Math.min(d.x, x), Math.min(d.y, y), Math.max(d.x, x), Math.max(d.y, y)]);
    else {
      const [a, b, c, f] = d.start, w = c - a, h = f - b;
      const nx = Math.min(1 - w, Math.max(0, a + x - d.x)), ny = Math.min(1 - h, Math.max(0, b + y - d.y));
      onChange([nx, ny, nx + w, ny + h]);
    }
  };
  const [x1, y1, x2, y2] = box;
  return (
    <div ref={ref} onPointerDown={down} onPointerMove={move} onPointerUp={() => (drag.current = null)}
         className="relative touch-none select-none overflow-hidden rounded-2xl bg-slate-900" style={{ cursor: "crosshair" }}>
      <img src={src} alt="" className="block max-h-[55vh] w-full object-contain" draggable={false} />
      {/* dim everything outside the box */}
      <div className="pointer-events-none absolute border-2 shadow-[0_0_0_9999px_rgb(0_0_0/.45)]"
           style={{ left: `${x1 * 100}%`, top: `${y1 * 100}%`, width: `${(x2 - x1) * 100}%`, height: `${(y2 - y1) * 100}%`, borderColor: "rgb(var(--accent))", cursor: "move" }}>
        <span className="absolute -top-6 left-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-white" style={{ background: "rgb(var(--accent))" }}>item</span>
      </div>
    </div>
  );
}

/** Photo shown with its saved box. */
function Thumb({ s, onDelete }: { s: TeachSample; onDelete?: () => void }) {
  const [x1, y1, x2, y2] = s.bbox;
  return (
    <div className="group relative overflow-hidden rounded-2xl bg-slate-100">
      <img src={s.image_url} alt="" className="aspect-square w-full object-cover" loading="lazy" />
      <span className="absolute border-2" style={{ left: `${x1 * 100}%`, top: `${y1 * 100}%`, width: `${(x2 - x1) * 100}%`, height: `${(y2 - y1) * 100}%`, borderColor: "rgb(var(--accent))" }} />
      {onDelete && <button onClick={onDelete} aria-label="Remove photo"
        className="absolute right-1.5 top-1.5 grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white opacity-0 transition group-hover:opacity-100 focus:opacity-100"><Trash2 className="h-4 w-4" /></button>}
    </div>
  );
}

export default function TeachPage() {
  const { can } = useAuth();
  const canTeach = can("categories.teach", EDIT), canAddCategory = can("categories", EDIT);
  const [ov, setOv] = useState<TeachOverview | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [samples, setSamples] = useState<TeachSample[]>([]);
  const [queue, setQueue] = useState<File[]>([]);
  const [preview, setPreview] = useState<string | null>(null);
  const [box, setBox] = useState<Box>(DEFAULT_BOX);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const upload = useRef<HTMLInputElement>(null), camera = useRef<HTMLInputElement>(null);

  const loadOverview = useCallback(() => http.get("/api/teach").then((r) => setOv(r.data)).catch((e) => setError(errMsg(e))), []);
  useEffect(() => { loadOverview(); }, [loadOverview]);
  useEffect(() => { if (sel) http.get(`/api/teach/${sel}`).then((r) => setSamples(r.data)).catch((e) => setError(errMsg(e))); }, [sel]);
  useEffect(() => {
    if (!queue.length) { setPreview(null); return; }
    const url = URL.createObjectURL(queue[0]); setPreview(url); setBox(DEFAULT_BOX);
    return () => URL.revokeObjectURL(url);
  }, [queue]);

  const cat = ov?.categories.find((c) => c.id === sel);
  const rec = ov?.recommended ?? 20;

  async function createItem(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const r = await http.post("/api/categories", { name: newName.trim() });
      setNewName(""); await loadOverview(); setSel(r.data.id);
    } catch (err) { setError(errMsg(err)); }
  }
  async function saveCurrent() {
    if (!sel || !queue.length) return;
    setBusy(true); setError("");
    const fd = new FormData(); fd.append("file", queue[0]); fd.append("bbox", JSON.stringify(box));
    try {
      const r = await http.post(`/api/teach/${sel}`, fd);
      setSamples((s) => [r.data, ...s]); setQueue((q) => q.slice(1)); loadOverview();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  async function remove(s: TeachSample) {
    try { await http.delete(`/api/teach/sample/${s.id}`); setSamples((x) => x.filter((y) => y.id !== s.id)); loadOverview(); }
    catch (err) { setError(errMsg(err)); }
  }
  const addFiles = (files: FileList | null) => {
    // copy now: the input is cleared right after, which empties its FileList
    const picked = Array.from(files ?? []).filter((f) => f.type.startsWith("image/"));
    if (picked.length) setQueue((q) => [...q, ...picked]);
  };

  return (
    <>
      <PageHeader title="Teach the AI" subtitle="Show the AI a new item: photograph it and mark where it is. The next model training learns it." />
      <ErrorBanner message={error} onClose={() => setError("")} />
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <aside className="card h-fit p-4">
          <h2 className="mb-3 px-1">Items</h2>
          {!ov ? <Spinner label="Loading…" /> : (
            <ul className="stagger space-y-1.5">
              {ov.categories.map((c) => {
                const pct = Math.min(100, (c.samples / rec) * 100);
                return (
                  <li key={c.id}>
                    <button onClick={() => { setSel(c.id); setQueue([]); }}
                            className={`w-full rounded-2xl px-3 py-2.5 text-left transition ${sel === c.id ? "bg-slate-900 text-[rgb(var(--surface))]" : "hover:bg-slate-100"}`}>
                      <span className="flex items-center justify-between gap-2 text-sm font-semibold">{c.name}
                        <span className={`text-xs font-medium ${sel === c.id ? "opacity-70" : "text-slate-400"}`}>{c.samples}/{rec}</span></span>
                      <span className={`mt-1.5 block h-1.5 overflow-hidden rounded-full ${sel === c.id ? "bg-white/20" : "bg-slate-200"}`}>
                        <span className="block h-full rounded-full transition-all duration-500" style={{ width: `${pct}%`, background: c.samples >= rec ? "#10b981" : "linear-gradient(90deg,#f7914a,#ef5b78)" }} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {canAddCategory && (
            <form onSubmit={createItem} className="mt-4 flex gap-2 border-t border-slate-100 pt-4">
              <input className="input" placeholder="New item, e.g. Torque wrench" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="New item name" />
              <button className="btn btn-primary shrink-0 !px-3" aria-label="Add item"><Plus className="h-4 w-4" /></button>
            </form>
          )}
        </aside>

        <section className="min-w-0 space-y-6">
          {!cat ? (
            <div className="card p-8 text-center">
              <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl text-white" style={{ background: "var(--hero)" }}><GraduationCap className="h-7 w-7" /></span>
              <h2 className="mt-4">Choose an item on the left</h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">Each item is a category. Add about {rec} photos of it - from different angles, distances, backgrounds and light - and draw a box around it on each.</p>
            </div>
          ) : <>
            <div className="card p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2>{cat.name}</h2>
                  <p className="text-sm text-slate-500">{cat.samples} photo(s) · the AI will learn it as “{cat.label}”</p>
                </div>
                {canTeach && <div className="flex gap-2">
                  <input ref={upload} type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
                  <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
                  <button className="btn" onClick={() => camera.current?.click()}><Camera className="h-4 w-4" /> Take photo</button>
                  <button className="btn btn-primary" onClick={() => upload.current?.click()}><ImagePlus className="h-4 w-4" /> Add photos</button>
                </div>}
              </div>
              <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full transition-all duration-700" style={{ width: `${Math.min(100, (cat.samples / rec) * 100)}%`, background: cat.samples >= rec ? "#10b981" : "linear-gradient(90deg,#f7914a,#ef5b78)" }} />
              </div>
              <p className="mt-2 text-xs text-slate-500">{cat.samples >= rec ? "Enough photos for a good start - more always helps." : `${rec - cat.samples} more photo(s) recommended.`}</p>
            </div>

            {preview && (
              <div className="card anim-zoom p-5">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h2>Mark the {cat.name.toLowerCase()} <span className="text-sm font-normal text-slate-400">({queue.length} photo{queue.length > 1 ? "s" : ""} to go)</span></h2>
                </div>
                <BoxEditor src={preview} box={box} onChange={setBox} />
                <p className="mt-2 text-xs text-slate-500">Drag on the photo to draw a tight box around the item; drag inside the box to move it.</p>
                <div className="mt-4 flex justify-end gap-2">
                  <button className="btn" onClick={() => setQueue((q) => q.slice(1))} disabled={busy}><SkipForward className="h-4 w-4" /> Skip</button>
                  <button className="btn btn-primary" onClick={saveCurrent} disabled={busy || box[2] - box[0] < 0.02 || box[3] - box[1] < 0.02}>
                    <Check className="h-4 w-4" /> Save{queue.length > 1 ? " & next" : ""}</button>
                </div>
              </div>
            )}

            <div className="card p-5">
              <h2 className="mb-3">Photos ({samples.length})</h2>
              {samples.length ? (
                <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 xl:grid-cols-6">
                  {samples.map((s) => <Thumb key={s.id} s={s} onDelete={canTeach ? () => remove(s) : undefined} />)}
                </div>
              ) : <Empty>No photos yet.</Empty>}
            </div>

            <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <Lightbulb className="mt-0.5 h-4 w-4 shrink-0" />
              <span>Good teaching photos: the whole item visible, different angles and distances, on different backgrounds and in different light, sometimes next to other things. Photos you confirm in AI recognition are used for learning too.</span>
            </div>
          </>}
        </section>
      </div>
    </>
  );
}
