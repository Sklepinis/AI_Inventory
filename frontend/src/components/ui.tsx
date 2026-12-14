import { AlertTriangle, Loader2, X } from "lucide-react";
import { ReactNode, useEffect } from "react";
import { createPortal } from "react-dom";
import { OpStatus } from "../types";

export function PageHeader({ title, subtitle, actions }: {
  title: string; subtitle?: string; actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-slate-500">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {label}
    </span>
  );
}

export function ErrorBanner({ message, onClose }: { message: string; onClose?: () => void }) {
  if (!message) return null;
  return (
    <div role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span className="flex-1">{message}</span>
      {onClose && <button onClick={onClose} aria-label="Close"><X className="h-4 w-4" /></button>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-10 text-center text-sm text-slate-500">{children}</div>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className="label">{label}</span>{children}</label>;
}

export function Modal({ title, onClose, children, wide }: {
  title: string; onClose: () => void; children: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  // rendered at the end of <body>: a parent with a blur, transform or animation (the header, a page
  // fading in) would otherwise become the box the overlay is positioned in, instead of the screen
  return createPortal(
    <div className="anim-fade fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-sm sm:items-center sm:p-4"
         onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal aria-label={title}
           className={`anim-zoom card max-h-[92vh] w-full overflow-y-auto rounded-b-none p-6 shadow-pop sm:rounded-b-2xl ${wide ? "max-w-4xl" : "max-w-lg"}`}>
        <div className="mb-4 flex items-center justify-between">
          <h2>{title}</h2>
          <button className="btn btn-ghost !p-1" onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

const STATUS: Record<OpStatus, [string, string, string]> = {
  PROCESSING: ["Processing", "bg-sky-50 text-sky-800", "bg-sky-500 animate-pulse"],
  PENDING_REVIEW: ["Awaiting confirmation", "bg-amber-50 text-amber-800", "bg-amber-500"],
  CONFIRMED: ["Confirmed", "bg-emerald-50 text-emerald-800", "bg-emerald-500"],
  REJECTED: ["Rejected", "bg-slate-100 text-slate-600", "bg-slate-400"],
  FAILED: ["Failed", "bg-red-50 text-red-700", "bg-red-500"],
};
export const STATUS_COLOR: Record<OpStatus, string> = {
  PROCESSING: "#0ea5e9", PENDING_REVIEW: "#f59e0b", CONFIRMED: "#10b981", REJECTED: "#94a3b8", FAILED: "#ef4444",
};
export const statusLabel = (s: OpStatus) => STATUS[s][0];
export function StatusBadge({ status }: { status: OpStatus }) {
  const [text, cls, dot] = STATUS[status];
  return <span className={`pill ${cls}`}><i className={`h-1.5 w-1.5 rounded-full ${dot}`} />{text}</span>;
}

export const SOURCE_LABEL = { upload: "Upload", camera: "Camera", monitor: "Monitoring" } as const;

export function Pager({ page, pages, total, onPage }: {
  page: number; pages: number; total: number; onPage: (p: number) => void;
}) {
  return (
    <div className="flex items-center justify-between border-t border-slate-200 px-3 py-2 text-sm text-slate-600">
      <span>Total: {total}</span>
      <div className="flex items-center gap-2">
        <button className="btn" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        <span>{page} / {pages}</span>
        <button className="btn" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </div>
  );
}
