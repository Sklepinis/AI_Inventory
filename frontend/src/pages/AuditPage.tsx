import { ChevronDown, Download, Search } from "lucide-react";
import { Fragment, useCallback, useEffect, useState } from "react";
import { Empty, ErrorBanner, PageHeader, Pager } from "../components/ui";
import { downloadFile, errMsg, http } from "../services/api";
import { AuditEntry, AuditPageData, Organization } from "../types";

const GROUPS: [string, string][] = [
  ["", "All actions"], ["item", "Inventory items"], ["recognition", "AI recognition"], ["teach", "Teaching the AI"],
  ["category", "Categories"], ["location", "Storage locations"], ["report", "Reports"], ["settings", "Settings"],
  ["user", "Users & sign-ins"], ["role", "Access roles"], ["organization", "Organizations"], ["platform", "Platform"],
];
const TONE: Record<string, string> = {
  create: "bg-emerald-50 text-emerald-700", add: "bg-emerald-50 text-emerald-700", login: "bg-sky-50 text-sky-800",
  delete: "bg-red-50 text-red-700", reject: "bg-red-50 text-red-700", login_failed: "bg-red-50 text-red-700",
  confirm: "bg-emerald-50 text-emerald-700",
};
const VERB: Record<string, string> = {
  create: "Created", update: "Changed", delete: "Deleted", adjust: "Adjusted", login: "Signed in", login_failed: "Failed sign-in",
  confirm: "Confirmed", reject: "Rejected", add: "Added", reset: "Reset", model: "AI model",
};

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const show = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** Audit log: an organization's (admins) or the whole platform's (owner). */
export default function AuditPage({ platform = false }: { platform?: boolean }) {
  const base = platform ? "/api/platform/audit" : "/api/audit";
  const [data, setData] = useState<AuditPageData | null>(null);
  const [q, setQ] = useState("");
  const [action, setAction] = useState("");
  const [user, setUser] = useState("");
  const [org, setOrg] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const [users, setUsers] = useState<string[]>([]);
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [error, setError] = useState("");

  const params = useCallback(() => ({
    q: q || undefined, action: action || undefined, user: user || undefined,
    date_from: from || undefined, date_to: to ? `${to}T23:59:59` : undefined,
    ...(platform && org !== "" ? { org_id: org } : {}),
  }), [q, action, user, from, to, org, platform]);

  useEffect(() => {
    const t = setTimeout(() => http.get(base, { params: { ...params(), page, page_size: 50 } })
      .then((r) => { setData(r.data); setError(""); }).catch((e) => setError(errMsg(e))), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [base, params, page, q]);
  useEffect(() => {
    http.get(`${base}/filters`).then((r) => setUsers(r.data.users)).catch(() => {});
    if (platform) http.get("/api/organizations").then((r) => setOrgs(r.data)).catch(() => {});
  }, [base, platform]);

  const exp = (format: "csv" | "xlsx") => downloadFile(`${base}/export`, { ...params(), format }, `audit_log.${format}`)
    .catch((e) => setError(e?.response?.status === 404 ? "Nothing to export." : errMsg(e)));
  const reset = () => setPage(1);

  return (
    <>
      <PageHeader title="Audit log" subtitle={platform ? "Who did what, in every organization and on the platform" : "Who did what in your organization, with the values before and after"}
        actions={<><button className="btn" onClick={() => exp("csv")}><Download className="h-4 w-4" /> CSV</button>
          <button className="btn" onClick={() => exp("xlsx")}><Download className="h-4 w-4" /> XLSX</button></>} />
      <ErrorBanner message={error} onClose={() => setError("")} />

      <div className={`card mb-4 grid gap-3 p-3 sm:grid-cols-2 ${platform ? "xl:grid-cols-[2fr_1fr_1fr_1fr_auto]" : "xl:grid-cols-[2fr_1fr_1fr_auto]"}`}>
        <div className="relative"><Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className="input !pl-10" placeholder="Search what happened or who…" value={q} onChange={(e) => { setQ(e.target.value); reset(); }} aria-label="Search" /></div>
        <select className="input" value={action} onChange={(e) => { setAction(e.target.value); reset(); }} aria-label="Action">
          {GROUPS.filter(([k]) => platform || !["organization", "platform"].includes(k)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select className="input" value={user} onChange={(e) => { setUser(e.target.value); reset(); }} aria-label="User">
          <option value="">Everyone</option>{users.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
        {platform && <select className="input" value={org} onChange={(e) => { setOrg(e.target.value); reset(); }} aria-label="Organization">
          <option value="">All organizations</option><option value="0">Platform only</option>
          {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>}
        <div className="flex items-center gap-1.5 text-xs text-slate-500">
          <input type="date" className="input !py-2 text-xs" value={from} onChange={(e) => { setFrom(e.target.value); reset(); }} aria-label="From" />–
          <input type="date" className="input !py-2 text-xs" value={to} onChange={(e) => { setTo(e.target.value); reset(); }} aria-label="To" />
        </div>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="table-head"><tr>
            <th className="th">When</th>{platform && <th className="th">Organization</th>}<th className="th">Who</th><th className="th">Action</th><th className="th">What happened</th><th className="th" />
          </tr></thead>
          <tbody className="divide-y divide-slate-100/80">
            {data?.items.map((a: AuditEntry) => {
              const [obj, verb] = a.action.split(".");
              const changes = Object.entries(a.changes ?? {});
              return (
                <Fragment key={a.id}>
                  <tr className={`transition ${changes.length ? "cursor-pointer hover:bg-slate-50/70" : ""}`} onClick={() => changes.length && setOpen(open === a.id ? null : a.id)}>
                    <td className="td whitespace-nowrap text-slate-500">{when(a.created_at)}</td>
                    {platform && <td className="td whitespace-nowrap">{a.organization_name ?? <span className="text-slate-400">Platform</span>}</td>}
                    <td className="td whitespace-nowrap font-medium">{a.user_name || "—"}</td>
                    <td className="td whitespace-nowrap"><span className={`pill ${TONE[verb] ?? "bg-slate-100 text-slate-700"}`}>{VERB[verb] ?? verb} · {obj}</span></td>
                    <td className="td max-w-[480px]"><span className="line-clamp-2">{a.summary}</span>{a.ip && <span className="text-xs text-slate-400">{a.ip}</span>}</td>
                    <td className="td text-right">{changes.length > 0 && <ChevronDown className={`ml-auto h-4 w-4 text-slate-400 transition ${open === a.id ? "rotate-180" : ""}`} />}</td>
                  </tr>
                  {open === a.id && (
                    <tr className="anim-fade bg-slate-50/60"><td colSpan={platform ? 6 : 5} className="px-4 pb-4 pt-1">
                      <table className="w-full max-w-3xl overflow-hidden rounded-xl text-xs">
                        <thead><tr className="text-left text-slate-500"><th className="py-1.5 pr-4 font-medium">Field</th><th className="py-1.5 pr-4 font-medium">Before</th><th className="py-1.5 font-medium">After</th></tr></thead>
                        <tbody>{changes.map(([k, [b, n]]) => (
                          <tr key={k} className="border-t border-slate-200/60"><td className="py-1.5 pr-4 font-medium text-slate-700">{k}</td>
                            <td className="max-w-xs break-all py-1.5 pr-4 text-red-700/90 line-through decoration-red-300">{show(b)}</td>
                            <td className="max-w-xs break-all py-1.5 text-emerald-700">{show(n)}</td></tr>
                        ))}</tbody>
                      </table>
                    </td></tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {data && !data.items.length && <Empty>Nothing recorded for these filters.</Empty>}
        {data && <Pager page={page} pages={Math.max(1, Math.ceil(data.total / data.page_size))} total={data.total} onPage={setPage} />}
      </div>
    </>
  );
}
