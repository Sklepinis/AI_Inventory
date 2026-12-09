import { AlertTriangle, ArrowDown, ArrowUp, Building2, ChevronRight, Coins, Plus, ScanSearch, Warehouse } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AreaChart, ColumnChart } from "../components/charts";
import { CountUp } from "../components/controls";
import { ago, Delta, idleDays, KpiExplain, Panel, PeriodPicker, Tile } from "../components/platform";
import { ErrorBanner, PageHeader, Spinner } from "../components/ui";
import { errMsg, fmtMoney, fmtNum, http } from "../services/api";
import { OrgSummary, PlatformOverview } from "../types";

type SortKey = "name" | "users" | "items" | "stock" | "revenue" | "changes" | "recognitions" | "low" | "activity";

const val = (o: OrgSummary, k: SortKey): number | string => ({
  name: o.name.toLowerCase(), users: o.users, items: o.kpis.items_count.value ?? 0,
  stock: o.kpis.stock_value_cost.value ?? 0, revenue: o.kpis.revenue.value ?? 0,
  changes: o.kpis.movements_count.value ?? 0, recognitions: o.kpis.recognitions_count.value ?? 0,
  low: o.kpis.low_stock_count.value ?? 0, activity: o.last_activity ? new Date(o.last_activity).getTime() : 0,
}[k]);

/** Things the platform owner should look at, per organization. */
function attention(o: OrgSummary): string[] {
  const out: string[] = [];
  if (!o.is_active) out.push("Disabled");
  if (!o.admins.length) out.push("No administrator");
  if (o.is_active && idleDays(o.last_activity) > 14) out.push(o.last_activity ? "No activity for 14+ days" : "Never used");
  if ((o.kpis.low_stock_count.value ?? 0) > 0) out.push(`${o.kpis.low_stock_count.value} items low on stock`);
  if ((o.kpis.failed_count.value ?? 0) > 0) out.push(`${o.kpis.failed_count.value} failed recognitions`);
  return out;
}

export default function PlatformOverviewPage() {
  const [days, setDays] = useState(30);
  const [d, setD] = useState<PlatformOverview | null>(null);
  const [error, setError] = useState("");
  const [sort, setSort] = useState<[SortKey, "asc" | "desc"]>(["revenue", "desc"]);
  const [activity, setActivity] = useState<"movements" | "recognitions">("movements");
  const nav = useNavigate();
  useEffect(() => { http.get("/api/platform/overview", { params: { days } }).then((r) => { setD(r.data); setError(""); }).catch((e) => setError(errMsg(e))); }, [days]);

  const rows = useMemo(() => {
    if (!d) return [];
    const [k, dir] = sort;
    return [...d.organizations].sort((a, b) => {
      const x = val(a, k), y = val(b, k);
      return (x < y ? -1 : x > y ? 1 : 0) * (dir === "asc" ? 1 : -1);
    });
  }, [d, sort]);

  if (!d) return <><PageHeader title="Platform overview" /><ErrorBanner message={error} />{!error && <Spinner label="Loading…" />}</>;
  const t = d.totals;
  const flagged = d.organizations.map((o) => ({ o, issues: attention(o) })).filter((x) => x.issues.length);
  const th = (k: SortKey, label: string, right = true) => (
    <th className={`th ${right ? "text-right" : ""}`}>
      <button className="inline-flex items-center gap-1 uppercase" onClick={() => setSort([k, sort[0] === k && sort[1] === "desc" ? "asc" : "desc"])}>
        {label}{sort[0] === k && (sort[1] === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
      </button>
    </th>
  );

  return (
    <>
      <PageHeader title="Platform overview" subtitle="Every organization at a glance - numbers are compared with the previous period of the same length"
        actions={<><PeriodPicker days={days} onChange={setDays} />
          <Link to="/organizations?new=1" className="btn btn-primary"><Plus className="h-4 w-4" /> New organization</Link></>} />
      <ErrorBanner message={error} onClose={() => setError("")} />

      <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile icon={<Building2 className="h-5 w-5" />} label="Organizations" value={<><CountUp value={t.active_organizations} /> / {t.organizations}</>}
              caption={`${t.organizations - t.active_organizations} disabled · ${t.users} users in total`}
              explain={<KpiExplain title="Organizations" what="Active organizations out of all organizations. Users of a disabled organization cannot sign in; its data is kept."
                                   formula="Active = organizations not disabled" />} />
        <Tile icon={<Warehouse className="h-5 w-5" />} label="Stock value (cost), all organizations" value={<CountUp value={t.stock_value} format={fmtMoney} />}
              caption={`${fmtNum(t.items)} items · ${fmtNum(t.units)} units · ${fmtNum(t.low_stock)} low on stock`}
              explain={<KpiExplain title="Stock value (cost)" snapshot what="What all stock on hand cost, across every organization."
                                   formula="Σ organizations Σ items (quantity × cost price)" kpi={{ value: t.stock_value, previous: null }} fmt={fmtMoney}
                                   parts={d.organizations.map((o) => [o.name, fmtMoney(o.kpis.stock_value_cost.value)] as [string, string])} />} />
        <Tile hero icon={<Coins className="h-5 w-5" />} label="Revenue" value={<CountUp value={t.revenue.value ?? 0} format={fmtMoney} />} delta={<Delta kpi={t.revenue} />}
              caption={`Gross profit ${fmtMoney(t.gross_profit.value)}`}
              explain={<KpiExplain title="Revenue" what="Money from stock that went out in every organization. Each stock decrease counts as a sale, valued at the sale price recorded at that moment."
                                   formula="Σ organizations Σ (units removed × sale price)" kpi={t.revenue} fmt={fmtMoney}
                                   parts={d.organizations.filter((o) => o.kpis.revenue.value).map((o) => [o.name, fmtMoney(o.kpis.revenue.value)] as [string, string])} />} />
        <Tile icon={<ScanSearch className="h-5 w-5" />} label="AI recognitions" value={<CountUp value={t.recognitions.value ?? 0} />} delta={<Delta kpi={t.recognitions} />}
              caption={`${fmtNum(t.movements.value)} stock changes`}
              explain={<KpiExplain title="AI recognitions" what="Photos sent to the AI for counting, in every organization."
                                   formula="Count of recognition operations in the period" kpi={t.recognitions} fmt={(v) => fmtNum(v)}
                                   parts={d.organizations.filter((o) => o.kpis.recognitions_count.value).map((o) => [o.name, fmtNum(o.kpis.recognitions_count.value)] as [string, string])} />} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Panel title="Revenue across all organizations" className="xl:col-span-2">
          {d.series.revenue.some((p) => p.value) ? <AreaChart data={d.series.revenue} title="Revenue across all organizations" fmt={fmtMoney} />
            : <p className="py-10 text-center text-sm text-slate-500">No sales in this period.</p>}
        </Panel>
        <Panel title="Activity" action={
          <div className="inline-flex rounded-full bg-slate-100 p-1 text-xs" role="group" aria-label="Activity">
            {([["movements", "Stock changes"], ["recognitions", "Recognitions"]] as const).map(([k, l]) => (
              <button key={k} aria-pressed={activity === k} onClick={() => setActivity(k)}
                      className={`rounded-full px-2.5 py-1 font-medium ${activity === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>{l}</button>
            ))}
          </div>}>
          {d.series[activity].some((p) => p.value) ? <ColumnChart data={d.series[activity]} title={activity} fmt={(v) => fmtNum(v)} />
            : <p className="py-10 text-center text-sm text-slate-500">No activity in this period.</p>}
        </Panel>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <section className="card overflow-hidden xl:col-span-2">
          <div className="flex items-center justify-between p-5 pb-3"><h2>Organizations <span className="ml-1 text-xs font-normal text-slate-400">click a row to open it</span></h2><Link to="/organizations" className="text-sm font-medium text-brand-600 hover:underline">Manage →</Link></div>
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="table-head"><tr>
                {th("name", "Organization", false)}{th("users", "Users")}{th("items", "Items")}{th("stock", "Stock value")}
                {th("revenue", "Revenue")}{th("changes", "Changes")}{th("recognitions", "Recognitions")}{th("low", "Low stock")}{th("activity", "Last active")}<th className="th" />
              </tr></thead>
              <tbody className="divide-y divide-slate-100/80">
                {rows.map((o) => (
                  <tr key={o.id} className={`cursor-pointer transition hover:bg-slate-50/70 ${o.is_active ? "" : "opacity-60"}`} onClick={() => nav(`/organizations/${o.id}`)}>
                    <td className="td"><div className="font-medium text-slate-900">{o.name}</div>
                      <div className="text-xs text-slate-400">{o.is_active ? (o.admins[0] ?? "no administrator") : "Disabled"}</div></td>
                    <td className="td text-right tabular-nums">{o.users}</td>
                    <td className="td text-right tabular-nums">{fmtNum(o.kpis.items_count.value)}</td>
                    <td className="td whitespace-nowrap text-right tabular-nums">{fmtMoney(o.kpis.stock_value_cost.value)}</td>
                    <td className="td whitespace-nowrap text-right tabular-nums">{fmtMoney(o.kpis.revenue.value)} <Delta kpi={o.kpis.revenue} /></td>
                    <td className="td text-right tabular-nums">{fmtNum(o.kpis.movements_count.value)}</td>
                    <td className="td whitespace-nowrap text-right tabular-nums">{fmtNum(o.kpis.recognitions_count.value)}
                      {(o.kpis.recognitions_count.value ?? 0) > 0 && <span className="ml-1 text-xs text-slate-400">{fmtNum(o.kpis.confirm_rate.value)}% ok</span>}</td>
                    <td className={`td text-right tabular-nums ${(o.kpis.low_stock_count.value ?? 0) > 0 ? "font-semibold text-red-600" : ""}`}>{fmtNum(o.kpis.low_stock_count.value)}</td>
                    <td className={`td whitespace-nowrap text-right ${idleDays(o.last_activity) > 14 ? "text-amber-700" : "text-slate-500"}`}>{ago(o.last_activity)}</td>
                    <td className="td"><ChevronRight className="h-4 w-4 text-slate-300" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <Panel title="Needs attention">
          {flagged.length ? (
            <ul className="space-y-3">
              {flagged.map(({ o, issues }) => (
                <li key={o.id}>
                  <Link to={`/organizations/${o.id}`} className="block rounded-xl border border-slate-200 p-3 transition hover:bg-slate-50">
                    <div className="flex items-center justify-between gap-2 text-sm font-medium text-slate-900">{o.name}<ChevronRight className="h-4 w-4 text-slate-300" /></div>
                    <ul className="mt-1.5 space-y-1">
                      {issues.map((i) => <li key={i} className="flex items-center gap-1.5 text-xs text-amber-800"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />{i}</li>)}
                    </ul>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="py-6 text-center text-sm text-slate-500">Every organization looks healthy.</p>}
        </Panel>
      </div>
    </>
  );
}
