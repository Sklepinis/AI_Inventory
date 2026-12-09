import { ChevronRight, CornerDownRight } from "lucide-react";
import { useState } from "react";
import { Level, PermissionTab } from "../types";

export const LEVEL_LABEL: Record<Level, string> = { 0: "Hidden", 1: "View", 2: "Edit" };
const TONE: Record<Level, string> = {
  0: "bg-slate-200 text-slate-700",
  1: "bg-sky-100 text-sky-800",
  2: "bg-emerald-100 text-emerald-800",
};

/** Same rules as the server: a view not set follows its tab, and never exceeds it. */
export function resolvePerms(catalog: PermissionTab[], role: Record<string, Level>, overrides: Record<string, Level> = {}) {
  const explicit = { ...role, ...overrides };
  const out: Record<string, Level> = {};
  for (const t of catalog) {
    const tab = Math.min(explicit[t.key] ?? 0, t.max) as Level;
    out[t.key] = tab;
    for (const v of t.views) out[v.key] = Math.min(explicit[v.key] ?? tab, tab, v.max) as Level;
  }
  return out;
}

function Levels({ value, max, onChange, inherit, label }: {
  value: Level | undefined; max: Level; onChange: (v: Level | undefined) => void;
  inherit?: string; label: string;
}) {
  const opts: (Level | undefined)[] = [...(inherit ? [undefined] : []), ...([0, 1, 2] as Level[]).filter((l) => l <= max)];
  return (
    <div className="inline-flex flex-wrap rounded-full bg-slate-100 p-1 text-xs" role="radiogroup" aria-label={label}>
      {opts.map((o) => {
        const on = value === o;
        return (
          <button type="button" key={String(o)} role="radio" aria-checked={on} onClick={() => onChange(o)}
                  className={`rounded-full px-2.5 py-1 font-medium transition ${on ? (o === undefined ? "bg-white text-slate-900 shadow-sm" : `${TONE[o]} shadow-sm`) : "text-slate-500 hover:text-slate-800"}`}>
            {o === undefined ? inherit : LEVEL_LABEL[o]}
          </button>
        );
      })}
    </div>
  );
}

export function LevelPill({ level }: { level: Level }) {
  return <span className={`pill ${TONE[level]}`}>{LEVEL_LABEL[level]}</span>;
}

/**
 * mode "role": edits a role's levels (views can follow their tab).
 * mode "override": edits one user's exceptions on top of `base` (their role's levels).
 */
export default function PermissionEditor({ catalog, value, onChange, mode, base }: {
  catalog: PermissionTab[]; value: Record<string, Level>; onChange: (v: Record<string, Level>) => void;
  mode: "role" | "override"; base?: Record<string, Level>;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const effective = mode === "role" ? resolvePerms(catalog, value) : resolvePerms(catalog, base ?? {}, value);
  const roleEff = resolvePerms(catalog, base ?? {});
  const set = (key: string, v: Level | undefined) => {
    const next = { ...value };
    if (v === undefined) delete next[key]; else next[key] = v;
    onChange(next);
  };
  const inheritLabel = (key: string, isView: boolean) =>
    mode === "override" ? `Role: ${LEVEL_LABEL[roleEff[key]]}` : isView ? "Same as tab" : undefined;

  return (
    <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200">
      {catalog.map((t) => {
        const expanded = open[t.key] ?? false;
        const custom = t.views.filter((v) => v.key in value).length;
        return (
          <div key={t.key} className="px-3 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" className="flex min-w-0 items-center gap-1.5 text-left text-sm font-semibold text-slate-800"
                      onClick={() => setOpen({ ...open, [t.key]: !expanded })} aria-expanded={expanded} disabled={!t.views.length}>
                <ChevronRight className={`h-4 w-4 shrink-0 text-slate-400 transition ${expanded ? "rotate-90" : ""} ${t.views.length ? "" : "invisible"}`} />
                {t.label}
                {t.views.length > 0 && <span className="text-xs font-normal text-slate-400">{t.views.length} view{t.views.length > 1 ? "s" : ""}{custom ? ` · ${custom} customised` : ""}</span>}
              </button>
              <Levels label={t.label} value={value[t.key] ?? (mode === "role" ? 0 : undefined)} max={t.max}
                      inherit={inheritLabel(t.key, false)} onChange={(v) => set(t.key, v)} />
            </div>
            {expanded && (
              <ul className="mt-2 space-y-2 pl-6">
                {t.views.map((v) => (
                  <li key={v.key} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 text-sm text-slate-600">
                      <CornerDownRight className="mr-1 inline h-3.5 w-3.5 text-slate-300" />{v.label}
                      <span className="block pl-5 text-xs text-slate-400">{v.description}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      {effective[v.key] !== (value[v.key] ?? -1) && <span className="text-[11px] text-slate-400">→ {LEVEL_LABEL[effective[v.key]]}</span>}
                      <Levels label={v.label} value={value[v.key]} max={v.max} inherit={inheritLabel(v.key, true)} onChange={(x) => set(v.key, x)} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}
