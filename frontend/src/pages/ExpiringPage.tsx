import { AlertTriangle, CalendarClock, PackageMinus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { CountUp } from "../components/controls";
import { PeriodPicker } from "../components/platform";
import StockPanel from "../components/StockPanel";
import { Empty, ErrorBanner, PageHeader, Spinner } from "../components/ui";
import { EDIT, useAuth } from "../hooks/useAuth";
import { useCatalog } from "../hooks/useCatalog";
import { errMsg, fmtMoney, http } from "../services/api";
import { ExpiringLot, Item } from "../types";

/** Batches that expire soon (or already did), earliest first, with a quick write-off. */
export default function ExpiringPage() {
  const { locations } = useCatalog();
  const canWriteoff = useAuth().can("inventory.writeoff", EDIT);
  const [days, setDays] = useState(30);
  const [lots, setLots] = useState<ExpiringLot[] | null>(null);
  const [item, setItem] = useState<Item | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => http.get("/api/stock/expiring", { params: { days } }).then((r) => setLots(r.data.lots)).catch((e) => setError(errMsg(e))), [days]);
  useEffect(() => { load(); }, [load]);
  const openItem = async (id: number) => { try { setItem((await http.get(`/api/inventory/${id}`)).data); } catch (e) { setError(errMsg(e)); } };

  const expired = (lots ?? []).filter((l) => l.days_left < 0);
  const value = (lots ?? []).reduce((a, l) => a + (l.value ?? 0), 0);
  const seeValue = (lots ?? []).some((l) => l.value != null);

  return (
    <>
      <PageHeader title="Expiring soon" subtitle="Batches that expire within the period, or already expired - earliest first"
        actions={<PeriodPicker days={days} onChange={setDays} />} />
      <ErrorBanner message={error} onClose={() => setError("")} />
      {!lots ? <Spinner label="Loading…" /> : <>
        <div className="stagger mb-5 grid gap-4 sm:grid-cols-3">
          <div className={`p-5 ${expired.length ? "card-hero" : "card"}`}><div className="flex items-center gap-2 text-sm text-slate-500"><AlertTriangle className="h-4 w-4" /> Already expired</div>
            <div className="mt-1 text-2xl font-extrabold text-slate-900"><CountUp value={expired.reduce((a, l) => a + l.quantity, 0)} /> units</div>
            <div className="text-xs text-slate-400">{expired.length} batch(es)</div></div>
          <div className="card p-5"><div className="flex items-center gap-2 text-sm text-slate-500"><CalendarClock className="h-4 w-4" /> Expiring within {days} days</div>
            <div className="mt-1 text-2xl font-extrabold"><CountUp value={lots.length - expired.length} /> batch(es)</div></div>
          <div className="card p-5"><div className="text-sm text-slate-500">Value at risk (cost)</div>
            <div className="mt-1 text-2xl font-extrabold">{seeValue ? <CountUp value={value} format={fmtMoney} /> : "—"}</div></div>
        </div>
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="table-head"><tr><th className="th">Item</th><th className="th">Location</th><th className="th">Batch</th><th className="th">Expires</th><th className="th text-right">Units</th><th className="th text-right">Value</th><th className="th" /></tr></thead>
            <tbody className="divide-y divide-slate-100/80">
              {lots.map((l) => (
                <tr key={l.lot_id} className={l.days_left < 0 ? "bg-red-50/60" : ""}>
                  <td className="td font-medium">{l.item_name}</td>
                  <td className="td">{l.location_name ?? "—"}</td>
                  <td className="td font-mono text-xs">{l.lot_code ?? "—"}</td>
                  <td className="td whitespace-nowrap">{new Date(l.expiry_date).toLocaleDateString("en-GB")}
                    <span className={`pill ml-2 ${l.days_left < 0 ? "bg-red-50 text-red-700" : l.days_left <= 7 ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>
                      {l.days_left < 0 ? `${-l.days_left} d ago` : l.days_left === 0 ? "today" : `${l.days_left} d`}</span></td>
                  <td className="td text-right tabular-nums">{l.quantity} <span className="text-xs text-slate-400">{l.unit}</span></td>
                  <td className="td text-right tabular-nums">{l.value == null ? "—" : fmtMoney(l.value)}</td>
                  <td className="td text-right">{canWriteoff && <button className="btn !px-2.5 !py-1.5 text-xs" onClick={() => openItem(l.item_id)}><PackageMinus className="h-3.5 w-3.5" /> Write off / move</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!lots.length && <Empty>Nothing expires within {days} days. 🎉</Empty>}
        </div>
      </>}
      {item && <StockPanel item={item} locations={locations} initial="writeoff" onClose={() => setItem(null)} onChanged={load} />}
    </>
  );
}
