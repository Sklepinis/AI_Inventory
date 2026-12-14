import { CheckCircle2, KeyRound, Loader2 } from "lucide-react";
import { useState } from "react";
import { ErrorBanner, Field } from "../components/ui";
import { errMsg, http } from "../services/api";

/** Opened from the e-mail link: /reset-password?token=... */
export default function ResetPasswordPage() {
  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password !== again) return setError("The two passwords are different.");
    setBusy(true); setError("");
    try { await http.post("/api/auth/reset", { token, password }); setDone(true); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }

  return (
    <main className="grid min-h-screen place-items-center p-6">
      <form onSubmit={submit} className="card anim-zoom w-full max-w-md space-y-5 p-8">
        <span className="grid h-12 w-12 place-items-center rounded-2xl text-white" style={{ background: "var(--hero)" }}>
          {done ? <CheckCircle2 className="h-6 w-6" /> : <KeyRound className="h-6 w-6" />}</span>
        {done ? <>
          <div><h1>Password changed</h1><p className="mt-1 text-sm text-slate-500">You have been signed out on every device. Sign in with your new password.</p></div>
          <a href="/" className="btn btn-primary w-full !py-2.5">Go to sign in</a>
        </> : <>
          <div><h1>Choose a new password</h1><p className="mt-1 text-sm text-slate-500">At least 8 characters.</p></div>
          <ErrorBanner message={error} />
          {!token && <ErrorBanner message="This link is incomplete - open it from the e-mail again." />}
          <Field label="New password"><input className="input" type="password" autoComplete="new-password" minLength={8} required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Field label="New password again"><input className="input" type="password" autoComplete="new-password" minLength={8} required value={again} onChange={(e) => setAgain(e.target.value)} /></Field>
          <button className="btn btn-primary w-full !py-2.5" disabled={busy || !token}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Save new password</button>
          <a href="/" className="block text-center text-sm text-slate-500 hover:text-slate-800">Back to sign in</a>
        </>}
      </form>
    </main>
  );
}
