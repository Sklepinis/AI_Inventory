import { Smartphone, Wifi } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { Modal } from "./ui";

interface Lan { urls: string[]; name: string; updated: string }

/** "Open on phone": the PC's address on the local network as a QR code (same data, same Wi-Fi). */
export default function PhoneAccess({ onClose }: { onClose: () => void }) {
  const [lan, setLan] = useState<Lan | null | "none">(null);
  const [qr, setQr] = useState("");
  useEffect(() => {
    fetch("/lan.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject())).then(async (d: Lan) => {
      setLan(d);
      if (d.urls[0]) setQr(await QRCode.toDataURL(d.urls[0], { margin: 1, width: 240 }));
    }).catch(() => setLan("none"));
  }, []);

  return (
    <Modal title="Open on your phone" onClose={onClose}>
      {lan === null ? <div className="skeleton h-60" /> : lan === "none" || !lan.urls.length ? (
        <p className="text-sm text-slate-600">
          {lan === "none"
            ? <>Phone access works with the main app: open <a className="font-medium text-brand-700 underline" href="https://localhost">https://localhost</a> (started by start.bat) and choose this again.</>
            : <>This PC has no Wi-Fi or network address right now. Connect it to Wi-Fi (or your phone's hotspot) and run start.bat again.</>}
        </p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
            <div className="grid h-[200px] w-[200px] shrink-0 place-items-center rounded-2xl bg-white p-2 ring-1 ring-slate-200">
              {qr ? <img src={qr} alt={`QR code for ${lan.urls[0]}`} className="h-full w-full" /> : <span className="skeleton h-full w-full" />}
            </div>
            <div className="min-w-0 space-y-2 text-sm">
              <p className="flex items-center gap-2 font-semibold text-slate-800"><Wifi className="h-4 w-4" /> Same Wi-Fi as this PC</p>
              <p className="text-slate-600">Scan the code with the phone camera, or type:</p>
              {lan.urls.map((u) => <code key={u} className="block select-all rounded-xl bg-slate-50 px-3 py-2 font-mono text-sm">{u}</code>)}
              <p className="text-xs text-slate-400">The phone sees exactly the same data as this PC. Keep the PC on and Docker running.</p>
            </div>
          </div>
          <details className="rounded-2xl border border-slate-200 p-3 text-sm">
            <summary className="flex cursor-pointer items-center gap-2 font-medium text-slate-800"><Smartphone className="h-4 w-4" /> First time on this phone: trust the certificate</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-slate-600">
              <li>On the phone open <code className="font-mono">{lan.urls[0]}/ca.crt</code> and allow the download.</li>
              <li><b>iPhone:</b> Settings → <i>Profile Downloaded</i> → Install. Then Settings → General → About → Certificate Trust Settings → turn on <i>DI Inventorius Local CA</i>.</li>
              <li><b>Android:</b> Settings → Security → Encryption &amp; credentials → Install a certificate → CA certificate → choose the file.</li>
              <li>Open the address again - no warning, and the camera works.</li>
            </ol>
            <p className="mt-2 text-xs text-slate-400">Done once per phone. When the PC gets a new address, start.bat renews the certificate automatically; the phone keeps trusting it.</p>
          </details>
          <p className="text-xs text-slate-400">Not loading? Windows Firewall must allow the app on private networks (see README → Phone on the same Wi-Fi).</p>
        </div>
      )}
    </Modal>
  );
}
