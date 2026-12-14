import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { getToken, http, setToken, setUnauthorizedHandler } from "../services/api";
import { Level, Me } from "../types";

export const VIEW: Level = 1, EDIT: Level = 2;

interface Auth {
  user: Me | null; loading: boolean;
  /** organization admin or platform owner (manages users and roles) */
  isAdmin: boolean;
  isOwner: boolean;
  /** does the user have at least `level` on a tab/view key, e.g. can("inventory.prices") */
  can: (key: string, level?: Level) => boolean;
  /** resolves to an mfa token when the account uses two-factor sign-in (then call loginCode) */
  login: (email: string, password: string) => Promise<string | null>;
  loginCode: (mfaToken: string, code: string) => Promise<void>;
  /** after a password change: the new session token */
  setSession: (token: string, user: Me) => void;
  logout: () => void; setUser: (u: Me) => void; refresh: () => Promise<void>;
}
const AuthCtx = createContext<Auth>(null!);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [loading, setLoading] = useState(!!getToken());

  const logout = useCallback(() => { setToken(null); setUser(null); }, []);
  const refresh = useCallback(async () => { setUser((await http.get("/api/auth/me")).data); }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!getToken()) return;
    refresh().catch(() => setToken(null)).finally(() => setLoading(false));
  }, [logout, refresh]);

  const setSession = useCallback((token: string, u: Me) => { setToken(token); setUser(u); }, []);
  const login = useCallback(async (email: string, password: string) => {
    const r = await http.post("/api/auth/login", { email, password });
    if (r.data.mfa_required) return r.data.mfa_token as string;
    setSession(r.data.access_token, r.data.user);
    return null;
  }, [setSession]);
  const loginCode = useCallback(async (mfaToken: string, code: string) => {
    const r = await http.post("/api/auth/login/2fa", { mfa_token: mfaToken, code: code.trim() });
    setSession(r.data.access_token, r.data.user);
  }, [setSession]);

  const can = useCallback((key: string, level: Level = VIEW) => (user?.permissions[key] ?? 0) >= level, [user]);
  const isOwner = user?.role === "owner";
  const isAdmin = user?.role === "admin" || isOwner;

  return (
    <AuthCtx.Provider value={{ user, loading, isAdmin, isOwner, can, login, loginCode, setSession, logout, setUser, refresh }}>
      {children}
    </AuthCtx.Provider>
  );
}
