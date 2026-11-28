// Real SOS backend (Supabase). Fill both values after running supabase/schema.sql
// and supabase/migrations/002_sos_dispatch.sql (or set VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY in .env).
// Leave empty => app runs in Local Development Fallback Mode (single-browser only).
window.RF_CONFIG = {
  supabaseUrl: "",
  anonKey: "",
  vapidPublicKey: "",
  offerTimeoutSec: 25
};
