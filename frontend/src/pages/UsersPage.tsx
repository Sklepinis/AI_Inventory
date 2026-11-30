import { Pencil, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import Avatar from "../components/Avatar";
import { Empty, ErrorBanner, Field, Modal, PageHeader } from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { errMsg, fmtDate, http } from "../services/api";
import { User } from "../types";

export default function UsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [edit, setEdit] = useState<User | "new" | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => http.get("/api/users").then((r) => setUsers(r.data)).catch((e) => setError(errMsg(e))), []);
  useEffect(() => { load(); }, [load]);

  return (
    <>
      <PageHeader title="Users" subtitle="Accounts, roles and access"
        actions={<button className="btn btn-primary" onClick={() => setEdit("new")}><Plus className="h-4 w-4" /> New user</button>} />
      <ErrorBanner message={error} onClose={() => setError("")} />
      <div className="mb-4 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
        <b>Administrators</b> manage users, categories, storage locations and settings, and can delete inventory items.
        <b> Users</b> run recognition, edit the inventory and see the history.
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead className="table-head"><tr><th className="th">User</th><th className="th">Role</th><th className="th">Status</th><th className="th">Created</th><th className="th" /></tr></thead>
          <tbody className="divide-y divide-slate-100/80">
            {users.map((u) => (
              <tr key={u.id} className={u.is_active ? "" : "opacity-60"}>
                <td className="td"><div className="flex items-center gap-3"><Avatar user={u} size={38} />
                  <div><div className="font-medium text-slate-900">{u.name}{u.id === me!.id && <span className="ml-2 text-xs text-slate-400">(you)</span>}</div><div className="text-xs text-slate-500">{u.email}</div></div></div></td>
                <td className="td"><span className={`pill ${u.role === "admin" ? "bg-brand-50 text-brand-700" : "bg-slate-100 text-slate-600"}`}>{u.role === "admin" ? "Administrator" : "User"}</span></td>
                <td className="td"><span className={`pill ${u.is_active ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}><i className={`h-1.5 w-1.5 rounded-full ${u.is_active ? "bg-emerald-500" : "bg-red-500"}`} />{u.is_active ? "Active" : "Disabled"}</span></td>
                <td className="td whitespace-nowrap text-slate-500">{fmtDate(u.created_at)}</td>
                <td className="td text-right"><button className="btn btn-ghost !p-1.5" onClick={() => setEdit(u)} aria-label={`Edit ${u.name}`}><Pencil className="h-4 w-4" /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!users.length && <Empty>No users.</Empty>}
      </div>
      {edit && <UserForm target={edit === "new" ? null : edit} isSelf={edit !== "new" && edit.id === me!.id}
                         onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </>
  );
}

function UserForm({ target, isSelf, onClose, onSaved }: { target: User | null; isSelf: boolean; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(target?.name ?? "");
  const [email, setEmail] = useState(target?.email ?? "");
  const [role, setRole] = useState<"admin" | "user">((target?.role as "admin" | "user") ?? "user");
  const [active, setActive] = useState(target?.is_active ?? true);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError("");
    try {
      if (target) await http.put(`/api/users/${target.id}`, { name: name.trim(), email: email.trim(), role, is_active: active, ...(password ? { password } : {}) });
      else await http.post("/api/users", { name: name.trim(), email: email.trim(), role, password });
      onSaved();
    } catch (err) { setError(errMsg(err)); }
  }
  return (
    <Modal title={target ? "Edit user" : "New user"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <ErrorBanner message={error} />
        <Field label="Full name"><input className="input" required value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Email"><input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Role">
          <select className="input" value={role} disabled={isSelf} onChange={(e) => setRole(e.target.value as "admin" | "user")}>
            <option value="user">User</option><option value="admin">Administrator</option>
          </select>
        </Field>
        <Field label={target ? "New password (leave empty to keep the current one)" : "Initial password (min. 8 characters)"}>
          <input className="input" type="text" autoComplete="new-password" minLength={8} required={!target} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {target && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} disabled={isSelf} onChange={(e) => setActive(e.target.checked)} /> Account is active (a disabled user cannot sign in)</label>}
        {isSelf && <p className="text-xs text-slate-400">You cannot change your own role or active status.</p>}
        <div className="flex justify-end gap-2 pt-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary">Save</button></div>
      </form>
    </Modal>
  );
}
