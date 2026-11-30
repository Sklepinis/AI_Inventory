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

/** Area chart with a hover crosshair and tooltip (one series - one colour). */
export function AreaChart({ data, unit = "pcs", title }: { data: Point[]; unit?: string; title: string }) {
  const id = useId().replace(/:/g, "");
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  if (data.length < 2) return null;

  const vals = data.map((d) => d.value);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (lo === hi) { lo = Math.max(0, lo - 1); hi = hi + 1; }
  const span = hi - lo;
  lo = Math.max(0, Math.floor(lo - span * 0.15)); hi = Math.ceil(hi + span * 0.15);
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
            <stop offset="0%" stopColor="#4f7df5" stopOpacity=".28" /><stop offset="100%" stopColor="#4f7df5" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="rgb(var(--s200))" strokeDasharray="3 4" />
            <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="rgb(var(--s400))">{Math.round(t)}</text>
          </g>
        ))}
        {xl.map((i) => (
          <text key={i} x={x(i)} y={H - 6} fontSize="11" fill="rgb(var(--s400))"
                textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"}>{data[i].label}</text>
        ))}
        <path d={area} fill={`url(#g${id})`} />
        <path d={line} fill="none" stroke="#4f7df5" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        {hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} stroke="rgb(var(--s300))" />
            <circle cx={x(hover)} cy={y(data[hover].value)} r="6" fill="#4f7df5" stroke="rgb(var(--surface))" strokeWidth="2.5" />
          </g>
        )}
      </svg>
      {h && hover != null && (
        <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs shadow-pop"
             style={{ left: `${(x(hover) / W) * 100}%`, top: `${(y(h.value) / H) * 100 - 3}%` }}>
          <div className="text-slate-500">{h.label}</div>
          <div className="text-sm font-semibold text-slate-900">{h.value} {unit}</div>
        </div>
      )}
      <table className="sr-only"><caption>{title}</caption><tbody>
        {data.map((d) => <tr key={d.label}><th>{d.label}</th><td>{d.value}</td></tr>)}
      </tbody></table>
    </div>
  );
}

/** Horizontal bars: thin mark, rounded end, value alongside. */
export function BarList({ rows, unit = "pcs" }: { rows: { name: string; value: number }[]; unit?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="py-8 text-center text-sm text-slate-500">No data yet.</p>;
  return (
    <ul className="space-y-3.5">
      {rows.map((r) => (
        <li key={r.name} className="group" title={`${r.name}: ${r.value} ${unit}`}>
          <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate text-slate-600">{r.name}</span>
            <span className="font-semibold tabular-nums text-slate-900">{r.value}</span>
          </div>
          <div className="h-2 rounded-full bg-slate-100">
            <div className="h-2 rounded-full bg-brand-500 transition-all group-hover:bg-brand-600"
                 style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} />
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
