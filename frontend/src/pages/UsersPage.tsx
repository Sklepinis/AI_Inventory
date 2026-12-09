import { Pencil, Plus, ShieldCheck, Trash2, UserRound } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import Avatar from "../components/Avatar";
import PermissionEditor, { LevelPill, resolvePerms } from "../components/PermissionEditor";
import { Empty, ErrorBanner, Field, Modal, PageHeader } from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { errMsg, fmtDate, http } from "../services/api";
import { AccessRole, Level, PermissionTab, User } from "../types";

export default function UsersPage() {
  const { user: me } = useAuth();
  const [tab, setTab] = useState<"users" | "roles">("users");
  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<AccessRole[]>([]);
  const [catalog, setCatalog] = useState<PermissionTab[]>([]);
  const [editUser, setEditUser] = useState<User | "new" | null>(null);
  const [editRole, setEditRole] = useState<AccessRole | "new" | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => Promise.all([
    http.get("/api/users").then((r) => setUsers(r.data)),
    http.get("/api/roles").then((r) => setRoles(r.data)),
  ]).catch((e) => setError(errMsg(e))), []);
  useEffect(() => { load(); http.get("/api/permissions/catalog").then((r) => setCatalog(r.data)).catch(() => {}); }, [load]);

  async function removeRole(r: AccessRole) {
    if (!window.confirm(`Delete the access role "${r.name}"?`)) return;
    try { await http.delete(`/api/roles/${r.id}`); load(); } catch (e) { setError(errMsg(e)); }
  }

  return (
    <>
      <PageHeader title="Users & roles" subtitle={`People in ${me?.organization_name ?? "your organization"} and what each of them can see and change`}
        actions={tab === "users"
          ? <button className="btn btn-primary" onClick={() => setEditUser("new")}><Plus className="h-4 w-4" /> New user</button>
          : <button className="btn btn-primary" onClick={() => setEditRole("new")}><Plus className="h-4 w-4" /> New role</button>} />
      <ErrorBanner message={error} onClose={() => setError("")} />

      <div className="mb-4 inline-flex rounded-full bg-slate-100 p-1 text-sm" role="tablist">
        {([["users", `Users (${users.length})`, UserRound], ["roles", `Access roles (${roles.length})`, ShieldCheck]] as const).map(([k, label, Icon]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                  className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 font-medium transition ${tab === k ? "bg-white shadow-sm" : "text-slate-500"}`}>
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>

      {tab === "users" && <>
        <div className="mb-4 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
          <b>Administrators</b> can do everything in this organization, including managing users and roles.
          <b> Users</b> get an <b>access role</b> that sets Hidden / View / Edit for every tab and view, plus optional personal exceptions.
        </div>
        <div className="card overflow-x-auto">
          <table className="w-full">
            <thead className="table-head"><tr><th className="th">User</th><th className="th">Access</th><th className="th">Status</th><th className="th">Created</th><th className="th" /></tr></thead>
            <tbody className="divide-y divide-slate-100/80">
              {users.map((u) => {
                const exceptions = Object.keys(u.permission_overrides ?? {}).length;
                return (
                  <tr key={u.id} className={u.is_active ? "" : "opacity-60"}>
                    <td className="td"><div className="flex items-center gap-3"><Avatar user={u} size={38} />
                      <div><div className="font-medium text-slate-900">{u.name}{u.id === me!.id && <span className="ml-2 text-xs text-slate-400">(you)</span>}</div><div className="text-xs text-slate-500">{u.email}</div></div></div></td>
                    <td className="td">
                      {u.role === "admin" ? <span className="pill bg-brand-50 text-brand-700">Administrator</span>
                        : <span className="pill bg-slate-100 text-slate-700">{u.role_name ?? "No role - no access"}</span>}
                      {exceptions > 0 && <span className="pill ml-1.5 bg-amber-50 text-amber-800">+{exceptions} exception{exceptions > 1 ? "s" : ""}</span>}
                    </td>
                    <td className="td"><span className={`pill ${u.is_active ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}><i className={`h-1.5 w-1.5 rounded-full ${u.is_active ? "bg-emerald-500" : "bg-red-500"}`} />{u.is_active ? "Active" : "Disabled"}</span></td>
                    <td className="td whitespace-nowrap text-slate-500">{fmtDate(u.created_at)}</td>
                    <td className="td text-right"><button className="btn btn-ghost !p-1.5" onClick={() => setEditUser(u)} aria-label={`Edit ${u.name}`}><Pencil className="h-4 w-4" /></button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!users.length && <Empty>No users yet.</Empty>}
        </div>
      </>}

      {tab === "roles" && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {roles.map((r) => {
            const eff = resolvePerms(catalog, r.permissions);
            return (
              <div key={r.id} className="card flex flex-col p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0"><h2 className="truncate">{r.name}</h2><p className="mt-0.5 text-sm text-slate-500">{r.description || "—"}</p></div>
                  <span className="pill shrink-0 bg-slate-100 text-slate-600">{r.users} user{r.users === 1 ? "" : "s"}</span>
                </div>
                <ul className="mt-4 grid flex-1 grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                  {catalog.map((t) => (
                    <li key={t.key} className="flex items-center justify-between gap-2"><span className="truncate text-slate-600">{t.label}</span><LevelPill level={eff[t.key] ?? 0} /></li>
                  ))}
                </ul>
                <div className="mt-4 flex justify-end gap-2 border-t border-slate-100 pt-3">
                  <button className="btn btn-ghost !px-2.5 !py-1.5 text-red-600" onClick={() => removeRole(r)} aria-label={`Delete ${r.name}`}><Trash2 className="h-4 w-4" /></button>
                  <button className="btn !px-3 !py-1.5" onClick={() => setEditRole(r)}><Pencil className="h-4 w-4" /> Edit permissions</button>
                </div>
              </div>
            );
          })}
          {!roles.length && <Empty>No access roles. Create one to give users access.</Empty>}
        </div>
      )}

      {editUser && <UserForm target={editUser === "new" ? null : editUser} isSelf={editUser !== "new" && editUser.id === me!.id}
                             roles={roles} catalog={catalog} onClose={() => setEditUser(null)} onSaved={() => { setEditUser(null); load(); }} />}
      {editRole && <RoleForm role={editRole === "new" ? null : editRole} catalog={catalog}
                             onClose={() => setEditRole(null)} onSaved={() => { setEditRole(null); load(); }} />}
    </>
  );
}

function UserForm({ target, isSelf, roles, catalog, onClose, onSaved }: {
  target: User | null; isSelf: boolean; roles: AccessRole[]; catalog: PermissionTab[];
  onClose: () => void; onSaved: () => void;
}) {
  const [name, setName] = useState(target?.name ?? "");
  const [email, setEmail] = useState(target?.email ?? "");
  const [role, setRole] = useState<"admin" | "user">(target?.role === "admin" ? "admin" : "user");
  const [roleId, setRoleId] = useState<number | null>(target ? target.role_id : roles.find((r) => r.name === "Staff")?.id ?? roles[0]?.id ?? null);
  const [overrides, setOverrides] = useState<Record<string, Level>>(target?.permission_overrides ?? {});
  const [showOverrides, setShowOverrides] = useState(Object.keys(target?.permission_overrides ?? {}).length > 0);
  const [active, setActive] = useState(target?.is_active ?? true);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const base = roles.find((r) => r.id === roleId)?.permissions ?? {};

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError("");
    const access = role === "user" ? { role_id: roleId, permission_overrides: overrides } : {};
    try {
      if (target) await http.put(`/api/users/${target.id}`, { name: name.trim(), email: email.trim(), role, is_active: active, ...access, ...(password ? { password } : {}) });
      else await http.post("/api/users", { name: name.trim(), email: email.trim(), role, password, ...access });
      onSaved();
    } catch (err) { setError(errMsg(err)); }
  }
  return (
    <Modal title={target ? "Edit user" : "New user"} onClose={onClose} wide={role === "user" && showOverrides}>
      <form onSubmit={submit} className="space-y-3">
        <ErrorBanner message={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Full name"><input className="input" required value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Email"><input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Account type">
            <select className="input" value={role} disabled={isSelf} onChange={(e) => setRole(e.target.value as "admin" | "user")}>
              <option value="user">User (access set by a role)</option><option value="admin">Administrator (full access)</option>
            </select>
          </Field>
          {role === "user" && (
            <Field label="Access role">
              <select className="input" value={roleId ?? ""} onChange={(e) => setRoleId(e.target.value ? Number(e.target.value) : null)}>
                <option value="">No role (no access)</option>
                {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </Field>
          )}
        </div>
        {role === "user" && (
          <div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={showOverrides} onChange={(e) => { setShowOverrides(e.target.checked); if (!e.target.checked) setOverrides({}); }} />
              Personal exceptions to the role {Object.keys(overrides).length > 0 && <span className="pill bg-amber-50 text-amber-800">{Object.keys(overrides).length}</span>}
            </label>
            {showOverrides && <div className="mt-2">
              <p className="mb-2 text-xs text-slate-500">Only for this person. "Role: …" keeps what the role gives; a view can never exceed its tab.</p>
              <PermissionEditor catalog={catalog} mode="override" base={base} value={overrides} onChange={setOverrides} />
            </div>}
          </div>
        )}
        <Field label={target ? "New password (leave empty to keep the current one)" : "Initial password (min. 8 characters)"}>
          <input className="input" type="text" autoComplete="new-password" minLength={8} required={!target} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {target && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} disabled={isSelf} onChange={(e) => setActive(e.target.checked)} /> Account is active (a disabled user cannot sign in)</label>}
        {isSelf && <p className="text-xs text-slate-400">You cannot change your own account type or active status.</p>}
        <div className="flex justify-end gap-2 pt-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary">Save</button></div>
      </form>
    </Modal>
  );
}

function RoleForm({ role, catalog, onClose, onSaved }: {
  role: AccessRole | null; catalog: PermissionTab[]; onClose: () => void; onSaved: () => void;
}) {
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [perms, setPerms] = useState<Record<string, Level>>(role?.permissions ?? {});
  const [error, setError] = useState("");
  const all = (level: Level) => setPerms(Object.fromEntries(catalog.map((t) => [t.key, Math.min(level, t.max) as Level])));

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError("");
    const body = { name: name.trim(), description: description.trim(), permissions: perms };
    try {
      if (role) await http.put(`/api/roles/${role.id}`, body); else await http.post("/api/roles", body);
      onSaved();
    } catch (err) { setError(errMsg(err)); }
  }
  return (
    <Modal title={role ? `Access role: ${role.name}` : "New access role"} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-3">
        <ErrorBanner message={error} />
        <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
          <Field label="Name"><input className="input" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Description"><input className="input" maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="label !mb-0">Permissions for every tab and view {role && role.users > 0 && <span className="text-xs font-normal text-slate-400">· changes apply to {role.users} user(s) at once</span>}</span>
          <span className="flex gap-1.5 text-xs">
            <button type="button" className="btn !px-2.5 !py-1 text-xs" onClick={() => all(0)}>All hidden</button>
            <button type="button" className="btn !px-2.5 !py-1 text-xs" onClick={() => all(1)}>All view</button>
            <button type="button" className="btn !px-2.5 !py-1 text-xs" onClick={() => all(2)}>All edit</button>
          </span>
        </div>
        <PermissionEditor catalog={catalog} mode="role" value={perms} onChange={setPerms} />
        <p className="text-xs text-slate-500">Open a tab to set its views separately. Managing users and roles is always reserved for administrators.</p>
        <div className="flex justify-end gap-2 pt-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary">Save role</button></div>
      </form>
    </Modal>
  );
}
