import { AlertTriangle, ArrowDownRight, ArrowUpRight, Boxes, ClipboardCheck, Layers, ScanSearch } from "lucide-react";
import { ReactNode, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AreaChart, BarList, SegmentBar } from "../components/charts";
import { Empty, ErrorBanner, PageHeader, SOURCE_LABEL, Spinner, STATUS_COLOR, StatusBadge, statusLabel } from "../components/ui";
import { errMsg, fmtDate, http } from "../services/api";
import { OpStatus, Stats } from "../types";

function Kpi({ icon, tone, label, value, badge, caption, to }: {
  icon: ReactNode; tone: "brand" | "amber" | "emerald" | "red"; label: string; value: number | string;
  badge?: { text: string; good: boolean | null }; caption?: string; to?: string;
}) {
  const tones = { brand: "bg-brand-50 text-brand-600", amber: "bg-amber-50 text-amber-600", emerald: "bg-emerald-50 text-emerald-600", red: "bg-red-50 text-red-600" };
  const body = (
    <div className="card h-full p-5 transition hover:-translate-y-0.5 hover:shadow-pop">
      <div className="flex items-start justify-between">
        <span className={`grid h-11 w-11 place-items-center rounded-xl ${tones[tone]}`}>{icon}</span>
        {badge && (
          <span className={`pill ${badge.good === null ? "bg-slate-100 text-slate-600" : badge.good ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
            {badge.good === true && <ArrowUpRight className="h-3.5 w-3.5" />}{badge.good === false && <ArrowDownRight className="h-3.5 w-3.5" />}{badge.text}
          </span>
        )}
      </div>
      <div className="mt-4 text-3xl font-semibold tabular-nums tracking-tight text-slate-900">{value}</div>
      <div className="mt-1 text-sm text-slate-500">{label}</div>
      {caption && <div className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-400">{caption}</div>}
    </div>
  );
  return to ? <Link to={to} className="block">{body}</Link> : body;
}

function Panel({ title, action, children, className = "" }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card p-5 ${className}`}>
      <div className="mb-4 flex items-center justify-between gap-3"><h2>{title}</h2>{action}</div>
      {children}
    </section>
  );
}

function Segmented<T extends string | number>({ value, options, onChange, label }: {
  value: T; options: [T, string][]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-xs" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={String(v)} aria-pressed={value === v} onClick={() => onChange(v)}
                className={`rounded-[10px] px-2.5 py-1 font-medium transition ${value === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>{text}</button>
      ))}
    </div>
  );
}

export default function DashboardPage() {
  const [days, setDays] = useState(14);
  const [group, setGroup] = useState<"category" | "location">("category");
  const [s, setS] = useState<Stats | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { http.get("/api/stats", { params: { days } }).then((r) => setS(r.data)).catch((e) => setError(errMsg(e))); }, [days]);

  // Total quantity at the end of each day: current quantity minus later changes
  const series = useMemo(() => {
    if (!s) return [];
    let units = s.units_total;
    const out = [...s.changes_series].reverse().map((d) => { const p = { label: d.date.slice(5).replace("-", "/"), value: units }; units -= d.net; return p; });
    return out.reverse();
  }, [s]);

  if (!s) return <><PageHeader title="Overview" /><ErrorBanner message={error} />{!error && <Spinner label="Loading…" />}</>;

  const net7 = s.changes_series.slice(-7).reduce((a, d) => a + d.net, 0);
  const pending = s.operations.PENDING_REVIEW ?? 0;
  const opsTotal = Object.values(s.operations).reduce((a, b) => a + (b ?? 0), 0);
  const confirmed = s.operations.CONFIRMED ?? 0;
  const bars = ((group === "category" ? s.by_category : s.by_location) ?? []).slice(0, 6).map((r) => ({ name: r.name, value: r.units }));
  const order: OpStatus[] = ["CONFIRMED", "PENDING_REVIEW", "PROCESSING", "REJECTED", "FAILED"];

  return (
    <>
      <PageHeader title="Overview" subtitle="Live inventory status" />
      {pending > 0 && (
        <Link to="/recognition-history?status=PENDING_REVIEW"
              className="mb-5 flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 transition hover:brightness-95">
          <span className="flex items-center gap-2"><ClipboardCheck className="h-4 w-4" /> Recognitions awaiting confirmation: <b>{pending}</b></span><span className="font-medium">Review →</span>
        </Link>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={<Layers className="h-5 w-5" />} tone="brand" label="Total quantity" value={s.units_total}
             badge={{ text: `${net7 > 0 ? "+" : ""}${net7} in 7 d`, good: net7 === 0 ? null : net7 > 0 }} caption={`${s.categories_total} categories · ${s.locations_total} locations`} />
        <Kpi icon={<Boxes className="h-5 w-5" />} tone="emerald" label="Inventory items" value={s.items_total} to="/inventory" caption="All tracked items" />
        <Kpi icon={<AlertTriangle className="h-5 w-5" />} tone={s.low_stock.length ? "red" : "emerald"} label="Low stock" value={s.low_stock.length}
             badge={{ text: s.low_stock.length ? "Needs attention" : "All good", good: !s.low_stock.length }} to="/inventory?low_stock=1" caption="Below the minimum quantity" />
        <Kpi icon={<ScanSearch className="h-5 w-5" />} tone="amber" label="Recognitions" value={opsTotal} to="/recognition-history"
             badge={{ text: `${pending} waiting`, good: pending === 0 ? null : false }} caption={`Confirmed: ${confirmed}`} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Panel title="Total quantity over time" className="xl:col-span-2"
               action={<Segmented value={days} onChange={setDays} label="Period" options={[[7, "7 d"], [14, "14 d"], [30, "30 d"]]} />}>
          <div className="mb-2 flex items-baseline gap-2"><span className="text-3xl font-semibold tabular-nums text-slate-900">{s.units_total}</span><span className="text-sm text-slate-500">pcs now</span></div>
          <AreaChart data={series} title="Total quantity by day" />
        </Panel>
        <Panel title="Quantity by" action={<Segmented value={group} onChange={setGroup} label="Grouping" options={[["category", "Categories"], ["location", "Locations"]]} />}>
          <BarList rows={bars} />
        </Panel>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <section className="card overflow-hidden xl:col-span-2">
          <div className="flex items-center justify-between p-5 pb-3"><h2>Latest recognitions</h2><Link to="/recognition-history" className="text-sm font-medium text-brand-600 hover:underline">All →</Link></div>
          {s.recent_operations.length ? (
            <div className="scroll-thin overflow-x-auto"><table className="w-full">
              <thead className="table-head"><tr><th className="th w-16" /><th className="th">No.</th><th className="th">Date</th><th className="th">Source</th><th className="th">Result</th><th className="th">Status</th></tr></thead>
              <tbody className="divide-y divide-slate-100/80">
                {s.recent_operations.map((o) => (
                  <tr key={o.id} className="transition hover:bg-slate-50/70">
                    <td className="td">{o.image_url && <img src={o.image_url} alt="" className="h-9 w-12 rounded-lg object-cover" />}</td>
                    <td className="td font-medium">#{o.id}</td><td className="td whitespace-nowrap text-slate-500">{fmtDate(o.created_at)}</td>
                    <td className="td">{SOURCE_LABEL[o.source]}</td>
                    <td className="td max-w-[220px] truncate text-slate-600">{Object.entries(o.counts).map(([n, c]) => `${n}: ${c}`).join(", ") || "—"}</td>
                    <td className="td"><StatusBadge status={o.status} /></td>
                  </tr>
                ))}
              </tbody></table></div>
          ) : <Empty>No recognitions yet. <Link className="text-brand-600 underline" to="/recognition">Start</Link></Empty>}
        </section>

        <div className="space-y-6">
          <Panel title="Recognition statuses"><SegmentBar parts={order.map((k) => ({ label: statusLabel(k), value: s.operations[k] ?? 0, color: STATUS_COLOR[k] }))} /></Panel>
          <Panel title="Low stock" action={s.low_stock.length > 0 && <Link to="/inventory?low_stock=1" className="text-sm font-medium text-brand-600 hover:underline">All →</Link>}>
            {s.low_stock.length ? (
              <ul className="space-y-3.5">
                {s.low_stock.slice(0, 4).map((i) => (
                  <li key={i.id}>
                    <div className="mb-1.5 flex justify-between gap-3 text-sm"><span className="truncate text-slate-700">{i.name}</span><span className="whitespace-nowrap"><b className="text-red-600">{i.quantity}</b> <span className="text-slate-400">/ {i.min_quantity}</span></span></div>
                    <div className="h-1.5 rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-red-500" style={{ width: `${Math.min(100, (i.quantity / i.min_quantity) * 100)}%` }} /></div>
                  </li>
                ))}
              </ul>
            ) : <p className="py-4 text-center text-sm text-slate-500">All items have enough stock.</p>}
          </Panel>
        </div>
      </div>

      <Panel title="Latest inventory changes" className="mt-6" action={<Link to="/inventory-history" className="text-sm font-medium text-brand-600 hover:underline">Full history →</Link>}>
        {s.recent_changes.length ? (
          <ul className="grid gap-x-8 gap-y-1 md:grid-cols-2">
            {s.recent_changes.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 border-b border-slate-100/80 py-2.5 text-sm last:border-0">
                <span className="min-w-0"><span className="block truncate font-medium text-slate-800">{c.item_name}</span><span className="block truncate text-xs text-slate-400">{c.reason} · {fmtDate(c.created_at)}</span></span>
                <span className="whitespace-nowrap tabular-nums text-slate-500">{c.old_quantity} → <b className="text-slate-900">{c.new_quantity}</b>
                  <span className={`pill ml-2 ${c.difference >= 0 ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{c.difference > 0 ? "+" : ""}{c.difference}</span></span>
              </li>
            ))}
          </ul>
        ) : <Empty>No changes yet.</Empty>}
      </Panel>
    </>
  );
}
