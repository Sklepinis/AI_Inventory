import { Copy, Download, LogOut, ShieldCheck, Smartphone } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { ErrorBanner } from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { errMsg, http } from "../services/api";

/** Turning on two-factor sign-in: scan the QR code, confirm a code, save the recovery codes.
 *  forced: shown instead of the app to an administrator who must set it up first. */
export default function TwoFactorSetupPage({ forced = false, onDone }: { forced?: boolean; onDone?: () => void }) {
  const { refresh, logout } = useAuth();
  const [secret, setSecret] = useState("");
  const [qr, setQr] = useState("");
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    http.post("/api/auth/2fa/setup").then(async (r) => {
      setSecret(r.data.secret);
      setQr(await QRCode.toDataURL(r.data.uri, { margin: 1, width: 220 }));
    }).catch((e) => setError(errMsg(e)));
  }, []);

  async function enable(e: React.FormEvent) {
    e.preventDefault(); setError("");
    try { setCodes((await http.post("/api/auth/2fa/enable", { code: code.trim() })).data.recovery_codes); }
    catch (err) { setError(errMsg(err)); setCode(""); }
  }
  const save = () => {
    const blob = new Blob([`AI Inventory recovery codes\nEach code works once.\n\n${codes!.join("\n")}\n`], { type: "text/plain" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "ai-inventory-recovery-codes.txt" });
    a.click(); URL.revokeObjectURL(a.href);
  };
  const finish = async () => { await refresh(); onDone?.(); };

  const body = codes ? (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" />
        Two-factor sign-in is on. Save these recovery codes somewhere safe - each one signs you in once if you lose your phone. They are shown only now.</div>
      <ul className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-50 p-4 font-mono text-sm">{codes.map((c) => <li key={c} className="select-all">{c}</li>)}</ul>
      <div className="flex flex-wrap gap-2">
        <button className="btn" onClick={() => navigator.clipboard?.writeText(codes.join("\n"))}><Copy className="h-4 w-4" /> Copy</button>
        <button className="btn" onClick={save}><Download className="h-4 w-4" /> Download</button>
        <button className="btn btn-primary ml-auto" onClick={finish}>I saved them - continue</button>
      </div>
    </div>
  ) : (
    <form onSubmit={enable} className="space-y-4">
      <ol className="space-y-1.5 text-sm text-slate-600">
        <li><b>1.</b> Open an authenticator app (Google or Microsoft Authenticator, 1Password, Authy…).</li>
        <li><b>2.</b> Scan this QR code - or type the key by hand.</li>
        <li><b>3.</b> Enter the 6-digit code it shows.</li>
      </ol>
      <div className="flex flex-wrap items-center gap-5">
        <div className="grid h-[200px] w-[200px] place-items-center rounded-2xl bg-white p-2 ring-1 ring-slate-200">{qr ? <img src={qr} alt="QR code for your authenticator app" className="h-full w-full" /> : <span className="skeleton h-full w-full" />}</div>
        <div className="min-w-0 flex-1 space-y-2">
          <span className="label">Key (if you cannot scan)</span>
          <code className="block break-all rounded-xl bg-slate-50 px-3 py-2 font-mono text-xs select-all">{secret.replace(/(.{4})/g, "$1 ").trim()}</code>
          <input className="input text-center font-mono text-xl tracking-[0.35em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
                 placeholder="123456" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} aria-label="Code from the app" />
          <button className="btn btn-primary w-full" disabled={code.length !== 6}><ShieldCheck className="h-4 w-4" /> Turn on</button>
        </div>
      </div>
    </form>
  );

  if (!forced) return <><ErrorBanner message={error} />{body}</>;
  return (
    <main className="grid min-h-screen place-items-center p-6">
      <div className="card anim-zoom w-full max-w-xl space-y-5 p-8">
        <span className="grid h-12 w-12 place-items-center rounded-2xl text-white" style={{ background: "var(--hero)" }}><Smartphone className="h-6 w-6" /></span>
        <div><h1>Set up two-factor sign-in</h1><p className="mt-1 text-sm text-slate-500">Your platform requires two-factor sign-in for administrators. It takes a minute.</p></div>
        <ErrorBanner message={error} />
        {body}
        <button className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800" onClick={logout}><LogOut className="h-4 w-4" /> Sign out</button>
      </div>
    </main>
  );
}
