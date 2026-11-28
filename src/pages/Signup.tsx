import { FormEvent, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Logo, ModeBanner } from "../components/ui";
import { useAuth, homeFor } from "../auth/AuthContext";

const VOLUNTEER_SKILLS = [
  "First Aid",
  "Medical",
  "Water Rescue",
  "Search & Rescue",
  "Firefighting",
  "Logistics",
];

export default function Signup() {
  const { session, signup } = useAuth();
  const nav = useNavigate();
  const [role, setRole] = useState<"user" | "volunteer">("user");
  const [f, setF] = useState({ name: "", email: "", phone: "", password: "", confirm: "" });
  const [skills, setSkills] = useState<string[]>(["First Aid"]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  if (session) return <Navigate to={homeFor(session.role)} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr("");
    if (f.password.length < 6) return setErr("Password must be at least 6 characters.");
    if (f.password !== f.confirm) return setErr("Passwords do not match.");
    setBusy(true);
    try {
      const s = await signup(f.name, f.email, f.password, {
        role,
        phone: f.phone,
        skills: role === "volunteer" ? skills : undefined,
      });
      nav(homeFor(s.role), { replace: true });
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Sign up failed.");
    } finally {
      setBusy(false);
    }
  };

  const toggleSkill = (sk: string) => {
    setSkills((prev) => (prev.includes(sk) ? prev.filter((x) => x !== sk) : [...prev, sk]));
  };

  const input =
    "mt-1 w-full rounded-lg border border-[#1f2c44] bg-[#0c1423] px-3 py-2.5 outline-none focus:border-blue-500";
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF({ ...f, [k]: e.target.value });

  return (
    <div className="min-h-screen pb-10">
      <nav className="mx-auto flex max-w-6xl items-center justify-between p-4">
        <Logo />
        <ModeBanner />
      </nav>
      <form onSubmit={submit} className="card up mx-auto mt-6 w-full max-w-md space-y-4 p-6">
        <h1 className="text-2xl font-bold text-white">
          {role === "volunteer" ? "Register as a Volunteer" : "Create a User Account"}
        </h1>

        <div className="flex gap-1 rounded-lg bg-[#0c1423] p-1">
          <button
            type="button"
            onClick={() => setRole("user")}
            className={
              "flex-1 rounded-md py-2 text-sm font-semibold transition " +
              (role === "user" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white")
            }
          >
            Citizen / User
          </button>
          <button
            type="button"
            onClick={() => setRole("volunteer")}
            className={
              "flex-1 rounded-md py-2 text-sm font-semibold transition " +
              (role === "volunteer" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white")
            }
          >
            Volunteer Responder
          </button>
        </div>

        <label className="block text-sm">
          Full name
          <input className={input} required autoComplete="name" value={f.name} onChange={set("name")} />
        </label>
        <label className="block text-sm">
          Email
          <input className={input} type="email" required autoComplete="email" value={f.email} onChange={set("email")} />
        </label>
        <label className="block text-sm">
          Phone number {role === "volunteer" ? "(recommended for dispatch)" : "(optional)"}
          <input className={input} type="tel" autoComplete="tel" placeholder="+91 98..." value={f.phone} onChange={set("phone")} />
        </label>

        {role === "volunteer" && (
          <div className="space-y-1.5">
            <span className="block text-sm">Response skills</span>
            <div className="flex flex-wrap gap-1.5">
              {VOLUNTEER_SKILLS.map((sk) => (
                <button
                  key={sk}
                  type="button"
                  onClick={() => toggleSkill(sk)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                    skills.includes(sk)
                      ? "border-blue-500 bg-blue-600/25 text-blue-200"
                      : "border-[#1f2c44] bg-[#0c1423] text-slate-400"
                  }`}
                >
                  {sk}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-amber-300/90">
              New volunteer accounts require administrator verification before receiving real SOS dispatches.
            </p>
          </div>
        )}

        <label className="block text-sm">
          Password
          <input className={input} type="password" required autoComplete="new-password" value={f.password} onChange={set("password")} />
        </label>
        <label className="block text-sm">
          Confirm password
          <input className={input} type="password" required autoComplete="new-password" value={f.confirm} onChange={set("confirm")} />
        </label>

        {err && (
          <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            {err}
          </p>
        )}
        <button className="btn w-full" disabled={busy}>
          {busy ? "Creating…" : role === "volunteer" ? "Register as Volunteer" : "Sign up"}
        </button>
        <p className="text-center text-sm text-slate-400">
          Already have an account?{" "}
          <Link className="text-blue-400 hover:underline" to="/login">
            Log in
          </Link>
        </p>
      </form>
    </div>
  );
}
