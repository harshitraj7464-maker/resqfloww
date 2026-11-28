import { createContext, useContext, useState, ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { Session, Role, getSession, login as doLogin, signup as doSignup, logout as doLogout } from "./store";

interface Ctx {
  session: Session | null;
  login: (e: string, p: string, r: Role) => Promise<Session>;
  signup: (
    n: string,
    e: string,
    p: string,
    options?: { role?: "user" | "volunteer"; phone?: string; skills?: string[] }
  ) => Promise<Session>;
  logout: () => void;
}
const AuthCtx = createContext<Ctx>(null!);
export const useAuth = () => useContext(AuthCtx);

export const homeFor = (r: Role) => {
  if (r === "admin") return "/dashboard";
  if (r === "volunteer") return "/volunteer";
  return "/portal";
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(getSession);
  const value: Ctx = {
    session,
    login: async (e, p, r) => {
      const s = await doLogin(e, p, r);
      setSession(s);
      return s;
    },
    signup: async (n, e, p, options) => {
      const s = await doSignup(n, e, p, options);
      setSession(s);
      return s;
    },
    logout: () => {
      void doLogout();
      setSession(null);
    },
  };
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const { session } = useAuth();
  if (!session) return <Navigate to="/login" replace />;
  if (session.role !== role) return <Navigate to={homeFor(session.role)} replace />;
  return <>{children}</>;
}
