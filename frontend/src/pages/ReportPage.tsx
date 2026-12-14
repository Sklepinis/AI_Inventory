import {
  ArrowDown, ArrowDownRight, ArrowLeft, ArrowUp, ArrowUpRight, Download, EyeOff, LayoutGrid, Lock, Mail, Pencil, Plus, Printer,
  RotateCcw, Save, Search, Trash2, X,
} from "lucide-react";
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AreaChart, BarList, ColumnChart, DonutChart } from "../components/charts";
import { CountUp, Skeleton } from "../components/controls";
import ScheduleModal from "../components/ScheduleModal";
import WidgetExplain from "../components/WidgetExplain";
import { ErrorBanner, Modal, Spinner } from "../components/ui";
import { useCatalog } from "../hooks/useCatalog";
import { downloadFile, errMsg, fmtMoney, fmtNum, http } from "../services/api";
import { Metric, Report, ReportConfig, ReportData, Widget, WidgetData, WidgetSize, WidgetType } from "../types";
import { REPORT_ICON } from "./ReportsPage";

const SPAN: Record<WidgetSize, string> = {
  sm: "col-span-12 sm:col-span-6 xl:col-span-3",
  third: "col-span-12 md:col-span-6 xl:col-span-4",
  md: "col-span-12 md:col-span-6",
  lg: "col-span-12 xl:col-span-8",
  full: "col-span-12",
};
const SIZE_LABEL: Record<WidgetSize, string> = { sm: "Quarter", third: "Third", md: "Half", lg: "Two thirds", full: "Full width" };
const TYPE_LABEL: Record<WidgetType, string> = { kpi: "Number", line: "Line chart", bar: "Bar chart", donut: "Donut", table: "Table" };
const PERIODS: [number, string][] = [[7, "7 d"], [30, "30 d"], [90, "90 d"], [365, "1 year"]];
const MONEY_COLUMNS = new Set(["Cost price", "Sale price", "Unit price", "Revenue", "Profit", "Stock value", "Reorder cost"]);
const LOWER_IS_BETTER = new Set(["failed_count", "units_out", "low_stock_count", "out_of_stock_count", "reorder_units", "reorder_cost"]);

const uid = () => Math.random().toString(36).slice(2, 10);

function formatter(m?: Metric) {
  if (m?.format === "money") return (v: number) => fmtMoney(v);
  if (m?.format === "percent") return (v: number) => `${fmtNum(v, 1)}%`;
  return (v: number) => fmtNum(v, 2);
}

interface Filters { days: number; from: string; to: string; category_id: string; location_id: string }

export default function ReportPage() {
  const { key = "" } = useParams();
  const { categories, locations } = useCatalog();
  const [report, setReport] = useState<Report | null>(null);
  const [metrics, setMetrics] = useState<Record<string, Metric>>({});
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState<Filters | null>(null);
  const [draft, setDraft] = useState<{ name: string; description: string; config: ReportConfig } | null>(null);
  const [adding, setAdding] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [error, setError] = useState("");
  const req = useRef(0);

  useEffect(() => {
    http.get("/api/reports/metrics").then((r) => setMetrics(Object.fromEntries((r.data.metrics as Metric[]).map((m) => [m.key, m])))).catch(() => {});
    http.get(`/api/reports/${key}`).then((r) => {
      const rep: Report = r.data;
      setReport(rep);
      setFilters({ days: rep.config.days, from: "", to: "", category_id: rep.config.category_id ? String(rep.config.category_id) : "", location_id: rep.config.location_id ? String(rep.config.location_id) : "" });
    }).catch((e) => setError(errMsg(e)));
  }, [key]);

  const params = useMemo(() => filters && ({
    ...(filters.from && filters.to ? { date_from: filters.from, date_to: filters.to } : { days: filters.days }),
    category_id: filters.category_id || 0, location_id: filters.location_id || 0,
  }), [filters]);

  // numbers: the saved report, or (while customising) the unsaved draft
  const load = useCallback(async () => {
    if (!params || !report) return;
    const n = ++req.current;
    setLoading(true);
    try {
      const r = draft
        ? await http.post(`/api/reports/${key}/preview`, draft.config, { params })
        : await http.get(`/api/reports/${key}/data`, { params });
      if (n === req.current) { setData(r.data); setError(""); }
    } catch (e) { if (n === req.current) setError(errMsg(e)); }
    finally { if (n === req.current) setLoading(false); }
  }, [key, params, report, draft]);
  useEffect(() => { const t = setTimeout(load, draft ? 300 : 0); return () => clearTimeout(t); }, [load, draft]);

  if (!report || !filters) return <><BackLink /><ErrorBanner message={error} />{!error && <Spinner label="Loading…" />}</>;

  const editing = draft !== null;
  const cfg = draft?.config ?? report.config;
  const Icon = REPORT_ICON[report.key] ?? LayoutGrid;
  const heroId = cfg.widgets.find((w) => w.type === "kpi")?.id; // the headline figure gets the gradient card
  const setCfg = (c: Partial<ReportConfig>) => draft && setDraft({ ...draft, config: { ...draft.config, ...c } });
  const setWidget = (id: string, w: Partial<Widget>) => setCfg({ widgets: cfg.widgets.map((x) => (x.id === id ? { ...x, ...w } : x)) });
  const move = (i: number, d: -1 | 1) => {
    const ws = [...cfg.widgets]; const j = i + d;
    if (j < 0 || j >= ws.length) return;
    [ws[i], ws[j]] = [ws[j], ws[i]]; setCfg({ widgets: ws });
  };

  async function save() {
    if (!draft) return;
    // the filters on screen become the report's defaults
    const config = { ...draft.config, days: filters!.days, category_id: filters!.category_id ? Number(filters!.category_id) : null, location_id: filters!.location_id ? Number(filters!.location_id) : null };
    try { const r = await http.put(`/api/reports/${key}`, { name: draft.name.trim() || report!.name, description: draft.description, config }); setReport(r.data); setDraft(null); }
    catch (e) { setError(errMsg(e)); }
  }
  async function reset() {
    if (!window.confirm("Reset this report to its default widgets and name? Your customisation will be lost.")) return;
    try { const r = await http.post(`/api/reports/${key}/reset`); setReport(r.data); setDraft(null); } catch (e) { setError(errMsg(e)); }
  }
  const exp = (format: "csv" | "xlsx") => downloadFile(`/api/reports/${key}/export`, { ...params, format }, `report_${key}.${format}`).catch((e) => setError(errMsg(e)));

  const periodText = data ? `${new Date(data.period.start).toLocaleDateString("en-GB")} – ${new Date(new Date(data.period.end).getTime() - 1).toLocaleDateString("en-GB")}` : "";
  const catName = categories.find((c) => String(c.id) === filters.category_id)?.name;
  const locName = locations.find((l) => String(l.id) === filters.location_id)?.name;
  const filterText = `${catName ? `Category: ${catName}` : "All categories"} · ${locName ? `Location: ${locName}` : "all locations"}.`;

  return (
    <>
      <BackLink />
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><Icon className="h-5 w-5" /></span>
          {editing ? (
            <div className="min-w-0 space-y-1.5">
              <input className="input !py-1.5 text-lg font-semibold" value={draft.name} maxLength={120} aria-label="Report name" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              <input className="input !py-1 text-sm" value={draft.description} maxLength={300} aria-label="Report description" onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </div>
          ) : (
            <div className="min-w-0">
              <h1>{report.name}</h1>
              <p className="mt-1 text-sm text-slate-500">{report.description}</p>
              <p className="mt-1 text-xs text-slate-400">{periodText}{catName ? ` · ${catName}` : ""}{locName ? ` · ${locName}` : ""}</p>
            </div>
          )}
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          {editing ? <>
            <button className="btn" onClick={reset}><RotateCcw className="h-4 w-4" /> Reset to default</button>
            <button className="btn" onClick={() => setDraft(null)}><X className="h-4 w-4" /> Cancel</button>
            <button className="btn btn-primary" onClick={save}><Save className="h-4 w-4" /> Save report</button>
          </> : <>
            <button className="btn" onClick={() => exp("xlsx")}><Download className="h-4 w-4" /> Excel</button>
            <button className="btn" onClick={() => exp("csv")}><Download className="h-4 w-4" /> CSV</button>
            <button className="btn" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print / PDF</button>
            <button className="btn" onClick={() => setScheduling(true)}><Mail className="h-4 w-4" /> E-mail me</button>
            {report.can_edit && <button className="btn btn-primary" onClick={() => setDraft({ name: report.name, description: report.description, config: structuredClone(report.config) })}><Pencil className="h-4 w-4" /> Customise</button>}
          </>}
        </div>
      </div>
      <ErrorBanner message={error} onClose={() => setError("")} />

      {/* filters: one row above the widgets */}
      <div className="no-print card mb-5 flex flex-wrap items-center gap-3 p-3">
        <div className="inline-flex rounded-full bg-slate-100 p-1 text-xs" role="group" aria-label="Period">
          {PERIODS.map(([d, label]) => (
            <button key={d} aria-pressed={!filters.from && filters.days === d} onClick={() => setFilters({ ...filters, days: d, from: "", to: "" })}
                    className={`rounded-full px-2.5 py-1.5 font-medium transition ${!filters.from && filters.days === d ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>{label}</button>
          ))}
        </div>
        <span className="flex items-center gap-1.5 text-xs text-slate-500">
          <input type="date" className="input !w-auto !py-1.5 text-xs" value={filters.from} aria-label="From" onChange={(e) => setFilters({ ...filters, from: e.target.value })} />–
          <input type="date" className="input !w-auto !py-1.5 text-xs" value={filters.to} aria-label="To" onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
        </span>
        <select className="input !w-auto !py-1.5 text-sm" value={filters.category_id} aria-label="Category" onChange={(e) => setFilters({ ...filters, category_id: e.target.value })}>
          <option value="">All categories</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="input !w-auto !py-1.5 text-sm" value={filters.location_id} aria-label="Storage location" onChange={(e) => setFilters({ ...filters, location_id: e.target.value })}>
          <option value="">All locations</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        {loading && <Spinner />}
        {editing && <span className="ml-auto text-xs text-slate-500">Saving keeps these filters as the report's default.</span>}
      </div>

      {editing && (
        <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-brand-300 bg-brand-50/60 px-4 py-3 text-sm text-brand-900">
          <span>Customising: change each widget's display, size and title, reorder them or remove them. Numbers update live.</span>
          <button className="btn btn-primary !py-1.5" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add widget</button>
        </div>
      )}

      <div className="stagger grid grid-cols-12 gap-4">
        {cfg.widgets.map((w, i) => {
          const m = metrics[w.metric];
          return (
            <section key={w.id} className={`flex min-w-0 flex-col p-5 ${SPAN[w.size]} ${!editing && w.id === heroId ? "card-hero" : `card ${editing ? "ring-1 ring-brand-200" : "hover:shadow-pop"}`}`}>
              {editing && (
                <div className="no-print -mx-1 -mt-1 mb-3 flex flex-wrap items-center gap-1.5 border-b border-slate-100 pb-3">
                  <select className="input !w-auto !py-1 text-xs" value={w.type} aria-label="Display" onChange={(e) => setWidget(w.id, { type: e.target.value as WidgetType })}>
                    {(m?.types ?? [w.type]).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
                  </select>
                  <select className="input !w-auto !py-1 text-xs" value={w.size} aria-label="Size" onChange={(e) => setWidget(w.id, { size: e.target.value as WidgetSize })}>
                    {(Object.keys(SIZE_LABEL) as WidgetSize[]).map((s) => <option key={s} value={s}>{SIZE_LABEL[s]}</option>)}
                  </select>
                  <span className="ml-auto flex">
                    <button className="btn btn-ghost !p-1" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move earlier"><ArrowUp className="h-4 w-4" /></button>
                    <button className="btn btn-ghost !p-1" onClick={() => move(i, 1)} disabled={i === cfg.widgets.length - 1} aria-label="Move later"><ArrowDown className="h-4 w-4" /></button>
                    <button className="btn btn-ghost !p-1 text-red-600" onClick={() => setCfg({ widgets: cfg.widgets.filter((x) => x.id !== w.id) })} aria-label="Remove widget"><Trash2 className="h-4 w-4" /></button>
                  </span>
                </div>
              )}
              {editing
                ? <input className="input mb-3 !py-1 text-sm font-semibold" value={w.title ?? ""} placeholder={m?.label ?? w.metric} aria-label="Widget title"
                         onChange={(e) => setWidget(w.id, { title: e.target.value || null })} />
                : <div className="mb-3 flex items-start justify-between gap-2">
                    <h2 className="text-sm font-semibold text-slate-700">{w.title || m?.label || w.metric}</h2>
                    <WidgetExplain title={w.title || m?.label || w.metric} metric={m} data={data?.widgets[w.id]} period={data?.period} filterText={filterText} />
                  </div>}
              <div className="min-w-0 flex-1">
                <WidgetBody widget={w} metric={m} data={data?.widgets[w.id]} days={filters.from ? undefined : filters.days} />
              </div>
            </section>
          );
        })}
        {!cfg.widgets.length && <div className="col-span-12 card p-10 text-center text-sm text-slate-500">This report has no widgets.{editing ? " Add one above." : ""}</div>}
      </div>

      {scheduling && <ScheduleModal reportKey={report.key} reportName={report.name} onClose={() => setScheduling(false)} />}
      {adding && draft && (
        <AddWidget metrics={Object.values(metrics)} onClose={() => setAdding(false)}
                   onAdd={(w) => { setCfg({ widgets: [...cfg.widgets, w] }); setAdding(false); }} />
      )}
    </>
  );
}

function BackLink() {
  return <Link to="/reports" className="no-print mb-3 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="h-4 w-4" /> All reports</Link>;
}

function Note({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return <div className="flex h-full min-h-[80px] items-center justify-center gap-2 text-center text-sm text-slate-500">{icon}{children}</div>;
}

function WidgetBody({ widget, metric, data, days }: { widget: Widget; metric?: Metric; data?: WidgetData; days?: number }) {
  const fmt = formatter(metric);
  if (!data) return widget.type === "kpi"
    ? <div className="space-y-2"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-4 w-1/2" /></div>
    : <div className="space-y-2.5"><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-28 w-full" /></div>;
  if ("hidden" in data) return <Note icon={<Lock className="h-4 w-4" />}>{data.hidden}</Note>;
  if ("error" in data) return <Note icon={<EyeOff className="h-4 w-4" />}>{data.error}</Note>;

  if ("value" in data) {
    const v = data.value ?? 0, p = data.previous;
    let delta: ReactNode = null;
    if (p !== null && p !== undefined) {
      const diff = v - p;
      const good = diff === 0 ? null : (diff > 0) !== LOWER_IS_BETTER.has(widget.metric);
      const pct = p !== 0 ? `${diff > 0 ? "+" : ""}${fmtNum((diff / Math.abs(p)) * 100, 0)}%` : diff > 0 ? "new" : "—";
      delta = (
        <span className={`pill ${good === null ? "bg-slate-100 text-slate-600" : good ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
          {diff > 0 && <ArrowUpRight className="h-3.5 w-3.5" />}{diff < 0 && <ArrowDownRight className="h-3.5 w-3.5" />}{pct}
        </span>
      );
    }
    return (
      <div>
        <div className="text-3xl font-semibold tracking-tight text-slate-900"><CountUp value={v} format={fmt} /></div>
        {delta && <div className="mt-2 flex items-center gap-2 text-xs text-slate-500">{delta} vs previous {days ? `${days} days` : "period"} ({fmt(p ?? 0)})</div>}
        {!delta && <div className="mt-2 text-xs text-slate-400">Current</div>}
      </div>
    );
  }

  const title = widget.title || metric?.label || widget.metric;
  if ("points" in data) {
    if (!data.points.some((p) => p.value !== 0)) return <Note icon={null}>No activity in this period.</Note>;
    if (widget.type === "bar" || data.points.length < 2) return <ColumnChart data={data.points} title={title} fmt={fmt} />;
    return <AreaChart data={data.points} title={title} fmt={fmt} />;
  }
  if ("columns" in data) {
    if (!data.rows.length) return <Note icon={null}>Nothing to show.</Note>;
    return (
      <div className="scroll-thin -mx-5 max-h-96 overflow-auto">
        <table className="w-full text-sm">
          <thead className="table-head sticky top-0"><tr>{data.columns.map((c) => <th key={c} className={`th ${typeof data.rows[0]?.[data.columns.indexOf(c)] === "number" ? "text-right" : ""}`}>{c}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100/80">
            {data.rows.map((r, i) => (
              <tr key={i}>{r.map((cell, j) => (
                <td key={j} className={`td ${typeof cell === "number" ? "whitespace-nowrap text-right tabular-nums" : "max-w-[240px] truncate"}`}>
                  {typeof cell === "number" ? (MONEY_COLUMNS.has(data.columns[j]) ? fmtMoney(cell) : fmtNum(cell, 2)) : cell}
                </td>))}</tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  // breakdown rows
  if (!data.rows.length) return <Note icon={null}>No data for this period.</Note>;
  if (widget.type === "donut") return <DonutChart rows={data.rows} fmt={fmt} title={title} />;
  if (widget.type === "table") return (
    <table className="w-full text-sm"><tbody className="divide-y divide-slate-100/80">
      {data.rows.map((r) => <tr key={r.name}><td className="py-2 text-slate-600">{r.name}</td><td className="py-2 text-right font-semibold tabular-nums text-slate-900">{fmt(r.value)}</td></tr>)}
    </tbody></table>
  );
  return <BarList rows={data.rows.slice(0, 10)} fmt={fmt} />;
}

function AddWidget({ metrics, onClose, onAdd }: { metrics: Metric[]; onClose: () => void; onAdd: (w: Widget) => void }) {
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<Metric | null>(null);
  const [type, setType] = useState<WidgetType>("kpi");
  const [size, setSize] = useState<WidgetSize>("md");
  const groups = useMemo(() => {
    const out: Record<string, Metric[]> = {};
    for (const m of metrics) if (m.label.toLowerCase().includes(q.toLowerCase())) (out[m.group] ??= []).push(m);
    return out;
  }, [metrics, q]);
  const choose = (m: Metric) => { setPick(m); setType(m.types[0]); setSize(m.kind === "kpi" ? "sm" : m.kind === "table" ? "full" : "md"); };

  return (
    <Modal title="Add a widget" onClose={onClose} wide>
      <div className="grid gap-5 md:grid-cols-[3fr_2fr]">
        <div>
          <div className="relative mb-3"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="input !pl-9" placeholder="Search metrics…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></div>
          <div className="scroll-thin max-h-[50vh] space-y-4 overflow-y-auto pr-1">
            {Object.entries(groups).map(([g, ms]) => (
              <div key={g}>
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g}</div>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {ms.map((m) => (
                    <button key={m.key} onClick={() => choose(m)}
                            className={`rounded-xl border px-3 py-2 text-left text-sm transition ${pick?.key === m.key ? "border-brand-400 bg-brand-50 text-brand-800" : "border-slate-200 hover:bg-slate-50"}`}>
                      <span className="block font-medium">{m.label}</span>
                      <span className="block text-xs text-slate-400">{m.types.map((t) => TYPE_LABEL[t]).join(" · ")}{m.money ? " · needs price access" : ""}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="space-y-3">
          {pick ? <>
            <div><span className="label">Metric</span><p className="text-sm font-semibold text-slate-900">{pick.label}</p></div>
            <div><span className="label">Display</span>
              <div className="flex flex-wrap gap-1.5">{pick.types.map((t) => (
                <button key={t} onClick={() => setType(t)} className={`btn !px-3 !py-1.5 text-xs ${type === t ? "!border-brand-300 !bg-brand-50 !text-brand-700" : ""}`}>{TYPE_LABEL[t]}</button>
              ))}</div></div>
            <div><span className="label">Width</span>
              <div className="flex flex-wrap gap-1.5">{(Object.keys(SIZE_LABEL) as WidgetSize[]).map((s) => (
                <button key={s} onClick={() => setSize(s)} className={`btn !px-3 !py-1.5 text-xs ${size === s ? "!border-brand-300 !bg-brand-50 !text-brand-700" : ""}`}>{SIZE_LABEL[s]}</button>
              ))}</div></div>
            <button className="btn btn-primary w-full justify-center" onClick={() => onAdd({ id: uid(), metric: pick.key, type, size, title: null })}><Plus className="h-4 w-4" /> Add to report</button>
          </> : <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">Choose a metric on the left. Every metric works in any report: KPIs show a number with the change against the previous period, time series show a line or bars, breakdowns show bars, a donut or a table.</p>}
        </div>
      </div>
    </Modal>
  );
}
