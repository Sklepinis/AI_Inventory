import { AlertTriangle, ArrowRight, BarChart3, Boxes, Coins, LayoutGrid, ScanSearch, Truck, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBanner, PageHeader, Spinner } from "../components/ui";
import { errMsg, fmtDate, http } from "../services/api";
import { Report } from "../types";

export const REPORT_ICON: Record<string, typeof Boxes> = {
  inventory: Boxes, sales: Coins, movements: Truck, low_stock: AlertTriangle, recognition: ScanSearch, team: Users,
};

export default function ReportsPage() {
  const [reports, setReports] = useState<Report[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { http.get("/api/reports").then((r) => setReports(r.data)).catch((e) => setError(errMsg(e))); }, []);

  return (
    <>
      <PageHeader title="Reports" subtitle="Six reports built from widgets - open one to filter it, customise its widgets or export it" />
      <ErrorBanner message={error} />
      {!reports && !error && <Spinner label="Loading…" />}
      {reports && !reports.length && <p className="text-sm text-slate-500">Your access role does not include any report.</p>}
      <div className="stagger grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {reports?.map((r) => {
          const Icon = REPORT_ICON[r.key] ?? BarChart3;
          const kinds = new Set(r.config.widgets.map((w) => w.type));
          return (
            <Link key={r.key} to={`/reports/${r.key}`} className="card card-hover group flex flex-col p-5">
              <div className="flex items-start justify-between">
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-brand-50 text-brand-600"><Icon className="h-5 w-5" /></span>
                <ArrowRight className="h-5 w-5 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600" />
              </div>
              <h2 className="mt-4">{r.name}</h2>
              <p className="mt-1 flex-1 text-sm text-slate-500">{r.description}</p>
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
                <span className="pill bg-slate-100 text-slate-600"><LayoutGrid className="h-3.5 w-3.5" /> {r.config.widgets.length} widgets</span>
                <span className="pill bg-slate-100 text-slate-600">{[...kinds].join(" · ")}</span>
                <span className="ml-auto">Last {r.config.days} days · edited {fmtDate(r.updated_at)}</span>
              </div>
            </Link>
          );
        })}
      </div>
    </>
  );
}
