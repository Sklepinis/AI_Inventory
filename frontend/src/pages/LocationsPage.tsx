import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Empty, ErrorBanner, Field, Modal, PageHeader } from "../components/ui";
import { EDIT, useAuth } from "../hooks/useAuth";
import { useCatalog } from "../hooks/useCatalog";
import { errMsg, http } from "../services/api";
import { Location } from "../types";

export default function LocationsPage() {
  const { locations, reload } = useCatalog();
  const isAdmin = useAuth().can("locations", EDIT); // may edit
  const [edit, setEdit] = useState<Location | "new" | null>(null);
  const [del, setDel] = useState<Location | null>(null);
  const [error, setError] = useState("");

  async function remove() {
    if (!del) return;
    try { await http.delete(`/api/locations/${del.id}`); await reload(); } catch (e) { setError(errMsg(e)); }
    setDel(null);
  }

  return (
    <>
      <PageHeader title="Storage locations" subtitle="Shelves, warehouses and other locations"
        actions={isAdmin ? <button className="btn btn-primary" onClick={() => setEdit("new")}><Plus className="h-4 w-4" /> New location</button> : undefined} />
      <ErrorBanner message={error} onClose={() => setError("")} />
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead className="table-head"><tr><th className="th">Name</th><th className="th">Description</th>{isAdmin && <th className="th" />}</tr></thead>
          <tbody className="divide-y divide-slate-100/80">
            {locations.map((l) => (
              <tr key={l.id}>
                <td className="td font-medium">{l.name}</td><td className="td text-slate-600">{l.description || "—"}</td>
                {isAdmin && <td className="td whitespace-nowrap text-right">
                  <button className="btn btn-ghost !p-1.5" onClick={() => setEdit(l)} aria-label={`Edit ${l.name}`}><Pencil className="h-4 w-4" /></button>
                  <button className="btn btn-ghost !p-1.5" onClick={() => setDel(l)} aria-label={`Delete ${l.name}`}><Trash2 className="h-4 w-4 text-red-600" /></button>
                </td>}
              </tr>
            ))}
          </tbody>
        </table>
        {!locations.length && <Empty>No storage locations yet.</Empty>}
      </div>
      {edit && <LocationForm loc={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {del && (
        <Modal title="Delete location?" onClose={() => setDel(null)}>
          <p className="text-sm text-slate-600">The location "{del.name}" will be removed. If it is used by inventory items, deletion will be refused.</p>
          <div className="mt-5 flex justify-end gap-2"><button className="btn" onClick={() => setDel(null)}>Cancel</button><button className="btn btn-danger" onClick={remove}>Delete</button></div>
        </Modal>
      )}
    </>
  );
}

function LocationForm({ loc, onClose, onSaved }: { loc: Location | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(loc?.name ?? "");
  const [description, setDescription] = useState(loc?.description ?? "");
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = { name: name.trim(), description };
    try { await (loc ? http.put(`/api/locations/${loc.id}`, body) : http.post("/api/locations", body)); onSaved(); }
    catch (err) { setError(errMsg(err)); }
  }
  return (
    <Modal title={loc ? "Edit location" : "New location"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <ErrorBanner message={error} />
        <Field label="Name"><input className="input" required value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Description"><textarea className="input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <div className="flex justify-end gap-2 pt-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary">Save</button></div>
      </form>
    </Modal>
  );
}
