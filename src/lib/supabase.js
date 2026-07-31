import { createClient } from "@supabase/supabase-js";

// These values identify the public Supabase API and are safe to ship in a
// browser client. Environment variables can still override them locally.
const url =
  import.meta.env.VITE_SUPABASE_URL ||
  "https://xdnaspntufxmhggksziq.supabase.co";
const publishableKey =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  "sb_publishable_SPeOLAkzZqqW-HCe9P4QUQ_CIwLM0Nf";

export async function requestPasswordRecovery(email, redirectTo) {
  const endpoint = new URL(`${url}/auth/v1/recover`);
  if (redirectTo) endpoint.searchParams.set("redirect_to", redirectTo);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      apikey: publishableKey,
      "Content-Type": "application/json"
    },
    // Deliberately omit PKCE fields. Recovery links can then be opened from
    // the email in a new tab/browser without relying on a local code verifier.
    body: JSON.stringify({ email })
  });
  if (response.ok) return { error: null };
  const payload = await response.json().catch(() => ({}));
  return { error: new Error(payload.msg || payload.message || "Não foi possível enviar o link de recuperação.") };
}

export const isSupabaseConfigured = Boolean(url && publishableKey);
export const supabase = isSupabaseConfigured
  ? createClient(url, publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        // This is a client-only app. The implicit flow keeps email recovery
        // working when the link opens in a new tab or another browser context.
        flowType: "implicit"
      },
      realtime: { params: { eventsPerSecond: 5 } }
    })
  : null;
