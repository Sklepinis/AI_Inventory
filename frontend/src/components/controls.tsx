import { Info, X } from "lucide-react";
import { ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

/** Range slider with a filled track and a value bubble that follows the thumb. */
export function Slider({ value, min, max, step = 1, onChange, format = String, label, hint, disabled, marks }: {
  value: number; min: number; max: number; step?: number; onChange: (v: number) => void;
  format?: (v: number) => string; label: string; hint?: ReactNode; disabled?: boolean; marks?: [number, string][];
}) {
  const id = useId();
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium text-slate-700">{label}</label>
        <span className="rounded-lg bg-brand-50 px-2 py-0.5 text-sm font-semibold tabular-nums text-brand-700 transition-all">{format(value)}</span>
      </div>
      <div className="relative">
        <input id={id} type="range" className="slider" min={min} max={max} step={step} value={value} disabled={disabled}
               style={{ ["--fill" as string]: `${pct}%` }} onChange={(e) => onChange(Number(e.target.value))} />
        {marks && (
          <div className="relative mt-0.5 h-4 text-[11px] text-slate-400">
            {marks.map(([v, text]) => (
              <span key={v} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `calc(${((v - min) / (max - min)) * 100}% + ${10 - ((v - min) / (max - min)) * 20}px)` }}>{text}</span>
            ))}
          </div>
        )}
      </div>
      {hint && <p className="mt-1.5 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

/** On/off switch with a label and optional description. */
export function Switch({ checked, onChange, label, hint, disabled }: {
  checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode; disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <label htmlFor={id} className="cursor-pointer text-sm"><span className="font-medium text-slate-700">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-slate-500">{hint}</span>}</label>
      <button id={id} type="button" role="switch" aria-checked={checked} disabled={disabled} className="switch mt-0.5" onClick={() => onChange(!checked)} />
    </div>
  );
}

/** A number that counts up to its value (eases out; respects reduced motion). */
export function CountUp({ value, format = (v: number) => String(Math.round(v)), duration = 700 }: {
  value: number; format?: (v: number) => string; duration?: number;
}) {
  const [shown, setShown] = useState(value);
  const from = useRef(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setShown(value); return; }
    const start = performance.now(), a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / duration), e = 1 - Math.pow(1 - k, 3);
      setShown(a + (value - a) * e);
      if (k < 1) raf = requestAnimationFrame(tick); else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); from.current = value; };
  }, [value, duration]);
  return <span className="tabular-nums">{format(shown)}</span>;
}

/** Small "i" button that opens an explanation card next to it (click, Esc or click outside closes it). */
export function Explain({ title, children, align = "auto" }: { title: string; children: ReactNode; align?: "left" | "right" | "auto" }) {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<"left" | "right">("left");
  const box = useRef<HTMLSpanElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    if (!open || align !== "auto" || !box.current) return;
    const r = box.current.getBoundingClientRect();
    setSide(r.left + 340 > window.innerWidth ? "right" : "left");
  }, [open, align]);
  useEffect(() => {
    if (!open) return;
    const click = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", click); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", click); document.removeEventListener("keydown", key); };
  }, [open]);
  const s = align === "auto" ? side : align;
  return (
    <span ref={box} className="no-print relative inline-flex">
      <button type="button" aria-label={`How is "${title}" calculated?`} aria-expanded={open} aria-controls={id}
              onClick={(e) => { e.stopPropagation(); e.preventDefault(); setOpen(!open); }}
              className={`grid h-6 w-6 place-items-center rounded-full transition ${open ? "bg-brand-600 text-white" : "text-slate-400 hover:bg-slate-100 hover:text-brand-600"}`}>
        <Info className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div id={id} role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}
             className={`anim-pop absolute top-8 z-40 w-[min(330px,calc(100vw-2rem))] rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-pop ${s === "right" ? "right-0" : "left-0"}`}
             style={{ transformOrigin: s === "right" ? "top right" : "top left" }}>
          <div className="mb-2 flex items-start justify-between gap-3">
            <span className="text-sm font-semibold text-slate-900">{title}</span>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="text-slate-400 hover:text-slate-700"><X className="h-4 w-4" /></button>
          </div>
          <div className="space-y-2.5 text-xs leading-relaxed text-slate-600">{children}</div>
        </div>
      )}
    </span>
  );
}

/** Formula box used inside explanations. */
export function Formula({ children }: { children: ReactNode }) {
  return <div className="rounded-xl bg-slate-50 px-3 py-2 font-mono text-[11.5px] text-slate-700">{children}</div>;
}

/** Label/value lines inside explanations. */
export function CalcRows({ rows }: { rows: [ReactNode, ReactNode, boolean?][] }) {
  return (
    <dl className="divide-y divide-slate-100 rounded-xl border border-slate-100">
      {rows.map(([k, v, strong], i) => (
        <div key={i} className={`flex items-baseline justify-between gap-3 px-3 py-1.5 ${strong ? "bg-brand-50/60" : ""}`}>
          <dt className="text-slate-500">{k}</dt><dd className={`tabular-nums ${strong ? "font-semibold text-slate-900" : "text-slate-700"}`}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden />;
}
