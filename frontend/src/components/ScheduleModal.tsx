import { CalendarClock, Mail, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../hooks/useAuth";
import { errMsg, fmtDate, http } from "../services/api";
import { ReportSchedule } from "../types";
import { ErrorBanner, Field, Modal } from "./ui";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const describe = (s: Pick<ReportSchedule, "frequency" | "weekday" | "day_of_month" | "hour">) =>
  `${s.frequency === "daily" ? "Every day" : s.frequency === "weekly" ? `Every ${DAYS[s.weekday]}` : `Monthly on day ${s.day_of_month}`} at ${String(s.hour).padStart(2, "0")}:00 UTC`;

/** "E-mail me this report every Monday": the report's numbers in the e-mail and the full export attached. */
export default function ScheduleModal({ reportKey, reportName, onClose }: { reportKey: string; reportName: string; onClose: () => void }) {
  const { user } = useAuth();
  const [list, setList] = useState<ReportSchedule[]>([]);
  const [f, setF] = useState({ frequency: "weekly" as ReportSchedule["frequency"], weekday: 0, day_of_month: 1, hour: 7, format: "xlsx" as "xlsx" | "csv", days: 7 });
  const [error, setError] = useState("");
  const load = useCallback(() => http.get(`/api/reports/${reportKey}/schedules`).then((r) => setList(r.data)).catch((e) => setError(errMsg(e))), [reportKey]);
  useEffect(() => { load(); }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault(); setError("");
    try { await http.post(`/api/reports/${reportKey}/schedules`, f); load(); } catch (err) { setError(errMsg(err)); }
  }
  const remove = async (id: number) => { try { await http.delete(`/api/reports/${reportKey}/schedules/${id}`); load(); } catch (err) { setError(errMsg(err)); } };
  const toggle = async (s: ReportSchedule) => {
    try { await http.put(`/api/reports/${reportKey}/schedules/${s.id}`, { ...s, active: !s.active }); load(); } catch (err) { setError(errMsg(err)); }
  };

  return (
    <Modal title={`E-mail "${reportName}"`} onClose={onClose} wide>
      <ErrorBanner message={error} onClose={() => setError("")} />
      <p className="mb-4 flex items-center gap-2 text-sm text-slate-500"><Mail className="h-4 w-4" /> Sent to {user?.email}: the headline numbers in the e-mail, the whole report attached as a file.</p>
      {list.length > 0 && (
        <ul className="mb-5 space-y-2">
          {list.map((s) => (
            <li key={s.id} className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 px-4 py-3 text-sm ${s.active ? "" : "opacity-60"}`}>
              <span className="flex items-center gap-2"><CalendarClock className="h-4 w-4 text-slate-400" /><b>{describe(s)}</b>
                <span className="text-slate-500">· last {s.days} days · {s.format.toUpperCase()}</span></span>
              <span className="flex items-center gap-2 text-xs text-slate-400">
                {s.last_sent_at ? `last sent ${fmtDate(s.last_sent_at)}` : "not sent yet"}
                <button className="btn !px-2.5 !py-1 text-xs" onClick={() => toggle(s)}>{s.active ? "Pause" : "Resume"}</button>
                <button className="btn btn-ghost !p-1.5 text-red-600" onClick={() => remove(s.id)} aria-label="Delete schedule"><Trash2 className="h-4 w-4" /></button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="grid gap-3 rounded-2xl bg-slate-50 p-4 sm:grid-cols-3">
        <Field label="How often"><select className="input" value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value as ReportSchedule["frequency"] })}>
          <option value="daily">Every day</option><option value="weekly">Every week</option><option value="monthly">Every month</option></select></Field>
        {f.frequency === "weekly" && <Field label="On"><select className="input" value={f.weekday} onChange={(e) => setF({ ...f, weekday: Number(e.target.value) })}>
          {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></Field>}
        {f.frequency === "monthly" && <Field label="On day"><select className="input" value={f.day_of_month} onChange={(e) => setF({ ...f, day_of_month: Number(e.target.value) })}>
          {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}</select></Field>}
        <Field label="At (UTC)"><select className="input" value={f.hour} onChange={(e) => setF({ ...f, hour: Number(e.target.value) })}>
          {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}</select></Field>
        <Field label="Covering"><select className="input" value={f.days} onChange={(e) => setF({ ...f, days: Number(e.target.value) })}>
          <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={365}>Last year</option></select></Field>
        <Field label="Attachment"><select className="input" value={f.format} onChange={(e) => setF({ ...f, format: e.target.value as "xlsx" | "csv" })}>
          <option value="xlsx">Excel</option><option value="csv">CSV</option></select></Field>
        <div className="flex items-end"><button className="btn btn-primary w-full"><CalendarClock className="h-4 w-4" /> Add schedule</button></div>
      </form>
    </Modal>
  );
}
