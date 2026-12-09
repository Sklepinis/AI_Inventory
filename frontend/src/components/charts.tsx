import { useId, useRef, useState } from "react";

const W = 640, H = 240, PAD = { l: 44, r: 12, t: 12, b: 26 };

/** Monotone cubic interpolation - a smooth line without overshoot. */
function smooth(pts: [number, number][]): string {
  if (pts.length < 2) return "";
  const n = pts.length;
  const dx: number[] = [], m: number[] = [], t: number[] = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; m[i] = (pts[i + 1][1] - pts[i][1]) / dx[i]; }
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C${pts[i][0] + h},${pts[i][1] + t[i] * h} ${pts[i + 1][0] - h},${pts[i + 1][1] - t[i + 1] * h} ${pts[i + 1][0]},${pts[i + 1][1]}`;
  }
  return d;
}

export interface Point { label: string; value: number }

/** Short axis numbers: 1200 -> 1.2k */
export const compact = (v: number) =>
  Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1)}k` : String(Math.round(v * 100) / 100);

export const CAT = (i: number) => `var(--cat-${i + 1})`;

/** Area chart with a hover crosshair and tooltip (one series - one colour). */
export function AreaChart({ data, unit = "pcs", title, fmt }: { data: Point[]; unit?: string; title: string; fmt?: (v: number) => string }) {
  const show = fmt ?? ((v: number) => `${v} ${unit}`);
  const id = useId().replace(/:/g, "");
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  if (data.length < 2) return null;

  const vals = data.map((d) => d.value);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (lo === hi) { lo = lo - 1; hi = hi + 1; }
  const span = hi - lo;
  lo = Math.floor(lo - span * 0.15);
  if (Math.min(...vals) >= 0) lo = Math.max(0, lo); // no negative axis for non-negative data
  hi = Math.ceil(hi + span * 0.15);
  const x = (i: number) => PAD.l + (i / (data.length - 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const pts = data.map((d, i) => [x(i), y(d.value)] as [number, number]);
  const line = smooth(pts);
  const area = `${line} L${x(data.length - 1)},${H - PAD.b} L${x(0)},${H - PAD.b} Z`;
  const ticks = [0, 1, 2, 3].map((k) => lo + ((hi - lo) * k) / 3);
  const xl = [0, Math.floor((data.length - 1) / 2), data.length - 1];

  const move = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * W;
    const i = Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (data.length - 1));
    setHover(Math.min(data.length - 1, Math.max(0, i)));
  };
  const h = hover != null ? data[hover] : null;

  return (
    <div ref={box} className="relative select-none" onMouseMove={(e) => move(e.clientX)} onMouseLeave={() => setHover(null)}
         onTouchMove={(e) => move(e.touches[0].clientX)} onTouchEnd={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={title}>
        <defs>
          <linearGradient id={`g${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style={{ stopColor: "rgb(var(--accent))", stopOpacity: 0.3 }} /><stop offset="100%" style={{ stopColor: "rgb(var(--accent))", stopOpacity: 0 }} />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="rgb(var(--s200))" strokeDasharray="3 4" />
            <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="rgb(var(--s400))">{compact(t)}</text>
          </g>
        ))}
        {xl.map((i) => (
          <text key={i} x={x(i)} y={H - 6} fontSize="11" fill="rgb(var(--s400))"
                textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"}>{data[i].label}</text>
        ))}
        <path d={area} fill={`url(#g${id})`} className="area-fade" />
        <path key={line} d={line} pathLength={1} className="line-draw" fill="none" style={{ stroke: "rgb(var(--accent))" }} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        {hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} stroke="rgb(var(--s300))" />
            <circle cx={x(hover)} cy={y(data[hover].value)} r="6" style={{ fill: "rgb(var(--accent))", stroke: "rgb(var(--surface))", transition: "cx .12s var(--ease), cy .12s var(--ease)" }} strokeWidth="2.5" />
          </g>
        )}
      </svg>
      {h && hover != null && (
        <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs shadow-pop"
             style={{ left: `${(x(hover) / W) * 100}%`, top: `${(y(h.value) / H) * 100 - 3}%`, transition: "left .12s var(--ease), top .12s var(--ease)" }}>
          <div className="text-slate-500">{h.label}</div>
          <div className="text-sm font-semibold text-slate-900">{show(h.value)}</div>
        </div>
      )}
      <table className="sr-only"><caption>{title}</caption><tbody>
        {data.map((d) => <tr key={d.label}><th>{d.label}</th><td>{d.value}</td></tr>)}
      </tbody></table>
    </div>
  );
}

/** Horizontal bars: thin mark, rounded end, value alongside. */
export function BarList({ rows, unit = "pcs", fmt }: { rows: { name: string; value: number }[]; unit?: string; fmt?: (v: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="py-8 text-center text-sm text-slate-500">No data yet.</p>;
  return (
    <ul className="space-y-3.5">
      {rows.map((r, i) => (
        <li key={r.name} className="group" title={`${r.name}: ${fmt ? fmt(r.value) : `${r.value} ${unit}`}`}>
          <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate text-slate-600">{r.name}</span>
            <span className="font-semibold tabular-nums text-slate-900">{fmt ? fmt(r.value) : r.value}</span>
          </div>
          <div className="h-2 rounded-full bg-slate-100">
            <div className="bar-grow h-2 rounded-full transition-all duration-500 group-hover:brightness-110"
                 style={{ background: "linear-gradient(90deg, #f7914a, #ef5b78)", width: `${Math.max(2, (r.value / max) * 100)}%`, animationDelay: `${i * 60}ms` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Stacked bar with 2 px gaps and a legend (status colours are reserved, always with text). */
export function SegmentBar({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (!total) return <p className="py-6 text-center text-sm text-slate-500">No recognitions yet.</p>;
  return (
    <div>
      <div className="flex h-3 gap-[2px] overflow-hidden rounded-full" role="img"
           aria-label={parts.map((p) => `${p.label}: ${p.value}`).join(", ")}>
        {parts.filter((p) => p.value).map((p) => (
          <div key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} title={`${p.label}: ${p.value}`} />
        ))}
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-slate-600"><i className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} />{p.label}</span>
            <b className="tabular-nums text-slate-900">{p.value}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Vertical columns over time: thin bars, 4px rounded data end at the top, 2px gaps, hover tooltip.
 *  Negative values grow down from the zero line. */
export function ColumnChart({ data, title, fmt }: { data: Point[]; title: string; fmt: (v: number) => string }) {
  const uid = useId().replace(/:/g, "");
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  if (!data.length) return null;
  const vals = data.map((d) => d.value);
  let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  if (lo === hi) hi = 1;
  const pad = (hi - lo) * 0.1; hi += hi > 0 ? pad : 0; lo -= lo < 0 ? pad : 0;
  const plotW = W - PAD.l - PAD.r, step = plotW / data.length;
  const bw = Math.max(2, Math.min(28, step - 2));
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const ticks = [0, 1, 2, 3].map((k) => lo + ((hi - lo) * k) / 3);
  const every = Math.ceil(data.length / 6);
  const peak = data.reduce((m, d, i) => (d.value > data[m].value ? i : m), 0);
  const h = hover != null ? data[hover] : null;
  const bar = (i: number, v: number) => {
    const x = PAD.l + i * step + (step - bw) / 2, top = y(Math.max(v, 0)), bot = y(Math.min(v, 0));
    const hgt = Math.max(v === 0 ? 0 : 1, bot - top), r = Math.min(4, bw / 2, hgt);
    // rounded only at the data end (top for positive, bottom for negative)
    return v >= 0
      ? `M${x},${bot} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${bot} Z`
      : `M${x},${top} V${bot - r} Q${x},${bot} ${x + r},${bot} H${x + bw - r} Q${x + bw},${bot} ${x + bw},${bot - r} V${top} Z`;
  };
  return (
    <div ref={box} className="relative select-none" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={title}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="rgb(var(--s200))" strokeDasharray="3 4" />
            <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="rgb(var(--s400))">{compact(t)}</text>
          </g>
        ))}
        <defs><linearGradient id={`col${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: "#ef5b78" }} /><stop offset="100%" style={{ stopColor: "#f7914a" }} />
        </linearGradient></defs>
        <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} stroke="rgb(var(--s300))" />
        {data.map((d, i) => (
          <g key={i} onMouseEnter={() => setHover(i)} onTouchStart={() => setHover(i)}>
            <rect x={PAD.l + i * step} y={PAD.t} width={step} height={H - PAD.t - PAD.b} fill="transparent" />
            {/* grey bars; the hovered (or, at rest, the highest) bar is highlighted in the accent colour */}
            <path d={bar(i, d.value)} className="col-grow" style={{ animationDelay: `${Math.min(i * 18, 500)}ms`, transformOrigin: d.value < 0 ? "top" : "bottom",
                  transition: "fill .2s var(--ease)", fill: d.value < 0 ? "var(--cat-2)" : (hover ?? peak) === i ? `url(#col${uid})` : "rgb(var(--s300))" }} />
            {(hover ?? peak) === i && d.value > 0 && <circle cx={PAD.l + i * step + step / 2} cy={y(d.value) - 9} r="4" style={{ fill: "rgb(var(--accent))" }} className="anim-fade" />}
            {i % every === 0 && <text x={PAD.l + i * step + step / 2} y={H - 6} fontSize="11" textAnchor="middle" fill="rgb(var(--s400))">{d.label}</text>}
          </g>
        ))}
      </svg>
      {h && hover != null && (
        <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs shadow-pop"
             style={{ left: `${((PAD.l + hover * step + step / 2) / W) * 100}%`, top: `${(y(Math.max(h.value, 0)) / H) * 100 - 3}%` }}>
          <div className="text-slate-500">{h.label}</div>
          <div className="text-sm font-semibold text-slate-900">{fmt(h.value)}</div>
        </div>
      )}
      <table className="sr-only"><caption>{title}</caption><tbody>
        {data.map((d) => <tr key={d.label}><th>{d.label}</th><td>{fmt(d.value)}</td></tr>)}
      </tbody></table>
    </div>
  );
}

/** Share of a whole. At most 7 slices + "Other"; colours in fixed order; the legend always names
 *  every slice with its value and share (colour is never the only cue). */
export function DonutChart({ rows, fmt, title }: { rows: { name: string; value: number }[]; fmt: (v: number) => string; title: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const pos = rows.filter((r) => r.value > 0);
  if (!pos.length) return <p className="py-8 text-center text-sm text-slate-500">No data for this period.</p>;
  const top = pos.slice(0, 7);
  const rest = pos.slice(7).reduce((a, r) => a + r.value, 0);
  const slices = [...top.map((r, i) => ({ ...r, color: CAT(i) })), ...(rest > 0 ? [{ name: "Other", value: rest, color: "var(--cat-other)" }] : [])];
  const total = slices.reduce((a, r) => a + r.value, 0);
  const R = 80, r0 = 52, C = 100;
  let a0 = -Math.PI / 2;
  const gap = slices.length > 1 ? 0.012 : 0; // ~2px surface gap between segments
  const arcs = slices.map((s) => {
    const a = (s.value / total) * Math.PI * 2, from = a0 + gap, to = a0 + a - gap;
    a0 += a;
    const big = to - from > Math.PI ? 1 : 0;
    const p = (rad: number, ang: number) => `${C + rad * Math.cos(ang)},${C + rad * Math.sin(ang)}`;
    return slices.length === 1
      ? `M${C},${C - R} A${R},${R} 0 1 1 ${C - 0.01},${C - R} L${C - 0.01},${C - r0} A${r0},${r0} 0 1 0 ${C},${C - r0} Z`
      : `M${p(R, from)} A${R},${R} 0 ${big} 1 ${p(R, to)} L${p(r0, to)} A${r0},${r0} 0 ${big} 0 ${p(r0, from)} Z`;
  });
  const h = hover != null ? slices[hover] : null;
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <svg viewBox="0 0 200 200" className="h-40 w-40 shrink-0" role="img" aria-label={title}>
        {arcs.map((d, i) => (
          <path key={i} d={d} fill={slices[i].color} opacity={hover == null || hover === i ? 1 : 0.4}
                className="anim-fade" style={{ animationDelay: `${i * 70}ms`, transition: "opacity .18s, transform .2s var(--ease)", transformOrigin: "100px 100px", transform: hover === i ? "scale(1.04)" : "none" }}
                onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onTouchStart={() => setHover(i)}>
            <title>{`${slices[i].name}: ${fmt(slices[i].value)} (${Math.round((slices[i].value / total) * 100)}%)`}</title>
          </path>
        ))}
        <text x={C} y={C - 4} textAnchor="middle" fontSize="13" fontWeight="600" fill="rgb(var(--s900))">{fmt(h ? h.value : total)}</text>
        <text x={C} y={C + 14} textAnchor="middle" fontSize="10" fill="rgb(var(--s500))">{h ? `${Math.round((h.value / total) * 100)}%` : "total"}</text>
      </svg>
      <ul className="w-full min-w-0 space-y-1.5 text-sm">
        {slices.map((s, i) => (
          <li key={s.name} className={`flex items-center justify-between gap-3 rounded-lg px-1.5 py-0.5 ${hover === i ? "bg-slate-100" : ""}`}
              onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <span className="flex min-w-0 items-center gap-2 text-slate-600"><i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} /><span className="truncate">{s.name}</span></span>
            <span className="whitespace-nowrap tabular-nums"><b className="text-slate-900">{fmt(s.value)}</b> <span className="text-xs text-slate-400">{Math.round((s.value / total) * 100)}%</span></span>
          </li>
        ))}
      </ul>
    </div>
  );
}
