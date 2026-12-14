import { ArrowLeft, Check, ClipboardList, Plus, ScanLine, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import BarcodeScanner from "../components/BarcodeScanner";
import { Empty, ErrorBanner, Field, Modal, PageHeader, Spinner } from "../components/ui";
import { EDIT, useAuth } from "../hooks/useAuth";
import { useCatalog } from "../hooks/useCatalog";
import { errMsg, fmtDate, fmtMoney, http } from "../services/api";
import { StockTake } from "../types";

const STATUS: Record<StockTake["status"], string> = {
  open: "bg-amber-50 text-amber-800", applied: "bg-emerald-50 text-emerald-700", cancelled: "bg-slate-100 text-slate-500",
};

/** All stock-takes, and starting a new one. */
export function StockTakesPage() {
  const { locations } = useCatalog();
  const canTake = useAuth().can("inventory.stocktake", EDIT);
  const [list, setList] = useState<StockTake[] | null>(null);
  const [starting, setStarting] = useState(false);
  const [loc, setLoc] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const nav = useNavigate();
  useEffect(() => { http.get("/api/stocktakes").then((r) => setList(r.data)).catch((e) => setError(errMsg(e))); }, []);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    try { const r = await http.post("/api/stocktakes", { location_id: loc ? Number(loc) : null, note }); nav(`/stocktakes/${r.data.id}`); }
    catch (err) { setError(errMsg(err)); }
  }

  return (
    <>
      <PageHeader title="Stock-takes" subtitle="Count what is really on the shelves and correct the differences"
        actions={canTake && <button className="btn btn-primary" onClick={() => setStarting(true)}><Plus className="h-4 w-4" /> New stock-take</button>} />
      <ErrorBanner message={error} onClose={() => setError("")} />
      {!list ? <Spinner label="Loading…" /> : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="table-head"><tr><th className="th">#</th><th className="th">Location</th><th className="th">Status</th><th className="th text-right">Counted</th><th className="th text-right">Differences</th><th className="th text-right">Value</th><th className="th">Started</th></tr></thead>
            <tbody className="divide-y divide-slate-100/80">
              {list.map((t) => (
                <tr key={t.id} className="cursor-pointer transition hover:bg-slate-50/70" onClick={() => nav(`/stocktakes/${t.id}`)}>
                  <td className="td font-medium">#{t.id}</td>
                  <td className="td">{t.location_name}{t.note && <span className="block text-xs text-slate-400">{t.note}</span>}</td>
                  <td className="td"><span className={`pill capitalize ${STATUS[t.status]}`}>{t.status}</span></td>
                  <td className="td text-right tabular-nums">{t.counted} / {t.total}</td>
                  <td className="td text-right tabular-nums">{t.differences}</td>
                  <td className={`td text-right tabular-nums ${(t.value_difference ?? 0) < 0 ? "text-red-600" : ""}`}>{t.value_difference == null ? "—" : fmtMoney(t.value_difference)}</td>
                  <td className="td whitespace-nowrap text-slate-500">{fmtDate(t.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.length && <Empty>No stock-takes yet.</Empty>}
        </div>
      )}
      {starting && (
        <Modal title="New stock-take" onClose={() => setStarting(false)}>
          <form onSubmit={start} className="space-y-3">
            <Field label="What to count">
              <select className="input" value={loc} onChange={(e) => setLoc(e.target.value)}>
                <option value="">Everything (all locations)</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </Field>
            <Field label="Note (optional)"><input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Month-end count" /></Field>
            <p className="text-xs text-slate-500">The list shows how many units the system expects. Count them, then apply: only counted items change.</p>
            <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={() => setStarting(false)}>Cancel</button><button className="btn btn-primary"><ClipboardList className="h-4 w-4" /> Start counting</button></div>
          </form>
        </Modal>
      )}
    </>
  );
}

/** Counting one stock-take: type counts or scan barcodes, review differences, apply. */
export default function StockTakePage() {
  const { id } = useParams();
  const canTake = useAuth().can("inventory.stocktake", EDIT);
  const [t, setT] = useState<StockTake | null>(null);
  const [draft, setDraft] = useState<Record<number, string>>({});
  const [scan, setScan] = useState(false);
  const [code, setCode] = useState("");
  const [flash, setFlash] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const timer = useRef<number>();

  const take = useCallback((d: StockTake) => { setT(d); setDraft(Object.fromEntries((d.lines ?? []).map((l) => [l.id, l.counted == null ? "" : String(l.counted)]))); }, []);
  useEffect(() => { http.get(`/api/stocktakes/${id}`).then((r) => take(r.data)).catch((e) => setError(errMsg(e))); }, [id, take]);
  const open = t?.status === "open" && canTake;

  const save = useCallback((next: Record<number, string>) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      const counts = Object.fromEntries(Object.entries(next).map(([k, v]) => [k, v === "" ? null : Math.max(0, Number(v) || 0)]));
      try { setT((await http.put(`/api/stocktakes/${id}/counts`, { counts })).data); } catch (e) { setError(errMsg(e)); }
    }, 500);
  }, [id]);
  const setCount = (lineId: number, v: string) => { const next = { ...draft, [lineId]: v }; setDraft(next); save(next); };

  async function scanned(c: string) {
    setScan(false); setCode("");
    try {
      const r = await http.post(`/api/stocktakes/${id}/scan`, null, { params: { code: c } });
      take(r.data.take); setFlash(r.data.line_id); setTimeout(() => setFlash(null), 1200);
    } catch (e) { setError(errMsg(e)); }
  }
  async function act(what: "apply" | "cancel") {
    try { take((await http.post(`/api/stocktakes/${id}/${what}`)).data); setConfirm(false); } catch (e) { setError(errMsg(e)); }
  }

  if (!t) return <><Back /><ErrorBanner message={error} />{!error && <Spinner label="Loading…" />}</>;
  const lines = t.lines ?? [];
  const pct = t.total ? Math.round((t.counted / t.total) * 100) : 0;

  return (
    <>
      <Back />
      <PageHeader title={`Stock-take #${t.id}`} subtitle={`${t.location_name}${t.note ? ` · ${t.note}` : ""} · started ${fmtDate(t.created_at)}`}
        actions={<span className={`pill capitalize ${STATUS[t.status]}`}>{t.status}</span>} />
      <ErrorBanner message={error} onClose={() => setError("")} />

      <div className="stagger mb-5 grid gap-4 sm:grid-cols-3">
        <div className="card p-5"><div className="text-sm text-slate-500">Counted</div><div className="mt-1 text-2xl font-extrabold">{t.counted} / {t.total}</div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full transition-all duration-500" style={{ width: `${pct}%`, background: "var(--hero)" }} /></div></div>
        <div className="card p-5"><div className="text-sm text-slate-500">Items with a difference</div><div className="mt-1 text-2xl font-extrabold">{t.differences}</div></div>
        <div className={`p-5 ${(t.value_difference ?? 0) < 0 ? "card-hero" : "card"}`}><div className="text-sm text-slate-500">Value of the differences</div>
          <div className="mt-1 text-2xl font-extrabold text-slate-900">{t.value_difference == null ? "—" : fmtMoney(t.value_difference)}</div>
          <div className="mt-1 text-xs text-slate-400">at cost · negative = missing stock</div></div>
      </div>

      {open && (
        <div className="card mb-4 flex flex-wrap items-center gap-3 p-3">
          <button className="btn" onClick={() => setScan(true)}><ScanLine className="h-4 w-4" /> Scan with camera</button>
          <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) scanned(code.trim()); }}>
            <input className="input font-mono" placeholder="…or scan / type a barcode here (each scan counts one)" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Barcode" />
            <button className="btn" disabled={!code.trim()}>+1</button>
          </form>
          <div className="ml-auto flex gap-2">
            <button className="btn" onClick={() => act("cancel")}><X className="h-4 w-4" /> Cancel</button>
            <button className="btn btn-primary" onClick={() => setConfirm(true)} disabled={!t.counted}><Check className="h-4 w-4" /> Apply counts</button>
          </div>
        </div>
      )}

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="table-head"><tr><th className="th">Item</th><th className="th text-right">Expected</th><th className="th text-right">Counted</th><th className="th text-right">Difference</th><th className="th text-right">Value</th></tr></thead>
          <tbody className="divide-y divide-slate-100/80">
            {lines.map((l) => (
              <tr key={l.id} className={`transition-colors duration-500 ${flash === l.id ? "bg-emerald-50" : ""}`}>
                <td className="td font-medium">{l.item_name}{l.barcode && <span className="block font-mono text-xs font-normal text-slate-400">{l.barcode}</span>}</td>
                <td className="td text-right tabular-nums text-slate-500">{l.expected} <span className="text-xs">{l.unit}</span></td>
                <td className="td text-right">{open
                  ? <input className="input !w-24 !py-1.5 text-right tabular-nums" type="number" min={0} value={draft[l.id] ?? ""} placeholder="—"
                           onChange={(e) => setCount(l.id, e.target.value)} aria-label={`Counted ${l.item_name}`} />
                  : <span className="tabular-nums">{l.counted ?? "—"}</span>}</td>
                <td className="td text-right">{l.difference == null ? <span className="text-slate-300">—</span>
                  : <span className={`pill ${l.difference === 0 ? "bg-slate-100 text-slate-600" : l.difference > 0 ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{l.difference > 0 ? "+" : ""}{l.difference}</span>}</td>
                <td className={`td text-right tabular-nums ${(l.value ?? 0) < 0 ? "text-red-600" : ""}`}>{l.value == null ? "—" : fmtMoney(l.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!lines.length && <Empty>No items at this location. Scan barcodes to add what you find.</Empty>}
      </div>

      {scan && <BarcodeScanner title="Scan to count" onResult={scanned} onClose={() => setScan(false)} />}
      {confirm && (
        <Modal title="Apply the counts?" onClose={() => setConfirm(false)}>
          <p className="text-sm text-slate-600">{t.counted} counted item(s) will be set to their count. {t.differences} of them change
            {t.value_difference != null && <> (value {fmtMoney(t.value_difference)})</>}. Missing units are recorded as stock-take losses, not sales. This cannot be undone.</p>
          <div className="mt-5 flex justify-end gap-2"><button className="btn" onClick={() => setConfirm(false)}>Back</button><button className="btn btn-primary" onClick={() => act("apply")}>Apply</button></div>
        </Modal>
      )}
    </>
  );
}

function Back() {
  return <Link to="/stocktakes" className="mb-3 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="h-4 w-4" /> All stock-takes</Link>;
}
