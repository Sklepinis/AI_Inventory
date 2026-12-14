import { Bell, Camera, Check, KeyRound, ShieldCheck, ShieldOff, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import Avatar from "../components/Avatar";
import { ErrorBanner, Field, Modal, PageHeader } from "../components/ui";
import TwoFactorSetupPage from "./TwoFactorSetupPage";
import { useAuth } from "../hooks/useAuth";
import { errMsg, fmtDate, http } from "../services/api";

export default function ProfilePage() {
  const { user, setUser, setSession } = useAuth();
  const [name, setName] = useState(user!.name);
  const [email, setEmail] = useState(user!.email);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [pwMsg, setPwMsg] = useState("");
  const [pwErr, setPwErr] = useState("");
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault(); setMsg(""); setError("");
    try { setUser((await http.put("/api/auth/me", { name: name.trim(), email: email.trim() })).data); setMsg("Profile saved"); }
    catch (err) { setError(errMsg(err)); }
  }
  async function pickAvatar(f: File | undefined) {
    if (!f) return;
    if (!["image/jpeg", "image/png"].includes(f.type)) return setError("Only JPG and PNG files are supported.");
    if (f.size > 10 * 1024 * 1024) return setError("The file is larger than 10 MB.");
    setBusy(true); setError(""); setMsg("");
    const fd = new FormData(); fd.append("file", f);
    try { setUser((await http.post("/api/auth/me/avatar", fd)).data); } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  async function removeAvatar() {
    try { setUser((await http.delete("/api/auth/me/avatar")).data); } catch (err) { setError(errMsg(err)); }
  }
  async function changePassword(e: React.FormEvent) {
    e.preventDefault(); setPwMsg(""); setPwErr("");
    if (pw !== pw2) return setPwErr("The new passwords do not match.");
    try {
      const r = await http.post("/api/auth/me/password", { current_password: cur, new_password: pw });
      setSession(r.data.access_token, r.data.user); // other devices are signed out; this one stays signed in
      setCur(""); setPw(""); setPw2(""); setPwMsg("Password changed - other devices were signed out");
    } catch (err) { setPwErr(errMsg(err)); }
  }

  return (
    <>
      <PageHeader title="My profile" subtitle="Edit your details, photo and password" />
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <section className="card flex flex-col items-center p-6 text-center">
          <div className="relative">
            <Avatar user={user!} size={128} />
            <button className="absolute bottom-1 right-1 grid h-9 w-9 place-items-center rounded-full border-2 border-white bg-brand-600 text-white shadow hover:bg-brand-700" onClick={() => file.current?.click()} disabled={busy} aria-label="Change photo"><Camera className="h-4 w-4" /></button>
          </div>
          <input ref={file} type="file" accept="image/jpeg,image/png" hidden onChange={(e) => { pickAvatar(e.target.files?.[0]); e.target.value = ""; }} />
          <h2 className="mt-4 text-lg">{user!.name}</h2>
          <p className="text-sm text-slate-500">{user!.email}</p>
          <span className={`pill mt-3 ${user!.role !== "user" ? "bg-brand-50 text-brand-700" : "bg-slate-100 text-slate-600"}`}>{user!.role === "owner" ? "Platform owner" : user!.role === "admin" ? "Administrator" : user!.role_name ?? "User"}</span>
          <span className={`pill mt-2 ${user!.totp_enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{user!.totp_enabled ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldOff className="h-3.5 w-3.5" />}Two-factor {user!.totp_enabled ? "on" : "off"}</span>
          <p className="mt-3 text-xs text-slate-400">Account created {fmtDate(user!.created_at)}</p>
          <div className="mt-5 flex gap-2">
            <button className="btn" onClick={() => file.current?.click()} disabled={busy}><Camera className="h-4 w-4" /> Upload</button>
            {user!.avatar_url && <button className="btn" onClick={removeAvatar}><Trash2 className="h-4 w-4 text-red-600" /> Remove</button>}
          </div>
          <p className="mt-3 text-xs text-slate-400">JPG or PNG, up to 10 MB. The photo is cropped to a square.</p>
        </section>

        <div className="space-y-6">
          <form onSubmit={saveProfile} className="card space-y-4 p-6">
            <h2>Personal information</h2>
            <ErrorBanner message={error} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name"><input className="input" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
              <Field label="Email (used to sign in)"><input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            </div>
            <div className="flex items-center gap-3"><button className="btn btn-primary">Save</button>{msg && <span className="flex items-center gap-1 text-sm text-emerald-700"><Check className="h-4 w-4" />{msg}</span>}</div>
          </form>

          <form onSubmit={changePassword} className="card space-y-4 p-6">
            <h2 className="flex items-center gap-2"><KeyRound className="h-4 w-4 text-slate-400" /> Change password</h2>
            <ErrorBanner message={pwErr} />
            <input type="text" autoComplete="username" value={user!.email} readOnly hidden />
            <Field label="Current password"><input className="input" type="password" autoComplete="current-password" required value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="New password (min. 8 characters)"><input className="input" type="password" autoComplete="new-password" minLength={8} required value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
              <Field label="Repeat the new password"><input className="input" type="password" autoComplete="new-password" minLength={8} required value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
            </div>
            <div className="flex items-center gap-3"><button className="btn btn-primary">Change password</button>{pwMsg && <span className="flex items-center gap-1 text-sm text-emerald-700"><Check className="h-4 w-4" />{pwMsg}</span>}</div>
          </form>

          <TwoFactorCard />
          <NotificationsCard />
        </div>
      </div>
    </>
  );
}

/** Two-factor sign-in: turn on (QR code) or off (password + code), new recovery codes. */
function TwoFactorCard() {
  const { user, refresh } = useAuth();
  const [mode, setMode] = useState<"setup" | "disable" | "codes" | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [newCodes, setNewCodes] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const close = () => { setMode(null); setPassword(""); setCode(""); setError(""); setNewCodes(null); };

  async function disable(e: React.FormEvent) {
    e.preventDefault(); setError("");
    try { await http.post("/api/auth/2fa/disable", { password, code }); await refresh(); close(); } catch (err) { setError(errMsg(err)); }
  }
  async function regenerate(e: React.FormEvent) {
    e.preventDefault(); setError("");
    try { setNewCodes((await http.post("/api/auth/2fa/recovery-codes", { code })).data.recovery_codes); } catch (err) { setError(errMsg(err)); }
  }
  return (
    <section className="card space-y-3 p-6">
      <h2 className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-slate-400" /> Two-factor sign-in</h2>
      <p className="text-sm text-slate-500">{user!.totp_enabled
        ? "On: signing in needs your password and a code from your authenticator app."
        : "Protect your account with a code from an authenticator app on your phone, in addition to your password."}</p>
      <div className="flex flex-wrap gap-2">
        {user!.totp_enabled ? <>
          <button className="btn" onClick={() => setMode("codes")}>New recovery codes</button>
          <button className="btn text-red-600" onClick={() => setMode("disable")}><ShieldOff className="h-4 w-4" /> Turn off</button>
        </> : <button className="btn btn-primary" onClick={() => setMode("setup")}><ShieldCheck className="h-4 w-4" /> Turn on</button>}
      </div>
      {mode === "setup" && <Modal title="Turn on two-factor sign-in" onClose={close} wide><TwoFactorSetupPage onDone={close} /></Modal>}
      {mode === "disable" && (
        <Modal title="Turn off two-factor sign-in" onClose={close}>
          <form onSubmit={disable} className="space-y-3"><ErrorBanner message={error} />
            <Field label="Password"><input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            <Field label="Code from the app (or a recovery code)"><input className="input font-mono" required value={code} onChange={(e) => setCode(e.target.value)} /></Field>
            <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={close}>Cancel</button><button className="btn btn-danger">Turn off</button></div>
          </form>
        </Modal>
      )}
      {mode === "codes" && (
        <Modal title="New recovery codes" onClose={close}>
          {newCodes ? <>
            <p className="text-sm text-slate-600">Your old codes no longer work. Save these - each works once.</p>
            <ul className="mt-3 grid grid-cols-2 gap-2 rounded-2xl bg-slate-50 p-4 font-mono text-sm">{newCodes.map((c) => <li key={c} className="select-all">{c}</li>)}</ul>
            <div className="mt-4 flex justify-end"><button className="btn btn-primary" onClick={close}>Done</button></div>
          </> : (
            <form onSubmit={regenerate} className="space-y-3"><ErrorBanner message={error} />
              <Field label="Code from the app"><input className="input font-mono" inputMode="numeric" required value={code} onChange={(e) => setCode(e.target.value)} /></Field>
              <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={close}>Cancel</button><button className="btn btn-primary">Create new codes</button></div>
            </form>
          )}
        </Modal>
      )}
    </section>
  );
}

const NOTIFY_TEXT: Record<string, [string, string]> = {
  low_stock: ["Low stock", "An item drops below its minimum quantity"],
  expiring: ["Expiring batches", "Stock that expires within the warning period"],
  pending_review: ["Recognitions to confirm", "AI counts waiting for confirmation"],
  security: ["Security alerts", "Repeated failed sign-ins on an account (administrators)"],
};
const CHOICE_TEXT: Record<string, string> = { immediate: "Right away", daily: "Daily summary", off: "Off", on: "On" };

/** Which e-mails this user gets. */
function NotificationsCard() {
  const { isAdmin } = useAuth();
  const [data, setData] = useState<{ choices: Record<string, string[]>; values: Record<string, string>; email_configured: boolean } | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { http.get("/api/auth/me/notifications").then((r) => setData(r.data)).catch(() => {}); }, []);
  async function set(key: string, value: string) {
    if (!data) return;
    setData({ ...data, values: { ...data.values, [key]: value } }); setSaved(false);
    try { const r = await http.put("/api/auth/me/notifications", { [key]: value }); setData((d) => d && { ...d, values: r.data.values }); setSaved(true); } catch { /* the toggle shows the old value on reload */ }
  }
  if (!data) return null;
  return (
    <section className="card space-y-4 p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2"><Bell className="h-4 w-4 text-slate-400" /> E-mail notifications</h2>
        {saved && <span className="anim-fade flex items-center gap-1 text-sm text-emerald-700"><Check className="h-4 w-4" />Saved</span>}
      </div>
      {!data.email_configured && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">No mail server is configured yet, so e-mails are kept in the platform owner's outbox instead of being sent.</p>}
      <ul className="divide-y divide-slate-100">
        {Object.entries(data.choices).filter(([k]) => k !== "security" || isAdmin).map(([k, opts]) => (
          <li key={k} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <span className="text-sm"><span className="font-medium text-slate-800">{NOTIFY_TEXT[k]?.[0] ?? k}</span><span className="block text-xs text-slate-500">{NOTIFY_TEXT[k]?.[1]}</span></span>
            <div className="inline-flex rounded-full bg-slate-100 p-1 text-xs" role="radiogroup" aria-label={NOTIFY_TEXT[k]?.[0]}>
              {opts.map((o) => (
                <button key={o} role="radio" aria-checked={data.values[k] === o} onClick={() => set(k, o)}
                        className={`rounded-full px-3 py-1.5 font-medium transition ${data.values[k] === o ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>{CHOICE_TEXT[o] ?? o}</button>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
