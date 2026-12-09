import axios, { AxiosError } from "axios";

const TOKEN_KEY = "token";
export const getToken = (): string | null => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } };
export const setToken = (t: string | null) => {
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* private mode */ }
};

export const http = axios.create({ baseURL: "/", timeout: 60000 });

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

http.interceptors.request.use((cfg) => {
  const t = getToken();
  if (t) cfg.headers.Authorization = `Bearer ${t}`;
  return cfg;
});
http.interceptors.response.use((r) => r, (e) => {
  // a 401 outside the login request means the session has expired
  if (e?.response?.status === 401 && !String(e.config?.url).includes("/api/auth/login")) onUnauthorized();
  return Promise.reject(e);
});

/** Turns any error into readable text. */
export function errMsg(e: unknown): string {
  if (axios.isAxiosError(e)) {
    const err = e as AxiosError<{ detail?: unknown }>;
    if (!err.response) return "Could not reach the server. Check your connection.";
    const d = err.response.data?.detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d)) return d.map((x: any) => x.msg).join("; ");
    return `Server error (${err.response.status})`;
  }
  return e instanceof Error ? e.message : String(e);
}

/** Downloads an exported file (CSV / XLSX). */
export async function downloadFile(url: string, params: Record<string, unknown>, filename: string) {
  const res = await http.get(url, { params, responseType: "blob" });
  const href = URL.createObjectURL(res.data);
  const a = Object.assign(document.createElement("a"), { href, download: filename });
  a.click();
  URL.revokeObjectURL(href);
}

/** Live notifications about operation statuses; reconnects automatically. */
export function openSocket(onMessage: (m: any) => void): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  const connect = () => {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(getToken() ?? "")}`);
    ws.onmessage = (e) => { try { onMessage(JSON.parse(e.data)); } catch { /* ignoruojama */ } };
    ws.onclose = () => { if (!closed) setTimeout(connect, 3000); };
  };
  connect();
  return () => { closed = true; ws?.close(); };
}

export const fmtDate = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }) : "—";

const money = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" });
export const fmtMoney = (v: number | null | undefined) => (v == null ? "—" : money.format(v));
export const fmtNum = (v: number | null | undefined, digits = 0) =>
  v == null ? "—" : v.toLocaleString("en-GB", { maximumFractionDigits: digits });
