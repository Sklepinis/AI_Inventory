import { Camera, Flashlight, FlashlightOff, ImageUp, Keyboard, ScanLine, SwitchCamera } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { decodeFile, Found, getDetector, TWO_D } from "../lib/barcode";
import { Modal } from "./ui";

type Caps = { torch?: boolean; zoom?: { min: number; max: number; step: number } };
type Track = Omit<MediaStreamTrack, "getCapabilities"> & { getCapabilities?: () => Caps };

function beep() {
  try {
    const ctx = new AudioContext(), o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 1100; g.gain.value = 0.08; o.connect(g).connect(ctx.destination);
    o.start(); o.stop(ctx.currentTime + 0.09); o.onended = () => ctx.close();
  } catch { /* no audio */ }
}

/**
 * Reads barcodes and QR codes (UPC, EAN, Code 128/39, ITF, QR, Data Matrix ...) with the camera, from a photo,
 * or typed / from a USB scanner. Live: high resolution, continuous focus, torch and zoom where the device
 * supports them, and the code is outlined when seen. 1D codes are accepted after two identical reads.
 */
export default function BarcodeScanner({ title = "Scan a barcode", onResult, onClose }: {
  title?: string; onResult: (code: string) => void; onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  const [hint, setHint] = useState("");
  const [manual, setManual] = useState("");
  const [found, setFound] = useState<string | null>(null);
  const [box, setBox] = useState<string | null>(null); // SVG points of the code in view
  const [cams, setCams] = useState<MediaDeviceInfo[]>([]);
  const [camId, setCamId] = useState<string | undefined>();
  const [torch, setTorch] = useState<boolean | null>(null); // null = not supported
  const [zoom, setZoom] = useState<{ min: number; max: number; step: number; value: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const report = useRef(onResult); // the latest callback, without restarting the camera
  report.current = onResult;
  const done = useRef(false);
  const track = useRef<Track | null>(null);
  const photo = useRef<HTMLInputElement>(null);

  const accept = (code: string) => {
    if (done.current) return;
    done.current = true;
    setFound(code);
    beep();
    try { navigator.vibrate?.(60); } catch { /* not supported */ }
    setTimeout(() => report.current(code), 350); // a short "found it" moment
  };

  // camera + decoding loop
  useEffect(() => {
    let stream: MediaStream | null = null, stopped = false, timer = 0;
    let last = "", lastAt = 0;
    (async () => {
      try {
        const constraints = {
          video: {
            ...(camId ? { deviceId: { exact: camId } } : { facingMode: { ideal: "environment" } }),
            width: { ideal: 1920 }, height: { ideal: 1080 },
            advanced: [{ focusMode: "continuous" }] as unknown as MediaTrackConstraintSet[],
          },
          audio: false,
        };
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        const t = stream.getVideoTracks()[0] as unknown as Track;
        track.current = t;
        const caps: Caps = t.getCapabilities?.() ?? {};
        setTorch(caps.torch ? false : null);
        setZoom(caps.zoom ? { ...caps.zoom, value: (t.getSettings() as { zoom?: number }).zoom ?? caps.zoom.min } : null);
        navigator.mediaDevices.enumerateDevices().then((d) => setCams(d.filter((x) => x.kind === "videoinput"))).catch(() => {});
        const detector = await getDetector();
        const tick = async () => {
          if (stopped || done.current) return;
          if (v.readyState >= 2 && v.videoWidth) {
            try {
              const codes: Found[] = (await detector.detect(v)).filter((c) => c.rawValue);
              if (codes.length) {
                const c = codes[0];
                setBox(c.cornerPoints.map((p) => `${p.x},${p.y}`).join(" "));
                const now = performance.now();
                // 1D barcodes: accept when the same value is read twice within a second (rules out misreads)
                if (TWO_D.has(c.format) || (c.rawValue === last && now - lastAt < 1000)) accept(c.rawValue.trim());
                last = c.rawValue; lastAt = now;
              } else setBox(null);
            } catch { /* a frame that could not be read */ }
          }
          timer = window.setTimeout(tick, 140);
        };
        tick();
        setTimeout(() => !done.current && !stopped && setHint("Not reading? Move closer so the code fills the frame, keep it sharp and well lit - or scan a photo."), 7000);
      } catch {
        setError("The camera is not available here - scan a photo, or type the code (a USB barcode scanner works too).");
      }
    })();
    return () => { stopped = true; window.clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [camId]);

  async function setTorchOn(on: boolean) {
    try { await track.current?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }); setTorch(on); } catch { setTorch(null); }
  }
  async function setZoomTo(value: number) {
    try { await track.current?.applyConstraints({ advanced: [{ zoom: value } as MediaTrackConstraintSet] }); setZoom((z) => z && { ...z, value }); } catch { /* not supported */ }
  }
  async function fromPhoto(file: File | undefined) {
    if (!file) return;
    setBusy(true); setError("");
    try {
      const codes = await decodeFile(file);
      if (codes.length) accept(codes[0].rawValue.trim());
      else setError("No code found in that photo. Take it closer, straight on, sharp and well lit.");
    } catch { setError("That file could not be read as an image."); } finally { setBusy(false); }
  }
  const nextCam = () => {
    if (cams.length < 2) return;
    const i = cams.findIndex((c) => c.deviceId === (camId ?? track.current?.getSettings().deviceId));
    setCamId(cams[(i + 1) % cams.length].deviceId);
  };
  const vw = video.current?.videoWidth || 1920, vh = video.current?.videoHeight || 1080;

  return (
    <Modal title={title} onClose={onClose}>
      <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-slate-900">
        <video ref={video} className="h-full w-full object-cover" muted playsInline />
        {/* the code the camera sees, outlined (same scaling as the video) */}
        {box && <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${vw} ${vh}`} preserveAspectRatio="xMidYMid slice">
          <polygon points={box} fill="rgb(16 185 129 / .18)" stroke="#10b981" strokeWidth={Math.max(4, vw / 250)} strokeLinejoin="round" />
        </svg>}
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className={`relative h-[45%] w-[80%] rounded-2xl border-2 transition-colors duration-300 ${found ? "border-emerald-400" : "border-white/70"}`}>
            {!found && !error && <span className="scan-line absolute inset-x-3 h-0.5 rounded-full" style={{ background: "rgb(var(--accent))", boxShadow: "0 0 12px rgb(var(--accent))" }} />}
          </div>
        </div>
        {found && <div className="anim-pop absolute inset-x-0 bottom-3 mx-auto w-fit rounded-full bg-emerald-500 px-4 py-1.5 font-mono text-sm font-semibold text-white">{found}</div>}
        <div className="absolute right-2 top-2 flex gap-1.5">
          {torch !== null && <button type="button" onClick={() => setTorchOn(!torch)} aria-label={torch ? "Torch off" : "Torch on"} className="grid h-9 w-9 place-items-center rounded-full bg-black/50 text-white">
            {torch ? <FlashlightOff className="h-4 w-4" /> : <Flashlight className="h-4 w-4" />}</button>}
          {cams.length > 1 && <button type="button" onClick={nextCam} aria-label="Switch camera" className="grid h-9 w-9 place-items-center rounded-full bg-black/50 text-white"><SwitchCamera className="h-4 w-4" /></button>}
        </div>
      </div>
      {zoom && zoom.max > zoom.min && (
        <label className="mt-3 flex items-center gap-3 text-xs text-slate-500">Zoom
          <input type="range" className="slider" min={zoom.min} max={zoom.max} step={zoom.step || 0.1} value={zoom.value}
                 style={{ ["--fill" as string]: `${((zoom.value - zoom.min) / (zoom.max - zoom.min)) * 100}%` }} onChange={(e) => setZoomTo(Number(e.target.value))} />
        </label>
      )}
      {error ? <p className="mt-3 text-sm text-amber-700">{error}</p>
        : <p className="mt-3 flex items-center gap-2 text-sm text-slate-500"><ScanLine className="h-4 w-4 shrink-0" /> {hint || "Hold the code inside the frame - UPC, EAN, Code 128, QR and more."}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <input ref={photo} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { fromPhoto(e.target.files?.[0]); e.target.value = ""; }} />
        <button type="button" className="btn" onClick={() => photo.current?.click()} disabled={busy}>
          {busy ? <Camera className="h-4 w-4 animate-pulse" /> : <ImageUp className="h-4 w-4" />} Scan a photo instead</button>
      </div>
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (manual.trim()) accept(manual.trim()); }}>
        <div className="relative flex-1">
          <Keyboard className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className="input !pl-10 font-mono" placeholder="…or type / scan the code here" value={manual} onChange={(e) => setManual(e.target.value)} aria-label="Barcode" />
        </div>
        <button className="btn btn-primary" disabled={!manual.trim()}>Use</button>
      </form>
    </Modal>
  );
}
