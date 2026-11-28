import { Link } from "react-router-dom";
import { Call112Button, Logo, ModeBanner } from "../components/ui";
import { useAuth, homeFor } from "../auth/AuthContext";

const FEATURES = [
  [
    "One-Tap Hold SOS",
    "2-second press-and-hold emergency activation with live GPS capture and 112 fallback.",
  ],
  [
    "Nearest Volunteer Dispatch",
    "Haversine matching selects verified, skilled, available responders and escalates automatically.",
  ],
  [
    "Operations Command Center",
    "Realtime emergency state machine, volunteer roster verification, and live Leaflet map.",
  ],
];

export default function Landing() {
  const { session } = useAuth();
  const cta = session ? (
    <Link className="btn" to={homeFor(session.role)}>
      {session.role === "admin"
        ? "Open Operations Dashboard"
        : session.role === "volunteer"
        ? "Open Volunteer Dashboard"
        : "Open Emergency SOS Portal"}
    </Link>
  ) : (
    <>
      <Link className="btn2" to="/login">
        Log in
      </Link>
      <Link className="btn" to="/signup">
        Sign up
      </Link>
    </>
  );

  return (
    <div className="min-h-screen">
      <nav className="mx-auto flex max-w-6xl items-center justify-between gap-2 p-4">
        <div className="flex items-center gap-3">
          <Logo />
          <ModeBanner />
        </div>
        <div className="flex items-center gap-2">
          <Call112Button compact />
          {cta}
        </div>
      </nav>
      <section className="up mx-auto max-w-4xl px-4 pb-10 pt-16 text-center">
        <span className="rounded-full border border-blue-500/40 bg-blue-500/10 px-3 py-1 text-xs text-blue-300">
          SW-01 · Smart SOS & Nearest Volunteer Response
        </span>
        <h1 className="mt-5 text-4xl font-bold text-white sm:text-6xl">
          Coordinating disaster relief.
          <br />
          <span className="text-blue-400">Optimizing response.</span>
        </h1>
        <p className="mx-auto mt-5 max-w-xl text-lg text-slate-400">
          Saving time when every second matters — instant SOS activation, intelligent responder matching, and live operations tracking.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">{cta}</div>
      </section>
      <section className="mx-auto grid max-w-6xl gap-4 px-4 pb-16 sm:grid-cols-3">
        {FEATURES.map(([t, d]) => (
          <div key={t} className="card p-5">
            <h3 className="font-semibold text-white">{t}</h3>
            <p className="mt-1 text-sm text-slate-400">{d}</p>
          </div>
        ))}
      </section>
      <footer className="px-4 pb-8 text-center text-xs text-slate-500">
        RESQFLOW assists community volunteer coordination and does not replace government emergency services. In a life-threatening emergency, call 112.
      </footer>
    </div>
  );
}
