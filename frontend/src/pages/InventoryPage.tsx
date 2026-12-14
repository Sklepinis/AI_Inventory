import { ArrowDown, ArrowUp, Barcode, CornerDownRight, Download, ImageOff, Layers, Minus, Pencil, Plus, ScanLine, Trash2, Warehouse } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import BarcodeScanner from "../components/BarcodeScanner";
import StockPanel from "../components/StockPanel";
import { Empty, ErrorBanner, Field, Modal, PageHeader, Pager } from "../components/ui";
import { EDIT, useAuth } from "../hooks/useAuth";
import { useCatalog } from "../hooks/useCatalog";
import { downloadFile, errMsg, fmtMoney, http } from "../services/api";
import { Item, ItemPage, Unit, UNIT_LABEL, UNITS } from "../types";

type Sort = "name" | "category" | "quantity" | "min_quantity" | "updated_at";

/** "3 box · 600 pcs" - the quantity in its unit, and in pieces when a pack size is known. */
export function qtyText(i: Pick<Item, "quantity" | "unit" | "pack_size">) {
  const base = `${i.quantity} ${i.unit}`;
  return i.pack_size && i.pack_size > 1 && i.unit !== "pcs" ? `${base} · ${i.quantity * i.pack_size} pcs` : base;
}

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
  const [prefill, setPrefill] = useState<Partial<Item>>({});
  const [deleting, setDeleting] = useState<Item | null>(null);
  const [scanning, setScanning] = useState(false);
  const [adjusting, setAdjusting] = useState<Item | null>(null);
  const [stockOf, setStockOf] = useState<Item | null>(null);
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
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

  const onScan = useCallback(async (code: string) => {
    setScanning(false);
    try { setAdjusting((await http.get(`/api/inventory/barcode/${encodeURIComponent(code)}`)).data); }
    catch (e: any) { if (e?.response?.status === 404) setUnknownCode(code); else setError(errMsg(e)); }
  }, []);

  return (
    <>
      <PageHeader title="Inventory" subtitle="Search, filter, scan barcodes and edit"
        actions={<>
          {canExport && <button className="btn" onClick={() => exp("csv")}><Download className="h-4 w-4" /> CSV</button>}
          {canExport && <button className="btn" onClick={() => exp("xlsx")}><Download className="h-4 w-4" /> XLSX</button>}
          <button className="btn" onClick={() => setScanning(true)}><ScanLine className="h-4 w-4" /> Scan</button>
          {canEdit && <button className="btn btn-primary" onClick={() => { setPrefill({}); setEditing("new"); }}><Plus className="h-4 w-4" /> New item</button>}
        </>} />
      <ErrorBanner message={error} onClose={() => setError("")} />

      <div className="card mb-4 grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto]">
        <input className="input" placeholder="Search by name, variant, barcode or SKU…" value={q} aria-label="Search"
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
                  ? <img src={i.image_url} alt="" className="h-9 w-9 rounded-xl object-cover" />
                  : <span className="grid h-9 w-9 place-items-center rounded-xl bg-slate-100 text-slate-400"><ImageOff className="h-4 w-4" /></span>}</td>
                <td className="td font-medium">
                  <span className="flex items-center gap-1.5">
                    {i.variant_of_id && <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-slate-300" aria-label="Variant" />}
                    {i.name}
                    {i.variant_label && <span className="pill bg-brand-50 !py-0.5 text-brand-700">{i.variant_label}</span>}
                    {i.variants > 0 && <span className="pill bg-slate-100 !py-0.5 text-slate-500" title="Variants"><Layers className="h-3 w-3" />{i.variants}</span>}
                  </span>
                  {(i.barcode || i.sku) && <span className="mt-0.5 flex items-center gap-1 text-xs font-normal text-slate-400"><Barcode className="h-3 w-3" />{[i.barcode, i.sku].filter(Boolean).join(" · ")}</span>}
                  {i.description && <span className="block max-w-xs truncate text-xs font-normal text-slate-400">{i.description}</span>}
                </td>
                <td className="td">{i.category_name}</td>
                <td className="td">{i.location_name ?? "—"}</td>
                <td className="td whitespace-nowrap">
                  <b className={i.low_stock ? "text-red-600" : ""}>{i.quantity}</b> <span className="text-xs text-slate-400">{i.unit}</span>
                  {i.pack_size && i.pack_size > 1 && i.unit !== "pcs" && <span className="block text-xs text-slate-400">{i.quantity * i.pack_size} pcs</span>}
                  {i.low_stock && <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-700">low</span>}</td>
                <td className="td">{i.min_quantity}</td>
                {seePrices && <>
                  <td className="td whitespace-nowrap text-right tabular-nums">{fmtMoney(i.sale_price)}</td>
                  <td className="td whitespace-nowrap text-right tabular-nums text-slate-600" title="Quantity × cost price">{fmtMoney((i.cost_price ?? 0) * i.quantity)}</td>
                </>}
                <td className="td whitespace-nowrap text-slate-500">{new Date(i.updated_at).toLocaleDateString("en-GB")}</td>
                <td className="td whitespace-nowrap text-right">
                  <button className="btn btn-ghost !p-1.5" onClick={() => setStockOf(i)} aria-label={`Stock of ${i.display_name}`} title="Stock: locations, batches, receive, transfer, write off"><Warehouse className="h-4 w-4" /></button>
                  {canEdit && <button className="btn btn-ghost !p-1.5" onClick={() => setAdjusting(i)} aria-label={`Adjust ${i.display_name}`} title="Quick +/−"><Plus className="h-4 w-4" /></button>}
                  {canEdit && !i.variant_of_id && <button className="btn btn-ghost !p-1.5" title="Add a variant" aria-label={`Add a variant of ${i.name}`}
                    onClick={() => { setPrefill({ name: i.name, category_id: i.category_id, location_id: i.location_id, unit: i.unit, pack_size: i.pack_size, cost_price: i.cost_price, sale_price: i.sale_price, variant_of_id: i.id }); setEditing("new"); }}><Layers className="h-4 w-4" /></button>}
                  {canEdit && <button className="btn btn-ghost !p-1.5" onClick={() => setEditing(i)} aria-label={`Edit ${i.display_name}`}><Pencil className="h-4 w-4" /></button>}
                  {canDelete && <button className="btn btn-ghost !p-1.5" onClick={() => setDeleting(i)} aria-label={`Delete ${i.display_name}`}><Trash2 className="h-4 w-4 text-red-600" /></button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data.items.length && <Empty>No items found.</Empty>}
        <Pager page={page} pages={pages} total={data.total} onPage={setPage} />
      </div>

      {editing && (
        <ItemForm item={editing === "new" ? null : editing} prefill={prefill} categories={categories} locations={locations}
                  onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      )}
      {scanning && <BarcodeScanner onResult={onScan} onClose={() => setScanning(false)} />}
      {stockOf && <StockPanel item={stockOf} locations={locations} onClose={() => setStockOf(null)} onChanged={load} />}
      {adjusting && <QuickAdjust item={adjusting} canEdit={canEdit} onClose={() => setAdjusting(null)} onSaved={() => { setAdjusting(null); load(); }} />}
      {unknownCode && (
        <Modal title="Unknown barcode" onClose={() => setUnknownCode(null)}>
          <p className="text-sm text-slate-600">No item has the code <b className="font-mono">{unknownCode}</b> yet.</p>
          <div className="mt-5 flex justify-end gap-2">
            <button className="btn" onClick={() => setUnknownCode(null)}>Cancel</button>
            {canEdit && <button className="btn btn-primary" onClick={() => { setPrefill({ barcode: unknownCode }); setUnknownCode(null); setEditing("new"); }}>
              <Plus className="h-4 w-4" /> Create item with this barcode</button>}
          </div>
        </Modal>
      )}
      {deleting && (
        <Modal title="Delete item?" onClose={() => setDeleting(null)}>
          <p className="text-sm text-slate-600">The item "{deleting.display_name}" will be removed. Its quantity history will be kept{deleting.variants ? `; its ${deleting.variants} variant(s) stay as separate items` : ""}.</p>
          <div className="mt-5 flex justify-end gap-2">
            <button className="btn" onClick={() => setDeleting(null)}>Cancel</button>
            <button className="btn btn-danger" onClick={remove}>Delete</button>
          </div>
        </Modal>
      )}
    </>
  );
}

/** After a scan (or the + button): add / remove units or set the count. */
function QuickAdjust({ item, canEdit, onClose, onSaved }: { item: Item; canEdit: boolean; onClose: () => void; onSaved: () => void }) {
  const [delta, setDelta] = useState(1);
  const [why, setWhy] = useState<"sale" | "writeoff" | "adjust">("sale");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const after = item.quantity + delta;
  async function save(body: object) {
    setBusy(true); setError("");
    try { await http.post(`/api/inventory/${item.id}/adjust`, { ...body, movement: delta < 0 ? why : "receive", reason: reason.trim() || (delta < 0 ? DECREASE_LABEL[why] : "Received") }); onSaved(); }
    catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title={item.display_name} onClose={onClose}>
      <ErrorBanner message={error} />
      <div className="flex items-center gap-4 rounded-2xl bg-slate-50 p-4">
        {item.image_url ? <img src={item.image_url} alt="" className="h-16 w-16 rounded-2xl object-cover" />
          : <span className="grid h-16 w-16 place-items-center rounded-2xl bg-slate-100 text-slate-400"><ImageOff className="h-6 w-6" /></span>}
        <div className="min-w-0 text-sm">
          <div className="text-slate-500">{item.category_name}{item.location_name ? ` · ${item.location_name}` : ""}</div>
          <div className="mt-1 text-2xl font-extrabold text-slate-900">{qtyText(item)}</div>
          {item.barcode && <div className="font-mono text-xs text-slate-400">{item.barcode}</div>}
        </div>
      </div>
      {canEdit ? <>
        <div className="mt-5 flex items-center justify-center gap-3">
          <button className="btn !h-12 !w-12 !rounded-full !p-0" onClick={() => setDelta(delta - 1)} disabled={after <= 0} aria-label="One less"><Minus className="h-5 w-5" /></button>
          <div className="w-32 text-center">
            <div className={`text-3xl font-extrabold tabular-nums ${delta > 0 ? "text-emerald-600" : delta < 0 ? "text-red-600" : "text-slate-400"}`}>{delta > 0 ? "+" : ""}{delta}</div>
            <div className="text-xs text-slate-500">→ {after} {item.unit}</div>
          </div>
          <button className="btn !h-12 !w-12 !rounded-full !p-0" onClick={() => setDelta(delta + 1)} aria-label="One more"><Plus className="h-5 w-5" /></button>
        </div>
        <div className="mt-3 flex flex-wrap justify-center gap-1.5">
          {[-10, -5, 5, 10].map((d) => <button key={d} className="btn !px-3 !py-1 text-xs" onClick={() => setDelta(Math.max(-item.quantity, delta + d))}>{d > 0 ? "+" : ""}{d}</button>)}
        </div>
        {delta < 0 && <WhyDecrease value={why} onChange={setWhy} className="mt-4" />}
        <input className="input mt-3" placeholder="Note (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
        {delta < 0 && why === "sale" && item.sale_price != null && <p className="mt-2 text-xs text-slate-500">Counts as a sale of {fmtMoney(-delta * (item.sale_price ?? 0))} in the reports.</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn btn-primary" disabled={busy || delta === 0} onClick={() => save({ delta })}>Save {delta > 0 ? "+" : ""}{delta}</button>
        </div>
      </> : <div className="mt-5 flex justify-end"><button className="btn" onClick={onClose}>Close</button></div>}
    </Modal>
  );
}

function ItemForm({ item, prefill, categories, locations, onClose, onSaved }: {
  item: Item | null; prefill: Partial<Item>; categories: { id: number; name: string; default_location_id: number | null }[];
  locations: { id: number; name: string }[]; onClose: () => void; onSaved: () => void;
}) {
  const init = { ...prefill, ...(item ?? {}) } as Partial<Item>;
  const [name, setName] = useState(init.name ?? "");
  const [description, setDescription] = useState(init.description ?? "");
  const [categoryId, setCategoryId] = useState(String(init.category_id ?? ""));
  const [locationId, setLocationId] = useState(String(init.location_id ?? ""));
  const [quantity, setQuantity] = useState(init.quantity ?? 0);
  const [min, setMin] = useState(init.min_quantity ?? 0);
  const { can } = useAuth();
  const seePrices = can("inventory.prices"), editPrices = can("inventory.prices", EDIT);
  const [cost, setCost] = useState(init.cost_price ?? 0);
  const [price, setPrice] = useState(init.sale_price ?? 0);
  const [unit, setUnit] = useState<Unit>(init.unit ?? "pcs");
  const [packSize, setPackSize] = useState<number | "">(init.pack_size ?? "");
  const [barcode, setBarcode] = useState(init.barcode ?? "");
  const [sku, setSku] = useState(init.sku ?? "");
  const [variantOf, setVariantOf] = useState(init.variant_of_id ? String(init.variant_of_id) : "");
  const [variantLabel, setVariantLabel] = useState(init.variant_label ?? "");
  const [bases, setBases] = useState<Item[]>([]);
  const [scan, setScan] = useState(false);
  const [reason, setReason] = useState("");
  const [why, setWhy] = useState<"sale" | "writeoff" | "adjust">("sale");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(!!(init.barcode || init.sku || init.variant_of_id || (init.unit && init.unit !== "pcs")));

  useEffect(() => {
    if (!more) return;
    http.get("/api/inventory", { params: { page_size: 100, sort: "name" } })
      .then((r) => setBases((r.data.items as Item[]).filter((x) => !x.variant_of_id && x.id !== item?.id))).catch(() => {});
  }, [more, item?.id]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!categoryId) return setError("Please choose a category.");
    if (variantOf && !variantLabel.trim()) return setError("Give the variant a label, e.g. 'Red / L'.");
    setBusy(true); setError("");
    const body = {
      name: name.trim(), description, category_id: Number(categoryId),
      location_id: locationId ? Number(locationId) : null, quantity, min_quantity: min,
      unit, pack_size: packSize === "" ? null : packSize, barcode: barcode.trim() || null, sku: sku.trim() || null,
      variant_of_id: variantOf ? Number(variantOf) : null, variant_label: variantOf ? variantLabel.trim() : null,
      ...(editPrices ? { cost_price: cost, sale_price: price } : {}),
    };
    try {
      const r = item
        ? await http.put(`/api/inventory/${item.id}`, { ...body, reason: reason || (quantity < item.quantity ? DECREASE_LABEL[why] : "Manual edit"),
            ...(quantity < item.quantity ? { movement: why } : {}) })
        : await http.post("/api/inventory", body);
      if (file) {
        const fd = new FormData(); fd.append("file", file);
        await http.post(`/api/inventory/${r.data.id}/image`, fd);
      }
      onSaved();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }

  const title = item ? "Edit item" : variantOf && prefill.variant_of_id ? "New variant" : "New item";
  return (
    <Modal title={title} onClose={onClose} wide={more}>
      <form onSubmit={submit} className="space-y-3">
        <ErrorBanner message={error} />
        <div className={more ? "grid gap-x-5 gap-y-3 md:grid-cols-2" : "space-y-3"}>
          <div className="space-y-3">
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
          </div>
          {more && (
            <div className="anim-fade space-y-3 rounded-2xl bg-slate-50 p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Unit (one quantity step)">
                  <select className="input" value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
                    {UNITS.map((u) => <option key={u} value={u}>{u} - {UNIT_LABEL[u]}</option>)}
                  </select>
                </Field>
                <Field label="Pieces per box / pack">
                  <input className="input" type="number" min={1} placeholder="optional" value={packSize} onChange={(e) => setPackSize(e.target.value ? Math.max(1, Number(e.target.value)) : "")} />
                </Field>
              </div>
              <Field label="Barcode (EAN / UPC / QR)">
                <div className="flex gap-2">
                  <input className="input font-mono" maxLength={64} value={barcode} onChange={(e) => setBarcode(e.target.value)} />
                  <button type="button" className="btn shrink-0" onClick={() => setScan(true)} aria-label="Scan the barcode"><ScanLine className="h-4 w-4" /></button>
                </div>
              </Field>
              <Field label="SKU / product code"><input className="input font-mono" maxLength={64} value={sku} onChange={(e) => setSku(e.target.value)} /></Field>
              <Field label="Variant of">
                <select className="input" value={variantOf} onChange={(e) => setVariantOf(e.target.value)} disabled={!!item?.variants}>
                  <option value="">- not a variant -</option>
                  {bases.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  {variantOf && !bases.some((b) => String(b.id) === variantOf) && <option value={variantOf}>{init.variant_of_name ?? prefill.name ?? `#${variantOf}`}</option>}
                </select>
              </Field>
              {item?.variants ? <p className="text-xs text-slate-500">This item has {item.variants} variant(s), so it cannot be a variant itself.</p> : null}
              {variantOf && <Field label="Variant label (e.g. Red / L, 500 ml)"><input className="input" maxLength={120} value={variantLabel} onChange={(e) => setVariantLabel(e.target.value)} /></Field>}
            </div>
          )}
        </div>
        {!more && <button type="button" className="text-sm font-medium text-brand-700 hover:underline" onClick={() => setMore(true)}>+ Unit, barcode, SKU, variant</button>}
        {seePrices && !editPrices && <p className="text-xs text-slate-500">You can see prices but not change them.</p>}
        {item && item.quantity !== quantity && (
          <Field label="Reason for quantity change"><input className="input" placeholder="Manual edit" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        )}
        {item && quantity < item.quantity && <>
          <WhyDecrease value={why} onChange={setWhy} />
          {why === "sale" && <p className="rounded-xl bg-brand-50 px-3 py-2 text-xs text-brand-800">
            Taking out {item.quantity - quantity} unit(s) counts as a sale{seePrices ? <> of <b>{fmtMoney((item.quantity - quantity) * price)}</b></> : ""} in the reports.
          </p>}
        </>}
        <Field label="Photo (optional, JPG/PNG up to 10 MB)">
          <input className="input" type="file" accept="image/jpeg,image/png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>Save</button>
        </div>
      </form>
      {scan && <BarcodeScanner title="Scan the item's barcode" onResult={(c) => { setBarcode(c); setScan(false); }} onClose={() => setScan(false)} />}
    </Modal>
  );
}

const DECREASE_LABEL = { sale: "Sold", writeoff: "Written off", adjust: "Count correction" } as const;

/** When stock goes down: was it sold, written off, or was the number simply wrong? */
function WhyDecrease({ value, onChange, className = "" }: { value: "sale" | "writeoff" | "adjust"; onChange: (v: "sale" | "writeoff" | "adjust") => void; className?: string }) {
  return (
    <div className={className}>
      <span className="label">What happened to the units?</span>
      <div className="inline-flex rounded-full bg-slate-100 p-1 text-xs" role="radiogroup" aria-label="What happened">
        {(Object.keys(DECREASE_LABEL) as (keyof typeof DECREASE_LABEL)[]).map((k) => (
          <button type="button" key={k} role="radio" aria-checked={value === k} onClick={() => onChange(k)}
                  className={`rounded-full px-3 py-1.5 font-medium transition ${value === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>{DECREASE_LABEL[k]}</button>
        ))}
      </div>
    </div>
  );
}
