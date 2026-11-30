import { useCallback, useEffect, useRef, useState } from "react";

export type Facing = "user" | "environment";

export function cameraError(e: unknown): string {
  const name = (e as DOMException)?.name;
  if (!navigator.mediaDevices?.getUserMedia)
    return "The browser does not allow camera access (HTTPS or localhost is required). Please upload a photo.";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Camera access was denied. Allow it in your browser settings or upload a photo.";
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "No camera found. Please upload a photo.";
  if (name === "NotReadableError") return "The camera is being used by another app.";
  return `Could not start the camera: ${(e as Error)?.message ?? e}`;
}

/** Saves a video frame as JPEG. */
export function frameToBlob(video: HTMLVideoElement): Promise<Blob> {
  const c = document.createElement("canvas");
  c.width = video.videoWidth; c.height = video.videoHeight;
  c.getContext("2d")!.drawImage(video, 0, 0);
  return new Promise((res, rej) =>
    c.toBlob((b) => (b ? res(b) : rej(new Error("Could not capture the frame"))), "image/jpeg", 0.92));
}

export function useCamera() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState("");
  const [facing, setFacing] = useState<Facing>("environment");
  const [canSwitch, setCanSwitch] = useState(false);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setActive(false);
  }, []);

  const start = useCallback(async (f: Facing = facing) => {
    stop(); setError("");
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: f }, width: { ideal: 1920 } }, audio: false });
      streamRef.current = s;
      setFacing(f); setActive(true);
      const devices = await navigator.mediaDevices.enumerateDevices();
      setCanSwitch(devices.filter((d) => d.kind === "videoinput").length > 1);
    } catch (e) { setError(cameraError(e)); setActive(false); }
  }, [facing, stop]);

  useEffect(() => {
    if (active && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {});
    }
  }, [active]);
  useEffect(() => stop, [stop]);

  const switchCamera = () => start(facing === "user" ? "environment" : "user");
  const capture = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return Promise.reject(new Error("The camera is not ready yet"));
    return frameToBlob(v);
  };
  return { videoRef, active, error, facing, canSwitch, start, stop, switchCamera, capture };
}
