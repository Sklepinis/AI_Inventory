import { ArrowDown, ArrowUp, Download, ImageOff, Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Empty, ErrorBanner, Field, Modal, PageHeader, Pager } from "../components/ui";
import { EDIT, useAuth } from "../hooks/useAuth";
import { useCatalog } from "../hooks/useCatalog";
import { downloadFile, errMsg, fmtMoney, http } from "../services/api";
import { Item, ItemPage } from "../types";

type Sort = "name" | "category" | "quantity" | "min_quantity" | "updated_at";

export default function InventoryPage() {
  const { categories, locations } = useCatalog();
  const { can } = useAuth();
  const canEdit = can("inventory", EDIT), canDelete = can("inventory.delete", EDIT);
  const seePrices = can("inventory.prices"), canExport = can("inventory.export");
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<ItemPage>({ items: [], total: 0, page: 1, page_size: 25 });
  const [q, setQ] = useState(params.get("q") ?? "");
  const [cat, setCat] = useState("");
  const [loc, setLoc] = useState("");
  const [low, setLow] = useState(params.get("low_stock") === "1");
  const [sort, setSort] = useState<Sort>("name");
  const [order, setOrder] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [deleting, setDeleting] = useState<Item | null>(null);
  const [error, setError] = useState("");

  const query = useCallback(() => ({
    q: q || undefined, category_id: cat || undefined, location_id: loc || undefined,
    low_stock: low || undefined, sort, order,
  }), [q, cat, loc, low, sort, order]);

  const load = useCallback(async () => {
    try { setData((await http.get("/api/inventory", { params: { ...query(), page } })).data); setError(""); }
    catch (e) { setError(errMsg(e)); }
  }, [query, page]);
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [load, q]);

  const toggleSort = (s: Sort) => {
    if (sort === s) setOrder(order === "asc" ? "desc" : "asc"); else { setSort(s); setOrder("asc"); }
    setPage(1);
  };
  const th = (s: Sort, label: string) => (
    <th className="th"><button className="inline-flex items-center gap-1 uppercase" onClick={() => toggleSort(s)}>
      {label}{sort === s && (order === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
    </button></th>);
  const exp = (format: "csv" | "xlsx") =>
    downloadFile("/api/export/inventory", { ...query(), format }, `inventory.${format}`).catch(async (e) => {
      setError(e?.response?.status === 404 ? "Nothing to export." : errMsg(e));
    });
  const pages = Math.max(1, Math.ceil(data.total / data.page_size));

  async function remove() {
    if (!deleting) return;
    try { await http.delete(`/api/inventory/${deleting.id}`); setDeleting(null); load(); }
    catch (e) { setError(errMsg(e)); setDeleting(null); }
  }

  return (
    <>
      <PageHeader title="Inventory" subtitle="Search, filter and edit manually"
        actions={<>
          {canExport && <button className="btn" onClick={() => exp("csv")}><Download className="h-4 w-4" /> CSV</button>}
          {canExport && <button className="btn" onClick={() => exp("xlsx")}><Download className="h-4 w-4" /> XLSX</button>}
          {canEdit && <button className="btn btn-primary" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> New item</button>}
        </>} />
      <ErrorBanner message={error} onClose={() => setError("")} />

      <div className="card mb-4 grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto]">
        <input className="input" placeholder="Search by name…" value={q} aria-label="Search"
               onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <select className="input" value={cat} aria-label="Category" onChange={(e) => { setCat(e.target.value); setPage(1); }}>
          <option value="">All categories</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="input" value={loc} aria-label="Storage location" onChange={(e) => { setLoc(e.target.value); setPage(1); }}>
          <option value="">All locations</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <label className="flex items-center gap-2 whitespace-nowrap text-sm">
          <input type="checkbox" checked={low} onChange={(e) => {
            setLow(e.target.checked); setPage(1);
            const p = new URLSearchParams(params); e.target.checked ? p.set("low_stock", "1") : p.delete("low_stock"); setParams(p, { replace: true });
          }} /> Low stock only
        </label>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead className="table-head">
            <tr><th className="th w-12" />{th("name", "Name")}{th("category", "Category")}<th className="th">Location</th>
              {th("quantity", "Quantity")}{th("min_quantity", "Min.")}
              {seePrices && <><th className="th text-right">Sale price</th><th className="th text-right">Stock value</th></>}
              {th("updated_at", "Updated")}<th className="th" /></tr>
          </thead>
          <tbody className="divide-y divide-slate-100/80">
            {data.items.map((i) => (
              <tr key={i.id} className={i.low_stock ? "bg-red-50/60" : ""}>
                <td className="td">{i.image_url
                  ? <img src={i.image_url} alt="" className="h-9 w-9 rounded object-cover" />
                  : <span className="grid h-9 w-9 place-items-center rounded bg-slate-100 text-slate-400"><ImageOff className="h-4 w-4" /></span>}</td>
                <td className="td font-medium">{i.name}{i.description && <span className="block max-w-xs truncate text-xs font-normal text-slate-400">{i.description}</span>}</td>
                <td className="td">{i.category_name}</td>
                <td className="td">{i.location_name ?? "—"}</td>
                <td className="td"><b className={i.low_stock ? "text-red-600" : ""}>{i.quantity}</b>
                  {i.low_stock && <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-700">low</span>}</td>
                <td className="td">{i.min_quantity}</td>
                {seePrices && <>
                  <td className="td whitespace-nowrap text-right tabular-nums">{fmtMoney(i.sale_price)}</td>
                  <td className="td whitespace-nowrap text-right tabular-nums text-slate-600" title="Quantity × cost price">{fmtMoney((i.cost_price ?? 0) * i.quantity)}</td>
                </>}
                <td className="td whitespace-nowrap text-slate-500">{new Date(i.updated_at).toLocaleDateString("en-GB")}</td>
                <td className="td whitespace-nowrap text-right">
                  {canEdit && <button className="btn btn-ghost !p-1.5" onClick={() => setEditing(i)} aria-label={`Edit ${i.name}`}><Pencil className="h-4 w-4" /></button>}
                  {canDelete && <button className="btn btn-ghost !p-1.5" onClick={() => setDeleting(i)} aria-label={`Delete ${i.name}`}><Trash2 className="h-4 w-4 text-red-600" /></button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data.items.length && <Empty>No items found.</Empty>}
        <Pager page={page} pages={pages} total={data.total} onPage={setPage} />
      </div>

      {editing && (
        <ItemForm item={editing === "new" ? null : editing} categories={categories} locations={locations}
                  onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      )}
      {deleting && (
        <Modal title="Delete item?" onClose={() => setDeleting(null)}>
          <p className="text-sm text-slate-600">The item "{deleting.name}" will be removed. Its quantity history will be kept.</p>
          <div className="mt-5 flex justify-end gap-2">
            <button className="btn" onClick={() => setDeleting(null)}>Cancel</button>
            <button className="btn btn-danger" onClick={remove}>Delete</button>
          </div>
        </Modal>
      )}
    </>
  );
}

function ItemForm({ item, categories, locations, onClose, onSaved }: {
  item: Item | null; categories: { id: number; name: string; default_location_id: number | null }[];
  locations: { id: number; name: string }[]; onClose: () => void; onSaved: () => void;
}) {
  const [name, setName] = useState(item?.name ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [categoryId, setCategoryId] = useState(String(item?.category_id ?? ""));
  const [locationId, setLocationId] = useState(String(item?.location_id ?? ""));
  const [quantity, setQuantity] = useState(item?.quantity ?? 0);
  const [min, setMin] = useState(item?.min_quantity ?? 0);
  const { can } = useAuth();
  const seePrices = can("inventory.prices"), editPrices = can("inventory.prices", EDIT);
  const [cost, setCost] = useState(item?.cost_price ?? 0);
  const [price, setPrice] = useState(item?.sale_price ?? 0);
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!categoryId) return setError("Please choose a category.");
    setBusy(true); setError("");
    const body = {
      name: name.trim(), description, category_id: Number(categoryId),
      location_id: locationId ? Number(locationId) : null, quantity, min_quantity: min,
      ...(editPrices ? { cost_price: cost, sale_price: price } : {}),
    };
    try {
      const r = item
        ? await http.put(`/api/inventory/${item.id}`, { ...body, reason: reason || "Manual edit" })
        : await http.post("/api/inventory", body);
      if (file) {
        const fd = new FormData(); fd.append("file", file);
        await http.post(`/api/inventory/${r.data.id}/image`, fd);
      }
      onSaved();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }

  return (
    <Modal title={item ? "Edit item" : "New item"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <ErrorBanner message={error} />
        <Field label="Name"><input className="input" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Description"><textarea className="input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Category">
            <select className="input" required value={categoryId} onChange={(e) => {
              setCategoryId(e.target.value);
              const c = categories.find((x) => x.id === Number(e.target.value));
              if (!item && c?.default_location_id && !locationId) setLocationId(String(c.default_location_id));
            }}>
              <option value="">Choose…</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Storage location">
            <select className="input" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              <option value="">Not set</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </Field>
          <Field label="Quantity"><input className="input" type="number" min={0} value={quantity} onChange={(e) => setQuantity(Math.max(0, Number(e.target.value) || 0))} /></Field>
          <Field label="Minimum quantity"><input className="input" type="number" min={0} value={min} onChange={(e) => setMin(Math.max(0, Number(e.target.value) || 0))} /></Field>
          {seePrices && <>
            <Field label="Cost price (per unit, €)"><input className="input" type="number" min={0} step="0.01" value={cost} disabled={!editPrices}
                   onChange={(e) => setCost(Math.max(0, Number(e.target.value) || 0))} /></Field>
            <Field label="Sale price (per unit, €)"><input className="input" type="number" min={0} step="0.01" value={price} disabled={!editPrices}
                   onChange={(e) => setPrice(Math.max(0, Number(e.target.value) || 0))} /></Field>
          </>}
        </div>
        {seePrices && !editPrices && <p className="text-xs text-slate-500">You can see prices but not change them.</p>}
        {item && item.quantity !== quantity && (
          <Field label="Reason for quantity change"><input className="input" placeholder="Manual edit" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        )}
        {item && quantity < item.quantity && (
          <p className="rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-800">
            Taking out {item.quantity - quantity} unit(s) counts as a sale{seePrices ? <> of <b>{fmtMoney((item.quantity - quantity) * price)}</b></> : ""} in the reports.
          </p>
        )}
        <Field label="Photo (optional, JPG/PNG up to 10 MB)">
          <input className="input" type="file" accept="image/jpeg,image/png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>Save</button>
        </div>
      </form>
    </Modal>
  );
}
