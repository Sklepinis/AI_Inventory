import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { getToken, http, setToken, setUnauthorizedHandler } from "../services/api";
import { User } from "../types";

interface Auth {
  user: User | null; loading: boolean; isAdmin: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void; setUser: (u: User) => void;
}
const AuthCtx = createContext<Auth>(null!);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(!!getToken());

  const logout = useCallback(() => { setToken(null); setUser(null); }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!getToken()) return;
    http.get("/api/auth/me").then((r) => setUser(r.data)).catch(() => setToken(null)).finally(() => setLoading(false));
  }, [logout]);

  const login = useCallback(async (email: string, password: string) => {
    const r = await http.post("/api/auth/login", { email, password });
    setToken(r.data.access_token);
    setUser(r.data.user);
  }, []);

  return (
    <AuthCtx.Provider value={{ user, loading, isAdmin: user?.role === "admin", login, logout, setUser }}>
      {children}
    </AuthCtx.Provider>
  );
}
