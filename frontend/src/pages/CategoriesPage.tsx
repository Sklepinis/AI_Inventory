import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Empty, ErrorBanner, Field, Modal, PageHeader } from "../components/ui";
import { EDIT, useAuth } from "../hooks/useAuth";
import { useCatalog } from "../hooks/useCatalog";
import { errMsg, http } from "../services/api";
import { Category } from "../types";

const COCO = ["person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck", "boat", "traffic light",
  "fire hydrant", "stop sign", "parking meter", "bench", "bird", "cat", "dog", "horse", "sheep", "cow", "elephant",
  "bear", "zebra", "giraffe", "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee", "skis", "snowboard",
  "sports ball", "kite", "baseball bat", "baseball glove", "skateboard", "surfboard", "tennis racket", "bottle",
  "wine glass", "cup", "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange", "broccoli", "carrot",
  "hot dog", "pizza", "donut", "cake", "chair", "couch", "potted plant", "bed", "dining table", "toilet", "tv",
  "laptop", "mouse", "remote", "keyboard", "cell phone", "microwave", "oven", "toaster", "sink", "refrigerator",
  "book", "clock", "vase", "scissors", "teddy bear", "hair drier", "toothbrush"];

export default function CategoriesPage() {
  const { categories, locations, reload } = useCatalog();
  const isAdmin = useAuth().can("categories", EDIT); // may edit
  const [edit, setEdit] = useState<Category | "new" | null>(null);
  const [del, setDel] = useState<Category | null>(null);
  const [error, setError] = useState("");

  async function remove() {
    if (!del) return;
    try { await http.delete(`/api/categories/${del.id}`); await reload(); } catch (e) { setError(errMsg(e)); }
    setDel(null);
  }
  const loc = (id: number | null) => locations.find((l) => l.id === id)?.name ?? "—";

  return (
    <>
      <PageHeader title="Categories" subtitle="Link the classes detected by the AI to inventory categories and default locations"
        actions={isAdmin ? <button className="btn btn-primary" onClick={() => setEdit("new")}><Plus className="h-4 w-4" /> New category</button> : undefined} />
      <div className="mb-4 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
        The default model (YOLO11n) is trained to recognise 80 generic COCO classes (e.g. bottle, cup, book). For your
        specific products a custom model is needed - see Settings.
      </div>
      <ErrorBanner message={error} onClose={() => setError("")} />
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead className="table-head">
            <tr><th className="th">Name</th><th className="th">Description</th><th className="th">YOLO class</th><th className="th">Default location</th>{isAdmin && <th className="th" />}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100/80">
            {categories.map((c) => (
              <tr key={c.id}>
                <td className="td font-medium">{c.name}</td><td className="td text-slate-600">{c.description || "—"}</td>
                <td className="td">{c.model_class ? <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{c.model_class}</code> : "—"}</td>
                <td className="td">{loc(c.default_location_id)}</td>
                {isAdmin && <td className="td whitespace-nowrap text-right">
                  <button className="btn btn-ghost !p-1.5" onClick={() => setEdit(c)} aria-label={`Edit ${c.name}`}><Pencil className="h-4 w-4" /></button>
                  <button className="btn btn-ghost !p-1.5" onClick={() => setDel(c)} aria-label={`Delete ${c.name}`}><Trash2 className="h-4 w-4 text-red-600" /></button>
                </td>}
              </tr>
            ))}
          </tbody>
        </table>
        {!categories.length && <Empty>No categories yet.</Empty>}
      </div>

      {edit && <CategoryForm cat={edit === "new" ? null : edit} onClose={() => setEdit(null)}
                             locations={locations} onSaved={() => { setEdit(null); reload(); }} />}
      {del && (
        <Modal title="Delete category?" onClose={() => setDel(null)}>
          <p className="text-sm text-slate-600">The category "{del.name}" will be removed. If it is used by inventory items, deletion will be refused.</p>
          <div className="mt-5 flex justify-end gap-2"><button className="btn" onClick={() => setDel(null)}>Cancel</button><button className="btn btn-danger" onClick={remove}>Delete</button></div>
        </Modal>
      )}
    </>
  );
}

function CategoryForm({ cat, locations, onClose, onSaved }: {
  cat: Category | null; locations: { id: number; name: string }[]; onClose: () => void; onSaved: () => void;
}) {
  const [name, setName] = useState(cat?.name ?? "");
  const [description, setDescription] = useState(cat?.description ?? "");
  const [cls, setCls] = useState(cat?.model_class ?? "");
  const [loc, setLoc] = useState(String(cat?.default_location_id ?? ""));
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = { name: name.trim(), description, model_class: cls.trim() || null, default_location_id: loc ? Number(loc) : null };
    try { await (cat ? http.put(`/api/categories/${cat.id}`, body) : http.post("/api/categories", body)); onSaved(); }
    catch (err) { setError(errMsg(err)); }
  }
  return (
    <Modal title={cat ? "Edit category" : "New category"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <ErrorBanner message={error} />
        <Field label="Name"><input className="input" required value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Description"><textarea className="input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label="Model class name(s) - comma-separated, e.g. cup, mug, coffee cup">
          <input className="input" list="coco" value={cls} placeholder="e.g. cup, mug, coffee cup" onChange={(e) => setCls(e.target.value)} />
          <datalist id="coco">{COCO.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="Default storage location">
          <select className="input" value={loc} onChange={(e) => setLoc(e.target.value)}>
            <option value="">Not set</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </Field>
        <div className="flex justify-end gap-2 pt-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary">Save</button></div>
      </form>
    </Modal>
  );
}
