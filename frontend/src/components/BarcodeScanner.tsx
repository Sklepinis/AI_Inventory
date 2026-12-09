import { BrowserMultiFormatReader, IScannerControls } from "@zxing/browser";
import { Keyboard, ScanLine } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Modal } from "./ui";

/**
 * Reads a barcode or QR code with the camera (EAN, UPC, Code 128, QR ...), or lets the user type it
 * (a USB barcode scanner "types" too). Works in every modern browser, iPhone included; the camera
 * needs HTTPS or localhost.
 */
export default function BarcodeScanner({ title = "Scan a barcode", onResult, onClose }: {
  title?: string; onResult: (code: string) => void; onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  const [manual, setManual] = useState("");
  const [found, setFound] = useState<string | null>(null);
  const done = useRef(false);
  const report = useRef(onResult);  // the latest callback, without restarting the camera
  report.current = onResult;

  useEffect(() => {
    let controls: IScannerControls | null = null;
    let cancelled = false;
    const reader = new BrowserMultiFormatReader();
    reader.decodeFromConstraints({ video: { facingMode: "environment" } }, video.current!, (result) => {
      if (!result || done.current) return;
      done.current = true;
      const code = result.getText().trim();
      setFound(code);
      try { navigator.vibrate?.(60); } catch { /* not supported */ }
      setTimeout(() => report.current(code), 350); // a short "found it" moment
    }).then((c) => { if (cancelled) c.stop(); else controls = c; })
      .catch(() => setError("The camera is not available - type the code instead (a USB barcode scanner works too)."));
    return () => { cancelled = true; controls?.stop(); };
  }, []);

  return (
    <Modal title={title} onClose={onClose}>
      <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-slate-900">
        <video ref={video} className="h-full w-full object-cover" muted playsInline />
        {/* aiming frame with a moving scan line */}
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className={`relative h-1/2 w-3/4 rounded-2xl border-2 transition-colors duration-300 ${found ? "border-emerald-400" : "border-white/80"}`}>
            {!found && <span className="scan-line absolute inset-x-3 h-0.5 rounded-full" style={{ background: "rgb(var(--accent))", boxShadow: "0 0 12px rgb(var(--accent))" }} />}
          </div>
        </div>
        {found && <div className="anim-pop absolute inset-x-0 bottom-3 mx-auto w-fit rounded-full bg-emerald-500 px-4 py-1.5 text-sm font-semibold text-white">{found}</div>}
      </div>
      {error ? <p className="mt-3 text-sm text-amber-700">{error}</p>
        : <p className="mt-3 flex items-center gap-2 text-sm text-slate-500"><ScanLine className="h-4 w-4" /> Hold the code inside the frame.</p>}
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (manual.trim()) onResult(manual.trim()); }}>
        <div className="relative flex-1">
          <Keyboard className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className="input !pl-10" placeholder="…or type / scan the code here" value={manual} onChange={(e) => setManual(e.target.value)} autoFocus={!!error} aria-label="Barcode" />
        </div>
        <button className="btn btn-primary" disabled={!manual.trim()}>Use</button>
      </form>
    </Modal>
  );
}
