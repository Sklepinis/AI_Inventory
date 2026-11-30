import { Camera, Check, KeyRound, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import Avatar from "../components/Avatar";
import { ErrorBanner, Field, PageHeader } from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { errMsg, fmtDate, http } from "../services/api";

export default function ProfilePage() {
  const { user, setUser } = useAuth();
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
      await http.post("/api/auth/me/password", { current_password: cur, new_password: pw });
      setCur(""); setPw(""); setPw2(""); setPwMsg("Password changed");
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
          <span className={`pill mt-3 ${user!.role === "admin" ? "bg-brand-50 text-brand-700" : "bg-slate-100 text-slate-600"}`}>{user!.role === "admin" ? "Administrator" : "User"}</span>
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
        </div>
      </div>
    </>
  );
}
