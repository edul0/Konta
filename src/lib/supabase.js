import { createClient } from "@supabase/supabase-js";

// These values identify the public Supabase API and are safe to ship in a
// browser client. Environment variables can still override them locally.
const url =
  import.meta.env.VITE_SUPABASE_URL ||
  "https://xdnaspntufxmhggksziq.supabase.co";
const publishableKey =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  "sb_publishable_SPeOLAkzZqqW-HCe9P4QUQ_CIwLM0Nf";

export const isSupabaseConfigured = Boolean(url && publishableKey);
export const supabase = isSupabaseConfigured
  ? createClient(url, publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        flowType: "pkce"
      },
      realtime: { params: { eventsPerSecond: 5 } }
    })
  : null;
