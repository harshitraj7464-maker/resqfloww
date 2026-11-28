import { createClient, SupabaseClient } from "@supabase/supabase-js";

declare global {
  interface Window {
    RF_CONFIG?: {
      supabaseUrl?: string;
      anonKey?: string;
      vapidPublicKey?: string;
      offerTimeoutSec?: number;
    };
  }
}

export function getSupabaseConfig(): {
  supabaseUrl: string;
  anonKey: string;
  vapidPublicKey: string;
  offerTimeoutSec: number;
} {
  const win = typeof window !== "undefined" ? window.RF_CONFIG : undefined;
  const env = (typeof import.meta !== "undefined" && import.meta.env
    ? import.meta.env
    : {}) as Record<string, string | undefined>;

  const supabaseUrl = (win?.supabaseUrl || env.VITE_SUPABASE_URL || "").trim();
  const anonKey = (win?.anonKey || env.VITE_SUPABASE_ANON_KEY || "").trim();
  const vapidPublicKey = (win?.vapidPublicKey || env.VITE_VAPID_PUBLIC_KEY || "").trim();
  const rawTimeout = Number(win?.offerTimeoutSec || env.VITE_DISPATCH_OFFER_TIMEOUT_SEC || 25);
  const offerTimeoutSec = Number.isFinite(rawTimeout) && rawTimeout >= 10 ? rawTimeout : 25;

  return { supabaseUrl, anonKey, vapidPublicKey, offerTimeoutSec };
}

export function isSupabaseConfigured(): boolean {
  const { supabaseUrl, anonKey } = getSupabaseConfig();
  return Boolean(supabaseUrl && anonKey);
}

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!cachedClient) {
    const { supabaseUrl, anonKey } = getSupabaseConfig();
    cachedClient = createClient(supabaseUrl, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
      realtime: {
        params: { eventsPerSecond: 10 },
      },
    });
  }
  return cachedClient;
}
