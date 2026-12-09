import { fmtMoney, fmtNum } from "../services/api";
import { CalcPart, Metric, ReportData, WidgetData } from "../types";
import { CalcRows, Explain, Formula } from "./controls";

const d = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const dayBefore = (iso: string) => new Date(new Date(iso).getTime() - 1).toISOString();
const BUCKET = { day: "one day", week: "one week (Mon–Sun)", month: "one calendar month" } as const;

export function fmtBy(format?: string) {
  if (format === "money") return (v: number) => fmtMoney(v);
  if (format === "percent") return (v: number) => `${fmtNum(v, 1)}%`;
  return (v: number) => fmtNum(v, 2);
}

/** A worked example with the real numbers, for KPIs whose value is a calculation of other numbers. */
function worked(metric: string, v: number, c: CalcPart[]): string | null {
  const f = (p: CalcPart) => fmtBy(p.format)(p.value);
  const [a, b] = c;
  if (!a) return null;
  switch (metric) {
    case "margin_pct": return b && b.value ? `${f(a)} ÷ ${f(b)} × 100 = ${fmtNum(v, 1)}%` : null;
    case "avg_sale_value": return b && b.value ? `${f(a)} ÷ ${f(b)} = ${fmtMoney(v)}` : null;
    case "confirm_rate": return b && a.value + b.value ? `${f(a)} ÷ (${f(a)} + ${f(b)}) × 100 = ${fmtNum(v, 1)}%` : null;
    case "avg_objects": return b && b.value ? `${f(a)} ÷ ${f(b)} = ${fmtNum(v, 2)}` : null;
    case "net_change": return b ? `${f(a)} − ${f(b)} = ${fmtNum(v)}` : null;
    case "potential_profit": case "gross_profit": return b ? `${f(a)} − ${f(b)} = ${fmtMoney(v)}` : null;
    case "revenue": return b ? `${f(a)} units in ${f(b)} sales → ${fmtMoney(v)}` : null;
    default: return null;
  }
}

/** The "i" explanation of one report widget: what it means, how it is calculated, with this period's numbers. */
export default function WidgetExplain({ title, metric, data, period, filterText }: {
  title: string; metric?: Metric; data?: WidgetData; period?: ReportData["period"]; filterText: string;
}) {
  if (!metric) return null;
  const fmt = fmtBy(metric.format);
  const cur = period && `${d(period.start)} – ${d(dayBefore(period.end))}`;
  const prev = period && `${d(period.previous_start)} – ${d(dayBefore(period.start))}`;
  const isStock = ["Inventory", "Low stock"].includes(metric.group) && metric.kind !== "series";

  let body: JSX.Element | null = null;
  if (data && "hidden" in data) body = <p className="rounded-xl bg-amber-50 px-3 py-2 text-amber-900">{data.hidden}. Ask an administrator for the "Prices & stock value" permission.</p>;
  else if (data && "value" in data) {
    const v = data.value ?? 0, p = data.previous;
    const rows: [string, string, boolean?][] = (data.calc ?? []).map((c) => [c.label, fmtBy(c.format)(c.value)]);
    rows.push([isStock ? "Now" : `This period`, fmt(v), true]);
    if (p != null) rows.push(["Previous period", fmt(p)]);
    const w = worked(metric.key, v, data.calc ?? []);
    const change = p != null && p !== 0 ? (v - p) / Math.abs(p) * 100 : null;
    body = <>
      <CalcRows rows={rows} />
      {w && <div><div className="mb-1 font-medium text-slate-700">With your numbers</div><Formula>{w}</Formula></div>}
      {p != null && (
        <div><div className="mb-1 font-medium text-slate-700">Change against the previous period</div>
          <Formula>{change !== null
            ? <>({fmt(v)} − {fmt(p)}) ÷ {fmt(Math.abs(p))} × 100 = <b>{change > 0 ? "+" : ""}{fmtNum(change, 1)}%</b></>
            : v > 0 ? <>Previous period was 0 → shown as “new”</> : <>Both periods are 0</>}</Formula>
          {prev && <p className="mt-1 text-[11px] text-slate-400">Previous period: {prev} (same length, directly before).</p>}
        </div>
      )}
      {isStock && <p className="text-[11px] text-slate-400">Stock figures are a snapshot of right now; the date range does not change them.</p>}
    </>;
  } else if (data && "points" in data) {
    const total = data.points.reduce((a, x) => a + x.value, 0);
    const peak = data.points.reduce((m, x) => (x.value > m.value ? x : m), data.points[0] ?? { label: "—", value: 0 });
    body = <CalcRows rows={[
      ["Each point / bar", period ? BUCKET[period.bucket] : "—"],
      ["Points shown", String(data.points.length)],
      ["Highest", `${peak.label}: ${fmt(peak.value)}`],
      [metric.key.includes("net") ? "Sum of all points" : "Total in the period", fmt(total), true],
    ]} />;
  } else if (data && "rows" in data && !("columns" in data)) {
    const total = data.rows.reduce((a, r) => a + r.value, 0);
    const top = data.rows[0];
    body = <CalcRows rows={[
      ["Groups", String(data.rows.length)],
      ...(top ? [[`Largest: ${top.name}`, `${fmt(top.value)} (${total ? fmtNum((top.value / total) * 100, 1) : 0}% of total)`] as [string, string]] : []),
      ["Total", fmt(total), true],
    ]} />;
  } else if (data && "columns" in data) {
    body = <CalcRows rows={[["Rows", String(data.rows.length)], ["Columns", data.columns.join(", ")]]} />;
  }

  return (
    <Explain title={title}>
      <p>{metric.description}</p>
      <div><div className="mb-1 font-medium text-slate-700">How it is calculated</div><Formula>{metric.formula}</Formula></div>
      {body}
      <p className="border-t border-slate-100 pt-2 text-[11px] text-slate-400">
        {cur && !isStock ? `Period: ${cur}. ` : ""}{filterText}
      </p>
    </Explain>
  );
}
