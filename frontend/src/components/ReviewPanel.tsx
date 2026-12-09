import { EDIT, useAuth } from "../hooks/useAuth";
import { AlertTriangle, Check, Eye, Filter, RotateCcw, Target, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { errMsg, http } from "../services/api";
import { Category, Correction, Item, Location, Operation, RetryOptions } from "../types";
import AnnotatedImage from "./AnnotatedImage";
import { ErrorBanner, StatusBadge } from "./ui";

interface Edit { category_id: number | null; quantity: number; removed: boolean; new_name: string | null }

/** Review of recognition results: corrections, confirmation or rejection.
 *  The inventory is changed ONLY after pressing "Confirm". */
export default function ReviewPanel({ op, categories, locations, onChanged, onRetry }: {
  op: Operation; categories: Category[]; locations: Location[];
  onChanged: (op: Operation, lowStock?: Item[]) => void; onRetry?: (opts?: RetryOptions) => void;
}) {
  const { can } = useAuth();
  const canConfirm = can("recognition.confirm", EDIT), canReject = can("recognition", EDIT);
  const reviewable = op.status === "PENDING_REVIEW";
  const [edits, setEdits] = useState<Record<number, Edit>>(() =>
    Object.fromEntries(op.detections.map((d) => [d.id,
      { category_id: d.category_id, quantity: d.quantity, removed: d.removed, new_name: null as string | null }])));
  const [mode, setMode] = useState<"set" | "add">("set");
  const [zeroMissing, setZeroMissing] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const catById = useMemo(() => Object.fromEntries(categories.map((c) => [c.id, c])), [categories]);
  const locName = (id: number | null | undefined) =>
    locations.find((l) => l.id === id)?.name ?? "— (not set)";

  const view = op.detections.map((d) => {
    const e = reviewable ? edits[d.id] : { new_name: null };
    const merged = { ...d, ...e };
    // UNKNOWN: the model was not confident, so it gets no label until the user decides
    return { ...merged, unknown: d.low_confidence && !merged.category_id && !(merged.new_name ?? "").trim() };
  });
  const labelOf = (d: (typeof view)[number]) =>
    (d.new_name ?? "").trim() || (d.category_id ? catById[d.category_id]?.name : null) || (d.unknown ? "Unknown" : `New: ${d.class_name}`);
  const labels = Object.fromEntries(view.map((d) => [d.id, labelOf(d)]));
  const totals = useMemo(() => {
    const t: Record<string, number> = {};
    for (const d of view) if (!d.removed) t[labels[d.id]] = (t[labels[d.id]] ?? 0) + d.quantity;
    return t;
  }, [view]);
  const lowCount = view.filter((d) => d.unknown && !d.removed).length;

  const patch = (id: number, p: Partial<Edit>) => setEdits((e) => ({ ...e, [id]: { ...e[id], ...p } }));

  async function confirm() {
    setBusy(true); setError("");
    const corrections: Correction[] = op.detections.map((d) => ({
      detection_id: d.id, category_id: edits[d.id].category_id, quantity: edits[d.id].quantity,
      removed: edits[d.id].removed, ...((edits[d.id].new_name ?? "").trim() ? { new_category_name: edits[d.id].new_name!.trim() } : {}) }));
    try {
      const r = await http.post(`/api/recognition/${op.id}/confirm`, { corrections, mode, zero_missing: zeroMissing });
      onChanged(r.data.operation, r.data.low_stock);
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }
  async function reject() {
    if (!window.confirm("Reject this operation? The inventory will not be changed.")) return;
    setBusy(true); setError("");
    try { onChanged((await http.post(`/api/recognition/${op.id}/reject`)).data); }
    catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <StatusBadge status={op.status} />
        <span>Operation #{op.id}</span>
        {op.model_version && <span className="text-slate-400">· model {op.model_version}</span>}
        {op.confidence_threshold != null && <span className="text-slate-400">· threshold {Math.round(op.confidence_threshold * 100)}%</span>}
      </div>
      {op.error && (
        <ErrorBanner message={op.status === "FAILED" ? `Recognition failed: ${op.error}` : op.error} />
      )}
      {(op.status === "FAILED" || op.status === "REJECTED") && onRetry && (
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={() => onRetry()}><RotateCcw className="h-4 w-4" /> Try again</button>
          {op.status === "REJECTED" && op.known_only && op.ignored > 0 && (
            <button className="btn" onClick={() => onRetry({ known_only: false })}><Eye className="h-4 w-4" /> Show all objects</button>
          )}
        </div>
      )}
      {op.status === "PENDING_REVIEW" && onRetry && (op.ignored > 0 || op.focus === "single") && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
          {op.ignored > 0 && (
            <span className="flex items-center gap-2"><Filter className="h-4 w-4 shrink-0" />
              {op.ignored} other object{op.ignored === 1 ? " was" : "s were"} ignored ({op.known_only ? "not in your categories or too small" : "too small"}).
              {op.known_only && <button className="font-medium underline" onClick={() => onRetry({ known_only: false })}>Show all objects</button>}
            </span>
          )}
          {op.focus === "single" && (
            <span className="flex items-center gap-2"><Target className="h-4 w-4 shrink-0" />
              Single-item mode: only the main object is counted; use ↺ on a row to count another.
              <button className="font-medium underline" onClick={() => onRetry({ focus: "all" })}>Count all</button>
            </span>
          )}
        </div>
      )}
      {error && <ErrorBanner message={error} onClose={() => setError("")} />}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {op.image_url && (
          <AnnotatedImage src={op.image_url} detections={view} labels={labels}
                          selected={selected} onSelect={setSelected} />
        )}
        <div className="space-y-3">
          <div className="card p-3">
            <h2 className="mb-2 text-base">Counted</h2>
            {Object.keys(totals).length ? (
              <ul className="space-y-1 text-sm">
                {Object.entries(totals).map(([n, c]) => (
                  <li key={n} className="flex justify-between"><span>{n}</span><b>{c}</b></li>
                ))}
              </ul>
            ) : <p className="text-sm text-slate-500">No active detections.</p>}
            <p className="mt-2 text-xs text-slate-500">
              <span className="mr-2 inline-block h-2 w-2 rounded-full bg-emerald-500" />confident
              <span className="mx-2 inline-block h-2 w-2 rounded-full bg-amber-500" />unknown
              <span className="mx-2 inline-block h-2 w-2 rounded-full bg-slate-400" />removed
            </p>
          </div>
          {reviewable && lowCount > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{lowCount} unknown object{lowCount === 1 ? "" : "s"}: the model is not confident enough to name {lowCount === 1 ? "it" : "them"}. Choose a category (or create one) or remove {lowCount === 1 ? "it" : "them"}.</span>
            </div>
          )}
        </div>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead className="table-head">
            <tr><th className="th">Object</th><th className="th">Confidence</th><th className="th">Quantity</th>
              <th className="th">Category</th><th className="th">Storage location</th><th className="th" /></tr>
          </thead>
          <tbody className="divide-y divide-slate-100/80">
            {view.map((d) => (
              <tr key={d.id} onClick={() => setSelected(d.id)}
                  className={`${d.removed ? "opacity-50" : ""} ${selected === d.id ? "bg-brand-50" : d.unknown && !d.removed ? "bg-amber-50" : ""}`}>
                <td className="td font-medium">{d.unknown || d.low_confidence
                  ? <span>Unknown<span className="block text-xs font-normal text-slate-400" title="The model's low-confidence guess - not used as a label">guess: {d.class_name}</span></span>
                  : d.class_name}</td>
                <td className="td">
                  <span className={d.low_confidence ? "font-semibold text-amber-700" : ""}>{Math.round(d.confidence * 100)}%</span>
                  {d.low_confidence && <span className="ml-1 text-xs text-amber-700">below threshold</span>}
                </td>
                <td className="td">
                  {reviewable ? (
                    <input type="number" min={1} max={9999} className="input !w-20 !py-1" value={d.quantity}
                           aria-label="Quantity" disabled={d.removed}
                           onChange={(e) => patch(d.id, { quantity: Math.max(1, Number(e.target.value) || 1) })} />
                  ) : d.quantity}
                </td>
                <td className="td">
                  {reviewable ? (
                    <div className="flex min-w-[11rem] flex-col gap-1.5" onClick={(e) => e.stopPropagation()}>
                      <select className={`input !py-1 ${d.unknown && !d.removed ? "!border-amber-400" : ""}`} aria-label="Category" disabled={d.removed}
                              value={d.new_name !== null ? "__new__" : d.category_id ?? ""}
                              onChange={(e) => e.target.value === "__new__"
                                ? patch(d.id, { category_id: null, new_name: "" })
                                : patch(d.id, { category_id: e.target.value ? Number(e.target.value) : null, new_name: null })}>
                        <option value="">{d.low_confidence ? "- choose a category -" : `New category: ${d.class_name}`}</option>
                        {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        <option value="__new__">+ New category / rename…</option>
                      </select>
                      {d.new_name !== null && (
                        <input className="input !py-1" autoFocus placeholder="Category name" maxLength={120} aria-label="New category name"
                               value={d.new_name} disabled={d.removed} onChange={(e) => patch(d.id, { new_name: e.target.value })} />
                      )}
                    </div>
                  ) : labels[d.id]}
                </td>
                <td className="td text-slate-600">
                  {d.category_id && d.new_name === null ? locName(catById[d.category_id]?.default_location_id) : "—"}
                </td>
                <td className="td text-right">
                  {reviewable && (
                    <button className="btn btn-ghost !p-1.5" onClick={(e) => { e.stopPropagation(); patch(d.id, { removed: !d.removed }); }}
                            aria-label={d.removed ? "Restore detection" : "Remove detection"}
                            title={d.removed ? "Restore" : "Remove"}>
                      {d.removed ? <RotateCcw className="h-4 w-4" /> : <Trash2 className="h-4 w-4 text-red-600" />}
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!view.length && <tr><td colSpan={6} className="td text-center text-slate-500">No objects found</td></tr>}
          </tbody>
        </table>
      </div>

      {reviewable && (
        <div className="card space-y-3 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" checked={mode === "set"} onChange={() => setMode("set")} className="mt-1" />
              <span><b>Set quantity</b> - the inventory quantity becomes equal to the counted one.</span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" checked={mode === "add"} onChange={() => setMode("add")} className="mt-1" />
              <span><b>Add to existing</b> - the counted quantity is added.</span>
            </label>
          </div>
          <label className={`flex items-start gap-2 text-sm ${mode === "add" ? "opacity-50" : ""}`}>
            <input type="checkbox" disabled={mode === "add"} checked={zeroMissing}
                   onChange={(e) => setZeroMissing(e.target.checked)} className="mt-1" />
            <span>Set items in the same location that are not in the photo to 0.</span>
          </label>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {!canConfirm && <span className="mr-auto text-xs text-slate-500">You can review results, but applying them to the inventory is not part of your access role.</span>}
            {canReject && <button className="btn" onClick={reject} disabled={busy}><X className="h-4 w-4" /> Reject</button>}
            {canConfirm && <button className="btn btn-primary" onClick={confirm} disabled={busy}>
              <Check className="h-4 w-4" /> Confirm and update inventory
            </button>}
          </div>
        </div>
      )}
    </div>
  );
}
