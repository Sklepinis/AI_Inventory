import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { FrameQueue } from "../lib/frameQueue";
import { errMsg, http } from "../services/api";
import { cameraError, frameToBlob } from "./useCamera";

export type MonitorState = "idle" | "running" | "paused" | "interrupted";

interface Ctx {
  state: MonitorState; stream: MediaStream | null; intervalMin: number; setIntervalMin: (m: number) => void;
  nextAt: number | null; captures: number; pending: number; message: string; error: string;
  start: () => Promise<void>; pause: () => void; resume: () => void; stop: () => Promise<void>;
  captureNow: () => void; tick: number;
}
const MonitorCtx = createContext<Ctx>(null!);
export const useMonitor = () => useContext(MonitorCtx);

/** Automatic monitoring: the browser captures frames while the app is open.
 *  The provider lives at the top, so monitoring continues when navigating pages but NOT when the tab is closed. */
export function MonitorProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<MonitorState>("idle");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [intervalMin, setIntervalMinState] = useState(5);
  const [nextAt, setNextAt] = useState<number | null>(null);
  const [captures, setCaptures] = useState(0);
  const [pending, setPending] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0); // increments after every successful frame - pages refresh their list
  const video = useRef<HTMLVideoElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const stateRef = useRef<MonitorState>("idle");
  const intervalRef = useRef(5);
  const queue = useRef(new FrameQueue<Blob>(
    async (blob) => {
      const fd = new FormData();
      fd.append("file", blob, "monitoring.jpg");
      fd.append("monitor", "true");
      return (await http.post("/api/recognition/camera", fd)).data;
    },
    (e) => {
      setPending(queue.current.size);
      if (e.type === "sent") setTick((t) => t + 1);
      if (e.type === "failed") setError("Could not send the frame - will try again.");
      else setError("");
    }));

  const setS = (s: MonitorState) => { stateRef.current = s; setState(s); };

  const releaseStream = useCallback(() => {
    clearTimeout(timer.current);
    video.current?.pause();
    video.current = null;
    setStream((s) => { s?.getTracks().forEach((t) => t.stop()); return null; });
    setNextAt(null);
  }, []);

  const capture = useCallback(async () => {
    const v = video.current;
    if (!v || stateRef.current !== "running" || !v.videoWidth) return;
    try {
      queue.current.push(await frameToBlob(v));
      setCaptures((c) => c + 1);
      setPending(queue.current.size);
      queue.current.flush();
    } catch (e) { setError(errMsg(e)); }
  }, []);

  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    const ms = intervalRef.current * 60_000;
    setNextAt(Date.now() + ms);
    timer.current = window.setTimeout(async () => { await capture(); if (stateRef.current === "running") schedule(); }, ms);
  }, [capture]);

  const interrupted = useCallback(async (why: string) => {
    if (stateRef.current === "idle") return;
    releaseStream(); setS("interrupted"); setMessage(why);
    http.post("/api/monitoring/stop").catch(() => {});
  }, [releaseStream]);

  const start = useCallback(async () => {
    setError(""); setMessage("");
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 } }, audio: false });
      s.getVideoTracks()[0].addEventListener("ended", () => interrupted("The camera disconnected - monitoring was interrupted."));
      const v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.srcObject = s;
      await v.play();
      video.current = v; setStream(s);
      await http.put("/api/monitoring/configuration", { interval_minutes: intervalRef.current });
      await http.post("/api/monitoring/start");
      setS("running");
      setTimeout(capture, 1200); // first frame immediately
      schedule();
    } catch (e) { releaseStream(); setError(e instanceof DOMException ? cameraError(e) : errMsg(e)); setS("idle"); }
  }, [capture, interrupted, releaseStream, schedule]);

  const pause = () => { clearTimeout(timer.current); setNextAt(null); setS("paused"); };
  const resume = () => { setS("running"); schedule(); };
  const stop = useCallback(async () => {
    releaseStream(); setS("idle"); setMessage("");
    await http.post("/api/monitoring/stop").catch(() => {});
  }, [releaseStream]);
  const setIntervalMin = (m: number) => {
    intervalRef.current = m; setIntervalMinState(m);
    if (stateRef.current === "running") { schedule(); http.put("/api/monitoring/configuration", { interval_minutes: m }).catch(() => {}); }
  };

  // Reloading / closing the page stops monitoring - we warn and fix the state on the server.
  useEffect(() => {
    http.get("/api/monitoring").then((r) => {
      if (r.data.enabled) {
        setMessage("The previous monitoring session was interrupted (page reloaded or closed). Start it again.");
        setS("interrupted"); http.post("/api/monitoring/stop").catch(() => {});
      }
      intervalRef.current = r.data.interval_minutes; setIntervalMinState(r.data.interval_minutes);
    }).catch(() => {});
    const warn = (e: BeforeUnloadEvent) => { if (stateRef.current === "running") e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  return (
    <MonitorCtx.Provider value={{ state, stream, intervalMin, setIntervalMin, nextAt, captures, pending, message, error,
      start, pause, resume, stop, captureNow: capture, tick }}>
      {children}
    </MonitorCtx.Provider>
  );
}
