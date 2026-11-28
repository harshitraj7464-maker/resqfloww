import { Role, VolunteerProfile } from "../types/sos";
import { getSupabaseClient, getSupabaseConfig, isSupabaseConfigured } from "../lib/supabase";
import { broadcastSync, localStorageAdapter } from "../services/dispatchEngine";

export type { Role };
export interface Account {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  salt: string;
  hash: string;
}
export interface Session {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  verified?: boolean;
}

const USERS = "rf_users";
const SESSION = "rf_session";
export const DEMO_ADMIN = { email: "admin@resqflow.com", password: "Admin@123" };
export const DEMO_VOLUNTEER = { email: "volunteer@resqflow.com", password: "Volunteer@123" };

const read = <T,>(k: string, d: T): T => {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : d;
  } catch {
    return d;
  }
};
const write = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* storage blocked */
  }
};

async function hashPw(pw: string, salt: string): Promise<string> {
  const text = salt + ":" + pw;
  if (globalThis.crypto?.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return "f" + (h >>> 0).toString(16);
}
const rid = () => Math.random().toString(36).slice(2, 10);

export const backendOn = () => isSupabaseConfigured();

export async function ensureAdmin(): Promise<void> {
  // Never seed fake accounts or demo volunteers when real Supabase backend is configured
  if (isSupabaseConfigured()) return;

  const all = read<Account[]>(USERS, []);
  let changed = false;

  if (!all.some((a) => a.role === "admin")) {
    const salt = rid();
    all.push({
      id: "admin-1",
      name: "Disaster Response Coordinator",
      email: DEMO_ADMIN.email,
      role: "admin",
      salt,
      hash: await hashPw(DEMO_ADMIN.password, salt),
    });
    changed = true;
  }

  // Seed one local-dev demo volunteer account (ONLY in local development fallback mode)
  if (!all.some((a) => a.email === DEMO_VOLUNTEER.email)) {
    const salt = rid();
    const volId = "vol-demo-1";
    all.push({
      id: volId,
      name: "Aarav Sharma (Dev Responder)",
      email: DEMO_VOLUNTEER.email,
      phone: "+91 98765 43210",
      role: "volunteer",
      salt,
      hash: await hashPw(DEMO_VOLUNTEER.password, salt),
    });
    changed = true;

    const vols = localStorageAdapter.getVolunteers();
    if (!vols.some((v) => v.user_id === volId)) {
      const demoProfile: VolunteerProfile = {
        user_id: volId,
        name: "Aarav Sharma (Dev Responder)",
        email: DEMO_VOLUNTEER.email,
        phone: "+91 98765 43210",
        skills: ["First Aid", "Water Rescue", "Search & Rescue", "Medical"],
        equipment: ["First Aid Kit", "Rescue Rope", "Flashlight"],
        verified: true,
        active: true,
        suspended: false,
        alerts_opted_in: true,
        available: true,
        busy: false,
        latitude: 28.6139,
        longitude: 77.209,
        accuracy: 20,
        location_updated_at: new Date().toISOString(),
        max_active_incidents: 1,
        current_active_incidents: 0,
        reliability_score: 98,
      };
      localStorageAdapter.saveVolunteers([demoProfile, ...vols]);
    }
  }

  if (changed) write(USERS, all);
}

export const getSession = (): Session | null => read<Session | null>(SESSION, null);

export async function logout(): Promise<void> {
  const sb = getSupabaseClient();
  if (sb) {
    await sb.auth.signOut().catch(() => {});
  }
  try {
    localStorage.removeItem(SESSION);
  } catch {
    /* ignore */
  }
}

export async function signup(
  name: string,
  email: string,
  password: string,
  options: { role?: "user" | "volunteer"; phone?: string; skills?: string[] } = {}
): Promise<Session> {
  const requestedRole: Role = options.role === "volunteer" ? "volunteer" : "user";
  const sb = getSupabaseClient();

  if (sb) {
    const { data, error } = await sb.auth.signUp({
      email: email.trim().toLowerCase(),
      password,
      options: {
        data: {
          name: name.trim(),
          role: requestedRole,
          phone: options.phone?.trim() || null,
        },
      },
    });
    if (error) throw new Error(error.message);
    if (!data.user) throw new Error("Signup succeeded but no user returned. Check email confirmation settings.");

    // Update volunteer skills if volunteer registered and session active
    if (requestedRole === "volunteer" && data.session && options.skills?.length) {
      await sb
        .from("volunteers")
        .update({ skills: options.skills })
        .eq("user_id", data.user.id);
    }

    const s: Session = {
      id: data.user.id,
      name: name.trim(),
      email: data.user.email ?? email.trim().toLowerCase(),
      phone: options.phone?.trim(),
      role: requestedRole,
      verified: requestedRole === "user",
    };
    write(SESSION, s);
    return s;
  }

  await ensureAdmin();
  const e = email.trim().toLowerCase();
  const all = read<Account[]>(USERS, []);
  if (all.some((a) => a.email === e)) throw new Error("An account with this email already exists.");
  const salt = rid();
  const id = rid();
  const acc: Account = {
    id,
    name: name.trim(),
    email: e,
    phone: options.phone?.trim(),
    role: requestedRole,
    salt,
    hash: await hashPw(password, salt),
  };
  write(USERS, [...all, acc]);

  if (requestedRole === "volunteer") {
    const vols = localStorageAdapter.getVolunteers();
    localStorageAdapter.saveVolunteers([
      {
        user_id: id,
        name: name.trim(),
        email: e,
        phone: options.phone?.trim(),
        skills: options.skills?.length ? options.skills : ["First Aid", "General Emergency Response"],
        equipment: [],
        verified: false, // Requires admin approval!
        active: true,
        suspended: false,
        alerts_opted_in: true,
        available: false,
        busy: false,
        latitude: null,
        longitude: null,
        location_updated_at: null,
        max_active_incidents: 1,
        current_active_incidents: 0,
        reliability_score: 95,
      },
      ...vols,
    ]);
    broadcastSync("volunteer_registered");
  }

  const s: Session = {
    id: acc.id,
    name: acc.name,
    email: acc.email,
    phone: acc.phone,
    role: acc.role,
    verified: requestedRole === "user",
  };
  write(SESSION, s);
  return s;
}

// Turns a profile-lookup failure into a specific message (instead of a blanket "profile not found").
function profileLookupMessage(err: { message?: string; code?: string } | null, userId: string): string {
  const code = err?.code ?? "";
  const msg = err?.message ?? "";
  let host = "";
  try { host = new URL(getSupabaseConfig().supabaseUrl).host; } catch { /* ignore */ }
  const where = host ? ` (${host})` : "";
  if (!err) return `No profile row is visible for this account (user id ${userId})${where}. Either public.profiles has no row with this id, or row-level security is hiding it. Run supabase/schema.sql in the SAME Supabase project the app is connected to.`;
  if (code === "42P01" || code === "PGRST205" || /could not find the table/i.test(msg)) return `The "profiles" table was not found in the Supabase project this app is connected to${where}. Run supabase/schema.sql in that project.`;
  if (code === "42P17" || /infinite recursion/i.test(msg)) return `A row-level-security policy on public.profiles is calling itself (${code || "recursion"}). Re-run supabase/schema.sql.`;
  if (/invalid api key|no api key/i.test(msg)) return `Supabase rejected the API key${where}. Check VITE_SUPABASE_ANON_KEY (anon public key) and redeploy.`;
  if (code === "42501" || /^PGRST30[123]$/.test(code) || /jwt|permission denied/i.test(msg)) return `Supabase refused to let this account read its own profile (${code || msg}). Re-run supabase/schema.sql so the profile read policy exists.`;
  if (!code && /failed to fetch|networkerror|network request failed|load failed/i.test(msg)) return `Could not reach Supabase${where}. Check your connection and VITE_SUPABASE_URL.`;
  return `Could not load your profile: ${msg || "unknown error"}${code ? ` (code ${code})` : ""}.`;
}

export async function login(email: string, password: string, expectedRole: Role): Promise<Session> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data, error } = await sb.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    if (error) throw new Error(error.message);
    if (!data.user) throw new Error("Login failed.");

    // Always verify authoritative role from database profiles table (never trust client input)
    const { data: profile, error: profErr } = await sb
      .from("profiles")
      .select("*")
      .eq("id", data.user.id)
      .maybeSingle();

    if (profErr || !profile) {
      console.error("[RESQFLOW] profile lookup failed", { userId: data.user.id, code: profErr?.code, message: profErr?.message });
      await sb.auth.signOut();
      throw new Error(profileLookupMessage(profErr, data.user.id));
    }

    // Tolerate case/whitespace in the stored role; reject anything the app does not know.
    const actualRole = String(profile.role ?? "").trim().toLowerCase();
    if (actualRole !== "user" && actualRole !== "admin" && actualRole !== "volunteer") {
      await sb.auth.signOut();
      throw new Error(`This account's profile has an unrecognised role (${JSON.stringify(profile.role)}). Expected "user", "volunteer" or "admin".`);
    }
    if (actualRole !== expectedRole) {
      await sb.auth.signOut();
      throw new Error(
        `This account is registered as "${actualRole}". Please select the ${actualRole} tab.`
      );
    }

    const s: Session = {
      id: profile.id,
      name: profile.name,
      email: profile.email || email.trim().toLowerCase(),
      phone: profile.phone ?? undefined,
      role: actualRole as Role,
      verified: profile.verification_status === "verified",
    };
    write(SESSION, s);
    return s;
  }

  await ensureAdmin();
  const e = email.trim().toLowerCase();
  const acc = read<Account[]>(USERS, []).find((a) => a.email === e);
  if (!acc || (await hashPw(password, acc.salt)) !== acc.hash) {
    throw new Error("Incorrect email or password.");
  }
  if (acc.role !== expectedRole) {
    throw new Error(
      `This account is registered as "${acc.role}". Please switch to the ${acc.role} tab.`
    );
  }
  const s: Session = {
    id: acc.id,
    name: acc.name,
    email: acc.email,
    phone: acc.phone,
    role: acc.role,
  };
  write(SESSION, s);
  return s;
}
