import { Movement, MOVEMENT_LABEL } from "../types";
import { useAuth } from "../hooks/useAuth";
import { Download } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Empty, ErrorBanner, PageHeader } from "../components/ui";
import { downloadFile, errMsg, fmtDate, http } from "../services/api";
import { Item, Transaction } from "../types";

export default function InventoryHistoryPage() {
  const canExport = useAuth().can("inventory_history.export");
  const [rows, setRows] = useState<Transaction[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [itemId, setItemId] = useState("");
  const [opType, setOpType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [error, setError] = useState("");

  const filters = useCallback(() => ({
    item_id: itemId || undefined, op_type: opType || undefined,
    date_from: from ? new Date(from + "T00:00:00").toISOString() : undefined,
    date_to: to ? new Date(to + "T23:59:59").toISOString() : undefined,
  }), [itemId, opType, from, to]);

  useEffect(() => { http.get("/api/inventory", { params: { page_size: 100 } }).then((r) => setItems(r.data.items)).catch(() => {}); }, []);
  useEffect(() => {
    http.get("/api/history", { params: filters() }).then((r) => { setRows(r.data); setError(""); }).catch((e) => setError(errMsg(e)));
  }, [filters]);

  const exp = (format: "csv" | "xlsx") =>
    downloadFile("/api/export/history", { ...filters(), format }, `inventory_history.${format}`)
      .catch((e) => setError(e?.response?.status === 404 ? "Nothing to export." : errMsg(e)));

  return (
    <>
      <PageHeader title="Inventory history" subtitle="All quantity changes. History entries cannot be edited."
        actions={<>
          {canExport && <button className="btn" onClick={() => exp("csv")}><Download className="h-4 w-4" /> CSV</button>}
          {canExport && <button className="btn" onClick={() => exp("xlsx")}><Download className="h-4 w-4" /> XLSX</button>}
        </>} />
      <ErrorBanner message={error} />
      <div className="card mb-4 grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-4">
        <select className="input" value={itemId} onChange={(e) => setItemId(e.target.value)} aria-label="Item">
          <option value="">All items</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        </select>
        <select className="input" value={opType} onChange={(e) => setOpType(e.target.value)} aria-label="Operation type">
          <option value="">All types</option><option value="recognition">Recognition</option><option value="manual">Manual</option>
        </select>
        <input className="input" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
        <input className="input" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-label="To" />
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead className="table-head">
            <tr><th className="th">Date</th><th className="th">Item</th><th className="th">Was</th><th className="th">Became</th>
              <th className="th">Difference</th><th className="th">Type</th><th className="th">Reason</th><th className="th">User</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100/80">
            {rows.map((c) => (
              <tr key={c.id}>
                <td className="td whitespace-nowrap">{fmtDate(c.created_at)}</td>
                <td className="td font-medium">{c.item_name}{c.item_id === null && <span className="ml-2 text-xs text-slate-400">(deleted)</span>}</td>
                <td className="td">{c.old_quantity}</td><td className="td">{c.new_quantity}</td>
                <td className={`td font-semibold ${c.movement === "transfer" ? "text-slate-500" : c.difference >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                  {c.movement === "transfer" ? `⇄ ${c.units ?? ""}` : `${c.difference > 0 ? "+" : ""}${c.difference}`}</td>
                <td className="td whitespace-nowrap"><span className={`pill ${MOVE_TONE[c.movement] ?? "bg-slate-100 text-slate-600"}`}>{MOVEMENT_LABEL[c.movement as Movement] ?? c.movement}</span>
                  {c.op_type === "recognition" && <span className="block text-xs text-slate-400">AI recognition{c.operation_id ? ` #${c.operation_id}` : ""}</span>}</td>
                <td className="td text-slate-600">{c.reason}
                  {(c.location_name || c.to_location_name || c.lot_code || c.expiry_date || c.reference) && <span className="mt-0.5 block text-xs text-slate-400">
                    {[c.to_location_name ? `${c.location_name ?? "No location"} → ${c.to_location_name}` : c.location_name, c.lot_code && `batch ${c.lot_code}`,
                      c.expiry_date && `expires ${new Date(c.expiry_date).toLocaleDateString("en-GB")}`, c.reference].filter(Boolean).join(" · ")}</span>}</td>
                <td className="td text-slate-600">{c.user_name ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <Empty>No history entries found.</Empty>}
      </div>
    </>
  );
}

const MOVE_TONE: Record<string, string> = {
  receive: "bg-emerald-50 text-emerald-700", sale: "bg-brand-50 text-brand-700", transfer: "bg-sky-50 text-sky-800",
  writeoff: "bg-red-50 text-red-700", stocktake: "bg-amber-50 text-amber-800", count: "bg-slate-100 text-slate-700",
};
