import { AlertTriangle, ArrowLeft, Boxes, Coins, Pencil, Power, ScanSearch, Truck, UserPlus, Users, Warehouse } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import Avatar from "../components/Avatar";
import { AreaChart, BarList, ColumnChart, DonutChart } from "../components/charts";
import { CountUp } from "../components/controls";
import { ago, DataTable, Delta, KpiExplain, Panel, PeriodPicker, Tile } from "../components/platform";
import { ErrorBanner, Field, Modal, Spinner } from "../components/ui";
import { errMsg, fmtDate, fmtMoney, fmtNum, http } from "../services/api";
import { OrgDetail } from "../types";

/** Platform owner: read-only monitoring of one organization. */
export default function OrganizationDetailPage() {
  const { id } = useParams();
  const [days, setDays] = useState(30);
  const [d, setD] = useState<OrgDetail | null>(null);
  const [error, setError] = useState("");
  const [modal, setModal] = useState<"rename" | "admin" | null>(null);
  const [notice, setNotice] = useState("");
  const load = useCallback(() => http.get(`/api/platform/organizations/${id}`, { params: { days } })
    .then((r) => { setD(r.data); setError(""); }).catch((e) => setError(errMsg(e))), [id, days]);
  useEffect(() => { load(); }, [load]);

  async function toggle() {
    if (!d) return;
    if (d.is_active && !window.confirm(`Disable "${d.name}"? Its users cannot sign in until you enable it again. No data is deleted.`)) return;
    try { await http.put(`/api/organizations/${d.id}`, { is_active: !d.is_active }); load(); } catch (e) { setError(errMsg(e)); }
  }

  if (!d) return <><Back /><ErrorBanner message={error} />{!error && <Spinner label="Loading…" />}</>;
  const k = d.kpis;
  const s = (key: string) => d.series[key]?.points ?? [];
  const b = (key: string) => d.breakdowns[key]?.rows ?? [];

  return (
    <>
      <Back />
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1>{d.name}</h1>
            <span className={`pill ${d.is_active ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
              <i className={`h-1.5 w-1.5 rounded-full ${d.is_active ? "bg-emerald-500" : "bg-red-500"}`} />{d.is_active ? "Active" : "Disabled"}</span>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Created {fmtDate(d.created_at)} · last activity {ago(d.last_activity)} · {d.counts.categories} categories · {d.counts.locations} storage locations
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PeriodPicker days={days} onChange={setDays} />
          <button className="btn" onClick={() => setModal("rename")}><Pencil className="h-4 w-4" /> Rename</button>
          <button className="btn" onClick={() => setModal("admin")}><UserPlus className="h-4 w-4" /> Add administrator</button>
          <button className={`btn ${d.is_active ? "text-red-600" : ""}`} onClick={toggle}><Power className="h-4 w-4" /> {d.is_active ? "Disable" : "Enable"}</button>
        </div>
      </div>
      <ErrorBanner message={error} onClose={() => setError("")} />
      {notice && <div role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">{notice}</div>}
      {!d.admins.length && <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900"><AlertTriangle className="h-4 w-4" /> This organization has no administrator - nobody can manage its users. Add one above.</div>}

      <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile hero icon={<Coins className="h-5 w-5" />} label="Revenue" value={<CountUp value={k.revenue.value ?? 0} format={fmtMoney} />} delta={<Delta kpi={k.revenue} />}
              caption={`Profit ${fmtMoney(k.gross_profit.value)} · margin ${fmtNum(k.margin_pct?.value, 1)}% · ${fmtNum(k.units_sold.value)} units sold`}
              explain={<KpiExplain title="Revenue" what="Money from stock that went out. Each stock decrease counts as a sale, valued at the sale price recorded at that moment."
                                   formula="Σ (units removed × sale price at the time)" kpi={k.revenue} fmt={fmtMoney}
                                   parts={[["Units sold", fmtNum(k.units_sold.value)], ["Gross profit", fmtMoney(k.gross_profit.value)], ["Margin = profit ÷ revenue", `${fmtNum(k.margin_pct?.value, 1)}%`]]} />} />
        <Tile icon={<Warehouse className="h-5 w-5" />} label="Stock value (cost)" value={<CountUp value={k.stock_value_cost.value ?? 0} format={fmtMoney} />}
              caption={`${fmtNum(k.items_count.value)} items · ${fmtNum(k.units_total.value)} units`}
              explain={<KpiExplain title="Stock value (cost)" snapshot what="What the stock on hand cost this organization."
                                   formula="Σ items (quantity × cost price)" kpi={k.stock_value_cost} fmt={fmtMoney}
                                   parts={[["Items", fmtNum(k.items_count.value)], ["Units", fmtNum(k.units_total.value)]]} />} />
        <Tile icon={<Truck className="h-5 w-5" />} label="Stock changes" value={<CountUp value={k.movements_count.value ?? 0} />} delta={<Delta kpi={k.movements_count} />}
              caption={`+${fmtNum(k.units_in?.value)} in · −${fmtNum(k.units_out?.value)} out`}
              explain={<KpiExplain title="Stock changes" what="Every time a quantity changed - manual edits and confirmed AI recognitions."
                                   formula="Count of changes; net = units added − units removed" kpi={k.movements_count} fmt={(v) => fmtNum(v)}
                                   parts={[["Units added", fmtNum(k.units_in?.value)], ["Units removed", fmtNum(k.units_out?.value)]]} />} />
        <Tile icon={<ScanSearch className="h-5 w-5" />} label="AI recognitions" value={<CountUp value={k.recognitions_count.value ?? 0} />} delta={<Delta kpi={k.recognitions_count} />}
              caption={`${fmtNum(k.confirm_rate.value)}% confirmed · ${fmtNum(k.failed_count.value)} failed`}
              explain={<KpiExplain title="AI recognitions" what="Photos counted by the AI. The confirmation rate shows how often its result was accepted (possibly after corrections)."
                                   formula="Confirmed ÷ (Confirmed + Rejected) × 100" kpi={k.recognitions_count} fmt={(v) => fmtNum(v)}
                                   parts={[["Confirmation rate", `${fmtNum(k.confirm_rate.value, 1)}%`], ["Failed", fmtNum(k.failed_count.value)]]} />} />
        <Tile icon={<Users className="h-5 w-5" />} label="Active users in period" value={<><CountUp value={k.active_users.value ?? 0} /> / {d.users}</>} delta={<Delta kpi={k.active_users} />}
              caption={`${d.admins.length} administrator(s)`}
              explain={<KpiExplain title="Active users" what="People who changed stock or ran a recognition in the period, out of all users of the organization."
                                   formula="Distinct users with a stock change or recognition" kpi={k.active_users} fmt={(v) => fmtNum(v)} />} />
        <Tile icon={<AlertTriangle className="h-5 w-5" />} label="Items below minimum" value={<CountUp value={k.low_stock_count.value ?? 0} />}
              caption={`${fmtNum(k.out_of_stock_count?.value)} out of stock · reorder cost ${fmtMoney(k.reorder_cost?.value)}`}
              explain={<KpiExplain title="Items below minimum" snapshot what="Items with fewer units than their minimum quantity right now."
                                   formula="Reorder cost = Σ (minimum − quantity) × cost price" kpi={k.low_stock_count} fmt={(v) => fmtNum(v)}
                                   parts={[["Out of stock", fmtNum(k.out_of_stock_count?.value)], ["Reorder cost", fmtMoney(k.reorder_cost?.value)]]} />} />
        <Tile icon={<Boxes className="h-5 w-5" />} label="Catalogue" value={`${d.counts.categories} / ${d.counts.locations}`} caption="Categories / storage locations" />
        <Tile icon={<Users className="h-5 w-5" />} label="Access roles" value={d.counts.roles.length}
              caption={d.counts.roles.map((r) => `${r.name} (${r.users})`).join(" · ") || "—"} />
      </div>

      <div className="stagger mt-6 grid gap-6 xl:grid-cols-2">
        <Panel title="Revenue">{s("revenue_series").some((p) => p.value) ? <AreaChart data={s("revenue_series")} title="Revenue" fmt={fmtMoney} /> : <Empty text="No sales in this period." />}</Panel>
        <Panel title="Net stock change">{s("net_change_series").some((p) => p.value) ? <ColumnChart data={s("net_change_series")} title="Net stock change" fmt={(v) => fmtNum(v)} /> : <Empty text="No stock changes in this period." />}</Panel>
        <Panel title="Units by category"><BarList rows={b("units_by_category").slice(0, 8)} /></Panel>
        <Panel title="Recognition outcomes"><DonutChart rows={b("recognitions_by_status")} fmt={(v) => fmtNum(v)} title="Recognition outcomes" /></Panel>
        <Panel title="Top items by revenue"><BarList rows={b("revenue_by_item")} fmt={fmtMoney} /></Panel>
        <Panel title="Stock changes by user"><BarList rows={b("movements_by_user")} /></Panel>
      </div>

      <section className="card mt-6 overflow-hidden">
        <div className="p-5 pb-3"><h2>Users ({d.user_list.length})</h2></div>
        <div className="scroll-thin overflow-x-auto"><table className="w-full text-sm">
          <thead className="table-head"><tr><th className="th">User</th><th className="th">Access</th><th className="th">Status</th><th className="th">Last activity</th><th className="th">Created</th></tr></thead>
          <tbody className="divide-y divide-slate-100/80">
            {d.user_list.map((u) => (
              <tr key={u.id} className={u.is_active ? "" : "opacity-60"}>
                <td className="td"><div className="flex items-center gap-3"><Avatar user={{ ...u, avatar_url: null }} size={32} /><div><div className="font-medium text-slate-900">{u.name}</div><div className="text-xs text-slate-500">{u.email}</div></div></div></td>
                <td className="td">{u.role === "admin" ? <span className="pill bg-brand-50 text-brand-700">Administrator</span> : <span className="pill bg-slate-100 text-slate-700">{u.role_name ?? "No role"}</span>}</td>
                <td className="td">{u.is_active ? "Active" : "Disabled"}</td>
                <td className="td whitespace-nowrap text-slate-500">{ago(u.last_activity)}</td>
                <td className="td whitespace-nowrap text-slate-500">{fmtDate(u.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
        {!d.user_list.length && <p className="pb-6 text-center text-sm text-slate-500">No users yet.</p>}
      </section>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Panel title="Latest stock changes"><DataTable {...d.tables.movements_table} empty="No stock changes in this period." /></Panel>
        <Panel title="Latest recognitions"><DataTable {...d.tables.recognition_table} empty="No recognitions in this period." /></Panel>
      </div>
      <Panel title="Items to reorder" className="mt-6"><DataTable {...d.tables.low_stock_table} empty="No items are below their minimum." /></Panel>

      {modal === "rename" && <Rename id={d.id} name={d.name} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />}
      {modal === "admin" && <AddAdmin id={d.id} onClose={() => setModal(null)} onSaved={(email) => { setModal(null); setNotice(`Administrator ${email} added - they can sign in now.`); load(); }} />}
    </>
  );
}

function Back() {
  return <Link to="/" className="mb-3 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="h-4 w-4" /> Platform overview</Link>;
}

function Empty({ text }: { text: string }) {
  return <p className="py-10 text-center text-sm text-slate-500">{text}</p>;
}

function Rename({ id, name, onClose, onSaved }: { id: number; name: string; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState(name);
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try { await http.put(`/api/organizations/${id}`, { name: v.trim() }); onSaved(); } catch (err) { setError(errMsg(err)); }
  }
  return (
    <Modal title="Rename organization" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3"><ErrorBanner message={error} />
        <Field label="Name"><input className="input" required maxLength={120} value={v} onChange={(e) => setV(e.target.value)} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary">Save</button></div>
      </form>
    </Modal>
  );
}

function AddAdmin({ id, onClose, onSaved }: { id: number; onClose: () => void; onSaved: (email: string) => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try { await http.post(`/api/platform/organizations/${id}/admins`, { name: name.trim(), email: email.trim(), password }); onSaved(email.trim()); }
    catch (err) { setError(errMsg(err)); }
  }
  return (
    <Modal title="Add administrator" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3"><ErrorBanner message={error} />
        <p className="text-sm text-slate-500">An administrator manages this organization's inventory, users and access roles.</p>
        <Field label="Full name"><input className="input" required value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Email"><input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Initial password (min. 8 characters)"><input className="input" type="text" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary">Add administrator</button></div>
      </form>
    </Modal>
  );
}
