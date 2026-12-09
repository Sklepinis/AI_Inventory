import { Building2, ChevronRight, Pencil, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Empty, ErrorBanner, Field, Modal, PageHeader } from "../components/ui";
import { errMsg, fmtDate, http } from "../services/api";
import { Organization } from "../types";

/** Platform owner: every organization, its administrators and size. */
export default function OrganizationsPage() {
  const [params, setParams] = useSearchParams();
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [edit, setEdit] = useState<Organization | "new" | null>(params.get("new") ? "new" : null);
  const [error, setError] = useState("");
  const load = useCallback(() => http.get("/api/organizations").then((r) => setOrgs(r.data)).catch((e) => setError(errMsg(e))), []);
  useEffect(() => { load(); }, [load]);

  async function toggle(o: Organization) {
    if (o.is_active && !window.confirm(`Disable "${o.name}"? Its users will not be able to sign in until you enable it again. No data is deleted.`)) return;
    try { await http.put(`/api/organizations/${o.id}`, { is_active: !o.is_active }); load(); } catch (e) { setError(errMsg(e)); }
  }

  return (
    <>
      <PageHeader title="Organizations" subtitle="Platform owner: organizations are fully separated - each has its own inventory, users, roles and reports"
        actions={<button className="btn btn-primary" onClick={() => setEdit("new")}><Plus className="h-4 w-4" /> New organization</button>} />
      <ErrorBanner message={error} onClose={() => setError("")} />
      <div className="mb-4 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
        <b>Hierarchy:</b> you (platform owner) → organization administrators → users. Each new organization gets its first administrator,
        who then adds their own users. Open an organization to monitor its numbers, users and activity.
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead className="table-head"><tr><th className="th">Organization</th><th className="th">Administrators</th><th className="th">Users</th><th className="th">Items</th><th className="th">Status</th><th className="th">Created</th><th className="th" /></tr></thead>
          <tbody className="divide-y divide-slate-100/80">
            {orgs.map((o) => (
              <tr key={o.id} className={o.is_active ? "" : "opacity-60"}>
                <td className="td"><div className="flex items-center gap-3">
                  <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-600"><Building2 className="h-4 w-4" /></span>
                  <Link to={`/organizations/${o.id}`} className="font-medium text-slate-900 hover:text-brand-700 hover:underline">{o.name}</Link>
                </div></td>
                <td className="td max-w-[220px] truncate text-slate-600">{o.admins.join(", ") || "—"}</td>
                <td className="td tabular-nums">{o.users}</td>
                <td className="td tabular-nums">{o.items}</td>
                <td className="td"><button onClick={() => toggle(o)} title={o.is_active ? "Disable" : "Enable"}
                  className={`pill ${o.is_active ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
                  <i className={`h-1.5 w-1.5 rounded-full ${o.is_active ? "bg-emerald-500" : "bg-red-500"}`} />{o.is_active ? "Active" : "Disabled"}</button></td>
                <td className="td whitespace-nowrap text-slate-500">{fmtDate(o.created_at)}</td>
                <td className="td whitespace-nowrap text-right">
                  <button className="btn btn-ghost !p-1.5" onClick={() => setEdit(o)} aria-label={`Rename ${o.name}`}><Pencil className="h-4 w-4" /></button>
                  <Link to={`/organizations/${o.id}`} className="btn !px-2.5 !py-1.5">Open <ChevronRight className="h-4 w-4" /></Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!orgs.length && <Empty>No organizations.</Empty>}
      </div>
      {edit && <OrgForm org={edit === "new" ? null : edit} onClose={() => { setEdit(null); setParams({}, { replace: true }); }}
                        onSaved={() => { setEdit(null); setParams({}, { replace: true }); load(); }} />}
    </>
  );
}

function OrgForm({ org, onClose, onSaved }: { org: Organization | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(org?.name ?? "");
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError("");
    try {
      if (org) await http.put(`/api/organizations/${org.id}`, { name: name.trim() });
      else await http.post("/api/organizations", { name: name.trim(), admin_name: adminName.trim(), admin_email: adminEmail.trim(), admin_password: password });
      onSaved();
    } catch (err) { setError(errMsg(err)); }
  }
  return (
    <Modal title={org ? "Rename organization" : "New organization"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <ErrorBanner message={error} />
        <Field label="Organization name"><input className="input" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {!org && <>
          <p className="pt-2 text-sm font-semibold text-slate-800">First administrator</p>
          <p className="text-xs text-slate-500">They manage this organization's users and access roles. The organization starts with the roles Manager, Staff and Viewer.</p>
          <Field label="Full name"><input className="input" required value={adminName} onChange={(e) => setAdminName(e.target.value)} /></Field>
          <Field label="Email"><input className="input" type="email" required value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} /></Field>
          <Field label="Initial password (min. 8 characters)"><input className="input" type="text" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        </>}
        <div className="flex justify-end gap-2 pt-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary">{org ? "Save" : "Create organization"}</button></div>
      </form>
    </Modal>
  );
}
