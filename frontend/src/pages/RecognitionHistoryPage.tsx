import { useAuth } from "../hooks/useAuth";
import { Download, Eye } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import ReviewPanel from "../components/ReviewPanel";
import { Empty, ErrorBanner, Modal, PageHeader, SOURCE_LABEL, StatusBadge } from "../components/ui";
import { useCatalog } from "../hooks/useCatalog";
import { downloadFile, errMsg, fmtDate, http } from "../services/api";
import { Operation } from "../types";

export default function RecognitionHistoryPage() {
  const canExport = useAuth().can("recognition_history.export");
  const { categories, locations, reload } = useCatalog();
  const [params, setParams] = useSearchParams();
  const [ops, setOps] = useState<Operation[]>([]);
  const [status, setStatus] = useState(params.get("status") ?? "");
  const [open, setOpen] = useState<Operation | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try { setOps((await http.get("/api/recognition", { params: { status: status || undefined } })).data); setError(""); }
    catch (e) { setError(errMsg(e)); }
  }, [status]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {  // link ?open=ID (e.g. from the monitoring page)
    const id = params.get("open");
    if (id) http.get(`/api/recognition/${id}`).then((r) => setOpen(r.data)).catch(() => {});
  }, [params]);

  useEffect(() => {  // follow an operation that is being re-run
    if (open?.status !== "PROCESSING") return;
    const t = setInterval(() => http.get(`/api/recognition/${open.id}`).then((r) => { setOpen(r.data); if (r.data.status !== "PROCESSING") load(); }).catch(() => {}), 1500);
    return () => clearInterval(t);
  }, [open, load]);

  const close = () => { setOpen(null); const p = new URLSearchParams(params); p.delete("open"); setParams(p, { replace: true }); };

  return (
    <>
      <PageHeader title="Recognition history" subtitle="All recognition operations and their results"
        actions={canExport && <>
          <button className="btn" onClick={() => downloadFile("/api/export/recognition", { format: "csv" }, "recognition_history.csv").catch((e) => setError(errMsg(e)))}><Download className="h-4 w-4" /> CSV</button>
          <button className="btn" onClick={() => downloadFile("/api/export/recognition", { format: "xlsx" }, "recognition_history.xlsx").catch((e) => setError(errMsg(e)))}><Download className="h-4 w-4" /> XLSX</button>
        </>} />
      <ErrorBanner message={error} />
      <div className="card mb-4 p-3">
        <select className="input max-w-xs" value={status} aria-label="Status" onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          <option value="PENDING_REVIEW">Awaiting confirmation</option><option value="CONFIRMED">Confirmed</option>
          <option value="REJECTED">Rejected</option><option value="FAILED">Failed</option><option value="PROCESSING">Processing</option>
        </select>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead className="table-head">
            <tr><th className="th w-16" /><th className="th">#</th><th className="th">Date</th><th className="th">Source</th><th className="th">User</th><th className="th">Result</th><th className="th">Status</th><th className="th" /></tr>
          </thead>
          <tbody className="divide-y divide-slate-100/80">
            {ops.map((o) => (
              <tr key={o.id}>
                <td className="td">{o.image_url && <img src={o.image_url} alt="" className="h-9 w-12 rounded object-cover" />}</td>
                <td className="td">{o.id}</td><td className="td whitespace-nowrap">{fmtDate(o.created_at)}</td>
                <td className="td">{SOURCE_LABEL[o.source]}</td>
                <td className="td text-slate-600">{o.user_name ?? "—"}</td>
                <td className="td text-slate-600">{Object.entries(o.counts).map(([n, c]) => `${n}: ${c}`).join(", ") || o.error || "—"}</td>
                <td className="td"><StatusBadge status={o.status} /></td>
                <td className="td text-right"><button className="btn" onClick={() => setOpen(o)}><Eye className="h-4 w-4" /> Open</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!ops.length && <Empty>No operations found.</Empty>}
      </div>
      {open && (
        <Modal title={`Recognition #${open.id}`} wide onClose={close}>
          <ReviewPanel key={`${open.id}-${open.status}`} op={open} categories={categories} locations={locations}
                       onRetry={async (opts) => { try { setOpen((await http.post(`/api/recognition/${open.id}/retry`, opts ?? {})).data); load(); } catch (e) { setError(errMsg(e)); } }}
                       onChanged={(o) => { setOpen(o); load(); reload(); }} />
        </Modal>
      )}
    </>
  );
}
