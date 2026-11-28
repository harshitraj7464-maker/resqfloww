import { FormEvent, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Logo, ModeBanner } from "../components/ui";
import { useAuth, homeFor } from "../auth/AuthContext";
import { DEMO_ADMIN, DEMO_VOLUNTEER, Role, backendOn } from "../auth/store";

export default function Login() {
  const { session, login } = useAuth();
  const nav = useNavigate();
  const [role, setRole] = useState<Role>("user");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  if (session) return <Navigate to={homeFor(session.role)} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const s = await login(email, password, role);
      nav(homeFor(s.role), { replace: true });
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Login failed.");
    } finally {
      setBusy(false);
    }
  };

  const tab = (r: Role, label: string) => (
    <button
      type="button"
      onClick={() => {
        setRole(r);
        setErr("");
      }}
      className={
        "flex-1 rounded-md py-2 text-sm font-semibold transition " +
        (role === r ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white")
      }
    >
      {label}
    </button>
  );

  const input =
    "mt-1 w-full rounded-lg border border-[#1f2c44] bg-[#0c1423] px-3 py-2.5 outline-none focus:border-blue-500";

  return (
    <div className="min-h-screen">
      <nav className="mx-auto flex max-w-6xl items-center justify-between p-4">
        <Logo />
        <ModeBanner />
      </nav>
      <form onSubmit={submit} className="card up mx-auto mt-8 w-full max-w-md space-y-4 p-6">
        <h1 className="text-2xl font-bold text-white">Log in</h1>
        <div className="flex gap-1 rounded-lg bg-[#0c1423] p-1">
          {tab("user", "User")}
          {tab("volunteer", "Volunteer")}
          {tab("admin", "Admin")}
        </div>
        <label className="block text-sm">
          Email
          <input
            className={input}
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="block text-sm">
          Password
          <input
            className={input}
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {err && (
          <p
            role="alert"
            className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300"
          >
            {err}
          </p>
        )}
        <button className="btn w-full" disabled={busy}>
          {busy
            ? "Signing in…"
            : role === "admin"
            ? "Log in as admin"
            : role === "volunteer"
            ? "Log in as volunteer"
            : "Log in"}
        </button>

        {role === "admin" && !backendOn() && (
          <p className="rounded-lg bg-[#0c1423] p-3 text-xs text-slate-400">
            Local dev admin: <b className="text-slate-200">{DEMO_ADMIN.email}</b> /{" "}
            <b className="text-slate-200">{DEMO_ADMIN.password}</b>
            <br />
            Admin accounts cannot be self-registered.
          </p>
        )}

        {role === "volunteer" && !backendOn() && (
          <p className="rounded-lg bg-[#0c1423] p-3 text-xs text-slate-400">
            Local dev verified volunteer: <b className="text-slate-200">{DEMO_VOLUNTEER.email}</b> /{" "}
            <b className="text-slate-200">{DEMO_VOLUNTEER.password}</b>
          </p>
        )}

        {role !== "admin" && (
          <p className="text-center text-sm text-slate-400">
            New here?{" "}
            <Link className="text-blue-400 hover:underline" to="/signup">
              Create an account
            </Link>
          </p>
        )}
      </form>
    </div>
  );
}
