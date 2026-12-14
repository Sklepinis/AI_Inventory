import { CheckCircle2, ChevronDown, CircleAlert, GraduationCap, Inbox, Paperclip, Send, ShieldCheck, Terminal } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { Switch } from "../components/controls";
import { ErrorBanner, Field, PageHeader } from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { fmtDate } from "../services/api";
import { errMsg, http } from "../services/api";

interface ModelState { model_weights: string; active: string; loaded: boolean; error: string | null }
interface Learning {
  organizations: { id: number; name: string; images: number; boxes: number; corrected: number; taught: number; classes: number }[];
  classes: { name: string; boxes: number; images: number; organizations: number }[];
  target: number; minimum: number; command: string;
}

/** Platform owner: the AI model is shared by every organization. */
export default function PlatformSettingsPage() {
  const [m, setM] = useState<ModelState | null>(null);
  const [weights, setWeights] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [learn, setLearn] = useState<Learning | null>(null);
  useEffect(() => { http.get("/api/platform/training").then((r) => setLearn(r.data)).catch(() => {}); }, []);
  const apply = (d: ModelState) => { setM(d); setWeights(d.model_weights); };
  useEffect(() => { http.get("/api/platform/model").then((r) => apply(r.data)).catch((e) => setError(errMsg(e))); }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault(); setError(""); setSaved(false);
    try { apply((await http.put("/api/platform/model", { model_weights: weights.trim() })).data); setSaved(true); }
    catch (err) { setError(errMsg(err)); }
  }

  return (
    <>
      <PageHeader title="Platform settings" subtitle="Settings shared by every organization" />
      <ErrorBanner message={error} />
      <div className="grid gap-6 lg:grid-cols-2">
        <form onSubmit={save} className="card space-y-4 p-5">
          <h2>AI model</h2>
          <p className="text-sm text-slate-500">All organizations use this model. Each organization sets its own confidence threshold and filters in its own Settings.</p>
          <Field label="Model weights file">
            <input className="input" value={weights} onChange={(e) => setWeights(e.target.value)} placeholder="yolo11m.pt or ./models/general-everyday.pt" />
          </Field>
          <div className="flex items-center gap-3"><button className="btn btn-primary">Save</button>{saved && <span className="text-sm text-emerald-700">Saved</span>}</div>
        </form>
        {m && (
          <div className="card space-y-3 p-5">
            <h2>Status</h2>
            <div className={`flex items-start gap-2 rounded-lg px-3 py-2 text-sm ${m.error ? "bg-red-50 text-red-800" : m.loaded ? "bg-emerald-50 text-emerald-900" : "bg-slate-100 text-slate-700"}`}>
              {m.error ? <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
              <span>{m.error ?? (m.loaded ? "The model is loaded and ready." : "The model will be loaded on the next recognition.")}</span>
            </div>
            <dl className="grid grid-cols-2 gap-2 text-sm"><dt className="text-slate-500">Active weights</dt><dd className="font-medium">{m.active}</dd></dl>
          </div>
        )}
      </div>

      <SecurityPanel />
      <EmailPanel />

      {learn && (
        <section className="card mt-6 p-5">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl text-white" style={{ background: "var(--hero)" }}><GraduationCap className="h-5 w-5" /></span>
            <div>
              <h2>Learning from your organizations</h2>
              <p className="mt-1 text-sm text-slate-500">Every recognition a user confirms (with their corrections) and every "Teach the AI" photo is a labelled example.
                Training on them makes the shared model better at exactly the items your organizations stock.</p>
            </div>
          </div>
          <div className="mt-5 grid gap-6 lg:grid-cols-2">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="table-head"><tr><th className="th">Organization</th><th className="th text-right">Photos</th><th className="th text-right">Corrections</th><th className="th text-right">Taught</th></tr></thead>
                <tbody className="divide-y divide-slate-100/80">
                  {learn.organizations.map((o) => (
                    <tr key={o.id}><td className="td font-medium">{o.name}</td><td className="td text-right tabular-nums">{o.images}</td>
                      <td className="td text-right tabular-nums">{o.corrected}</td><td className="td text-right tabular-nums">{o.taught}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <div className="mb-2 text-sm font-semibold text-slate-700">Examples per class <span className="font-normal text-slate-400">(aim for {learn.target}+)</span></div>
              {learn.classes.length ? (
                <ul className="space-y-2.5">
                  {learn.classes.slice(0, 10).map((c) => (
                    <li key={c.name}>
                      <div className="mb-1 flex justify-between text-sm"><span className="text-slate-700">{c.name}</span><span className="tabular-nums text-slate-500">{c.boxes} / {learn.target}</span></div>
                      <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="bar-grow h-full rounded-full"
                        style={{ width: `${Math.min(100, (c.boxes / learn.target) * 100)}%`, background: c.boxes >= learn.target ? "#10b981" : c.boxes >= learn.minimum ? "linear-gradient(90deg,#f7914a,#ef5b78)" : "rgb(var(--s400))" }} /></div>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-slate-500">Nothing yet - confirmed recognitions and taught items appear here.</p>}
            </div>
          </div>
          <div className="mt-5 rounded-2xl bg-slate-900 p-4 text-sm" style={{ color: "rgb(var(--surface))" }}>
            <div className="mb-1 flex items-center gap-2 font-semibold"><Terminal className="h-4 w-4" /> Train on the server (GPU recommended), in the backend folder:</div>
            <code className="block select-all font-mono text-xs opacity-90">{learn.command}</code>
            <p className="mt-2 text-xs opacity-70">It installs models/learned.pt - then set it above as the model weights file (Docker: /srv/models/learned.pt).</p>
          </div>
        </section>
      )}
    </>
  );
}

/** Two-factor sign-in policy for administrators. */
function SecurityPanel() {
  const { user } = useAuth();
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { http.get("/api/platform/security").then((r) => setOn(r.data.require_admin_2fa)).catch(() => {}); }, []);
  async function set(v: boolean) {
    setError("");
    try { setOn((await http.put("/api/platform/security", { require_admin_2fa: v })).data.require_admin_2fa); } catch (e) { setError(errMsg(e)); }
  }
  if (on === null) return null;
  return (
    <section className="card mt-6 space-y-3 p-5">
      <h2 className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-slate-400" /> Security</h2>
      <ErrorBanner message={error} onClose={() => setError("")} />
      <Switch checked={on} onChange={set} label="Require two-factor sign-in for administrators"
              hint={`Administrators (and you) must use an authenticator app; until they set it up they only see the setup screen.${user?.totp_enabled ? "" : " Turn it on for your own account first (your profile)."}`} />
    </section>
  );
}

interface Mail { id: number; to: string; subject: string; kind: string; status: string; error: string | null; organization: string | null; created_at: string; body: string; attachment_name: string | null }

/** Every e-mail the platform sent - or kept, when no mail server is configured. */
function EmailPanel() {
  const [data, setData] = useState<{ configured: boolean; messages: Mail[] } | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const load = () => http.get("/api/platform/emails").then((r) => setData(r.data)).catch(() => {});
  useEffect(() => { load(); }, []);
  async function test(e: React.FormEvent) {
    e.preventDefault(); setNote("");
    try { const r = await http.post("/api/platform/emails/test", { to }); setNote(r.data.configured ? (r.data.sent ? "Sent." : "Queued - see the status below.") : "Kept in the outbox (no mail server configured)."); load(); }
    catch (err) { setNote(errMsg(err)); }
  }
  if (!data) return null;
  const tone: Record<string, string> = { sent: "bg-emerald-50 text-emerald-700", stored: "bg-slate-100 text-slate-600", queued: "bg-amber-50 text-amber-800", failed: "bg-red-50 text-red-700" };
  return (
    <section className="card mt-6 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2"><Inbox className="h-4 w-4 text-slate-400" /> E-mail</h2>
          <p className="mt-1 text-sm text-slate-500">{data.configured
            ? "A mail server is configured: password resets, alerts and scheduled reports are sent."
            : "No mail server yet (SMTP_HOST in .env). E-mails are kept here instead, so nothing is lost - e.g. password reset links can be passed on by hand."}</p>
        </div>
        <form onSubmit={test} className="flex gap-2">
          <input className="input !py-2" type="email" required placeholder="you@example.com" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Test e-mail address" />
          <button className="btn shrink-0"><Send className="h-4 w-4" /> Test</button>
        </form>
      </div>
      {note && <p className="mt-2 text-sm text-slate-600">{note}</p>}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="table-head"><tr><th className="th">When</th><th className="th">To</th><th className="th">Subject</th><th className="th">Kind</th><th className="th">Status</th><th className="th" /></tr></thead>
          <tbody className="divide-y divide-slate-100/80">
            {data.messages.map((m) => <Fragment key={m.id}>
              <tr className="cursor-pointer hover:bg-slate-50/70" onClick={() => setOpen(open === m.id ? null : m.id)}>
                <td className="td whitespace-nowrap text-slate-500">{fmtDate(m.created_at)}</td>
                <td className="td">{m.to}{m.organization && <span className="block text-xs text-slate-400">{m.organization}</span>}</td>
                <td className="td max-w-[320px] truncate">{m.attachment_name && <Paperclip className="mr-1 inline h-3.5 w-3.5 text-slate-400" />}{m.subject}</td>
                <td className="td text-slate-500">{m.kind.replace("_", " ")}</td>
                <td className="td"><span className={`pill ${tone[m.status] ?? ""}`}>{m.status}</span></td>
                <td className="td"><ChevronDown className={`h-4 w-4 text-slate-400 transition ${open === m.id ? "rotate-180" : ""}`} /></td>
              </tr>
              {open === m.id && <tr className="anim-fade"><td colSpan={6} className="bg-slate-50/60 px-4 py-3">
                {m.error && <p className="mb-2 text-xs text-red-700">{m.error}</p>}
                <pre className="whitespace-pre-wrap break-words font-sans text-xs text-slate-700">{m.body}</pre>
              </td></tr>}
            </Fragment>)}
          </tbody>
        </table>
        {!data.messages.length && <p className="py-6 text-center text-sm text-slate-500">No e-mails yet.</p>}
      </div>
    </section>
  );
}
