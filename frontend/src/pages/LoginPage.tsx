import { Boxes, Eye, EyeOff, Loader2, LogIn, ScanSearch, ShieldCheck, Smartphone } from "lucide-react";
import { useState } from "react";
import { ErrorBanner } from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { errMsg } from "../services/api";

export default function LoginPage() {
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try { await login(email.trim(), password); } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <aside className="relative m-3 mr-0 hidden overflow-hidden rounded-[2rem] bg-rail p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-28 -top-28 h-[26rem] w-[26rem] rounded-full opacity-60 blur-3xl" style={{ background: "var(--hero)" }} />
        <div className="absolute -bottom-40 -left-24 h-96 w-96 rounded-full opacity-25 blur-3xl" style={{ background: "var(--hero)" }} />
        <div className="relative flex items-center gap-3 text-lg font-semibold">
          <span className="grid h-10 w-10 place-items-center rounded-2xl text-white shadow-[0_10px_24px_-8px_rgb(236_87_120/.9)]" style={{ background: "var(--hero)" }}><Boxes className="h-5 w-5" /></span> AI Inventory
        </div>
        <div className="relative max-w-md">
          <h2 className="text-4xl font-extrabold leading-tight tracking-tight !text-white">Inventory, counted by artificial intelligence.</h2>
          <ul className="mt-8 space-y-4 text-white/85">
            {[[ScanSearch, "Photograph a shelf - objects are counted automatically"], [ShieldCheck, "Nothing changes without your confirmation"], [Smartphone, "Works on computers, tablets and phones"]].map(([Icon, t], i) => {
              const I = Icon as typeof Boxes;
              return <li key={i} className="flex items-center gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/15"><I className="h-[18px] w-[18px]" /></span>{t as string}</li>;
            })}
          </ul>
        </div>
        <p className="relative text-sm text-white/60">© AI-based Inventory Management System</p>
      </aside>

      <main className="grid place-items-center p-6">
        <form onSubmit={submit} className="card w-full max-w-md space-y-5 p-8">
          <div className="lg:hidden flex items-center gap-2 font-semibold text-slate-900"><span className="grid h-9 w-9 place-items-center rounded-xl text-white" style={{ background: "var(--hero)" }}><Boxes className="h-[18px] w-[18px]" /></span>AI Inventory</div>
          <div><h1>Welcome back</h1><p className="mt-1 text-sm text-slate-500">Sign in to your account</p></div>
          <ErrorBanner message={error} />
          <label className="block"><span className="label">Email</span>
            <input className="input" type="email" autoComplete="username" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" /></label>
          <label className="block"><span className="label">Password</span>
            <div className="relative">
              <input className="input !pr-11" type={show ? "text" : "password"} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
              <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:text-slate-600" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}>
                {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
            </div></label>
          <button className="btn btn-primary w-full !py-2.5" disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />} Sign in
          </button>
          <p className="text-center text-xs text-slate-400">Accounts are created by an administrator.</p>
        </form>
      </main>
    </div>
  );
}
