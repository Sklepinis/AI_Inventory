import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { ReactNode } from "react";
import { fmtMoney, fmtNum } from "../services/api";
import { CalcRows, Explain, Formula } from "./controls";
import { Kpi } from "../types";

export const PERIODS: [number, string][] = [[7, "7 d"], [30, "30 d"], [90, "90 d"], [365, "1 year"]];
const MONEY_COLUMNS = new Set(["Cost price", "Sale price", "Unit price", "Revenue", "Profit", "Stock value", "Reorder cost"]);

export function PeriodPicker({ days, onChange }: { days: number; onChange: (d: number) => void }) {
  return (
    <div className="inline-flex rounded-full bg-slate-100 p-1 text-xs" role="group" aria-label="Period">
      {PERIODS.map(([d, label]) => (
        <button key={d} aria-pressed={days === d} onClick={() => onChange(d)}
                className={`rounded-full px-2.5 py-1.5 font-medium transition ${days === d ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>{label}</button>
      ))}
    </div>
  );
}

/** Change against the previous period of the same length. */
export function Delta({ kpi, lowerIsBetter = false }: { kpi?: Kpi; lowerIsBetter?: boolean }) {
  if (!kpi || kpi.previous == null) return null;
  const v = kpi.value ?? 0, p = kpi.previous, diff = v - p;
  const good = diff === 0 ? null : (diff > 0) !== lowerIsBetter;
  const text = p !== 0 ? `${diff > 0 ? "+" : ""}${fmtNum((diff / Math.abs(p)) * 100, 0)}%` : diff > 0 ? "new" : "0%";
  return (
    <span className={`pill ${good === null ? "bg-slate-100 text-slate-600" : good ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}
          title={`Previous period: ${fmtNum(p, 2)}`}>
      {diff > 0 && <ArrowUpRight className="h-3.5 w-3.5" />}{diff < 0 && <ArrowDownRight className="h-3.5 w-3.5" />}{text}
    </span>
  );
}

export function Tile({ icon, label, value, caption, delta, explain, hero }: {
  icon: ReactNode; label: string; value: ReactNode; caption?: ReactNode; delta?: ReactNode; explain?: ReactNode;
  hero?: boolean; // the page's headline figure: gradient card
}) {
  return (
    <div className={`h-full p-5 ${hero ? "card-hero" : "card hover:shadow-pop"}`}>
      <div className="flex items-start justify-between gap-2">
        <span className="icon-tile grid h-10 w-10 place-items-center rounded-2xl bg-brand-50 text-brand-600">{icon}</span>
        <span className="flex items-center gap-1">{delta}{explain}</span>
      </div>
      <div className={`mt-4 font-extrabold tabular-nums tracking-tight text-slate-900 ${hero ? "text-3xl" : "text-2xl"}`}>{value}</div>
      <div className="mt-1 text-sm text-slate-500">{label}</div>
      {caption && <div className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-400">{caption}</div>}
    </div>
  );
}

export function Panel({ title, action, children, className = "" }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card min-w-0 p-5 ${className}`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2>{title}</h2>{action}</div>
      {children}
    </section>
  );
}

export function DataTable({ columns, rows, empty = "Nothing to show." }: { columns: string[]; rows: (string | number)[][]; empty?: string }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-slate-500">{empty}</p>;
  return (
    <div className="scroll-thin -mx-5 max-h-96 overflow-auto">
      <table className="w-full text-sm">
        <thead className="table-head sticky top-0"><tr>{columns.map((c, j) => <th key={c} className={`th ${typeof rows[0]?.[j] === "number" ? "text-right" : ""}`}>{c}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100/80">
          {rows.map((r, i) => (
            <tr key={i}>{r.map((cell, j) => (
              <td key={j} className={`td ${typeof cell === "number" ? "whitespace-nowrap text-right tabular-nums" : "max-w-[240px] truncate"}`}>
                {typeof cell === "number" ? (MONEY_COLUMNS.has(columns[j]) ? fmtMoney(cell) : fmtNum(cell, 2)) : cell}
              </td>))}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "3 days ago" style; null = never. */
export function ago(iso: string | null): string {
  if (!iso) return "never";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}
export const idleDays = (iso: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 86400000 : Infinity);

/** Explanation of a platform figure: what it is, the formula, this and the previous period, the change. */
export function KpiExplain({ title, what, formula, kpi, fmt = (v: number) => fmtNum(v, 2), parts = [], snapshot }: {
  title: string; what: string; formula: string; kpi?: Kpi; fmt?: (v: number) => string;
  parts?: [string, string][]; snapshot?: boolean;
}) {
  const v = kpi?.value ?? 0, p = kpi?.previous;
  const change = p != null && p !== 0 ? ((v - p) / Math.abs(p)) * 100 : null;
  return (
    <Explain title={title}>
      <p>{what}</p>
      <div><div className="mb-1 font-medium text-slate-700">How it is calculated</div><Formula>{formula}</Formula></div>
      {kpi && <CalcRows rows={[...parts.map(([a, b]) => [a, b] as [string, string]), [snapshot ? "Now" : "This period", fmt(v), true],
        ...(p != null ? [["Previous period", fmt(p)] as [string, string]] : [])]} />}
      {p != null && <div><div className="mb-1 font-medium text-slate-700">Change</div>
        <Formula>{change !== null ? <>({fmt(v)} − {fmt(p)}) ÷ {fmt(Math.abs(p))} × 100 = <b>{change > 0 ? "+" : ""}{fmtNum(change, 1)}%</b></> : v > 0 ? "Previous period was 0 → “new”" : "Both periods are 0"}</Formula></div>}
      {snapshot && <p className="text-[11px] text-slate-400">A snapshot of right now - the period does not change it.</p>}
    </Explain>
  );
}
