import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });

function isValidCpf(value: string) {
  const cpf = value.replace(/\D/g, "");
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const digit = (length: number) => {
    let sum = 0;
    for (let index = 0; index < length; index += 1) {
      sum += Number(cpf[index]) * (length + 1 - index);
    }
    const result = (sum * 10) % 11;
    return result === 10 ? 0 : result;
  };
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10]);
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405);

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "UNAUTHORIZED" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false }
  });
  const serviceClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false }
  });

  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return json({ error: "UNAUTHORIZED" }, 401);

  let payload: { fullName?: string; cpf?: string };
  try {
    payload = await request.json();
  } catch {
    return json({ error: "INVALID_BODY" }, 400);
  }

  const fullName = payload.fullName?.trim() ?? "";
  const cpf = payload.cpf?.replace(/\D/g, "") ?? "";
  if (fullName.length < 2 || fullName.length > 120 || !isValidCpf(cpf)) {
    return json({ error: "INVALID_IDENTITY" }, 422);
  }

  const secretId = Deno.env.get("BELVO_SECRET_ID");
  const secretPassword = Deno.env.get("BELVO_SECRET_PASSWORD");
  const termsUrl = Deno.env.get("BELVO_TERMS_URL");
  if (!secretId || !secretPassword || !termsUrl) {
    return json({ error: "OPEN_FINANCE_NOT_CONFIGURED" }, 503);
  }

  const { data: connection, error: connectionError } = await serviceClient
    .from("open_finance_connections")
    .insert({
      user_id: userData.user.id,
      provider: "belvo",
      status: "connecting",
      consent_scopes: ["REGISTER", "ACCOUNTS", "CREDIT_CARDS", "CREDIT_OPERATIONS"]
    })
    .select("id")
    .single();
  if (connectionError || !connection) return json({ error: "CONNECTION_CREATE_FAILED" }, 500);

  const callbackBase = "nexofinancas://open-finance";
  const belvoResponse = await fetch("https://sandbox.belvo.com/api/token/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: secretId,
      password: secretPassword,
      scopes: "read_institutions,write_links,read_consents,write_consents,write_consent_callback,delete_consents",
      stale_in: "90d",
      fetch_resources: ["ACCOUNTS", "TRANSACTIONS"],
      widget: {
        purpose: "Organizar contas e transações, gerar alertas e oferecer análises financeiras solicitadas pelo titular.",
        openfinance_feature: "consent_link_creation",
        callback_urls: {
          success: `${callbackBase}/success`,
          exit: `${callbackBase}/exit`,
          event: `${callbackBase}/error`
        },
        consent: {
          terms_and_conditions_url: termsUrl,
          permissions: ["REGISTER", "ACCOUNTS", "CREDIT_CARDS", "CREDIT_OPERATIONS"],
          identification_info: [{ type: "CPF", number: cpf, name: fullName }]
        },
        branding: {
          company_name: "Nexo Finanças",
          company_terms_url: termsUrl,
          overlay_background_color: "#F3F8F5",
          social_proof: false
        }
      }
    })
  });

  if (!belvoResponse.ok) {
    await serviceClient
      .from("open_finance_connections")
      .update({ status: "error", last_error_code: `BELVO_${belvoResponse.status}` })
      .eq("id", connection.id);
    return json({ error: "PROVIDER_REQUEST_FAILED" }, 502);
  }

  const tokenData = await belvoResponse.json();
  if (!tokenData.access) return json({ error: "PROVIDER_INVALID_RESPONSE" }, 502);

  const evidenceBytes = new TextEncoder().encode(
    `${userData.user.id}:${connection.id}:ACCOUNTS,TRANSACTIONS:${new Date().toISOString()}`
  );
  const evidenceHash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", evidenceBytes)))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

  await serviceClient.from("user_consents").insert({
    user_id: userData.user.id,
    kind: "open_finance",
    purpose: "Consolidar contas e transações para gestão financeira pessoal.",
    scopes: ["ACCOUNTS", "TRANSACTIONS"],
    expires_at: new Date(Date.now() + 90 * 86400000).toISOString(),
    policy_version: "open-finance-2026-07",
    evidence_hash: evidenceHash
  });

  await serviceClient.from("audit_events").insert({
    user_id: userData.user.id,
    actor_type: "user",
    actor_id: userData.user.id,
    action: "open_finance_connection_started",
    resource_type: "open_finance_connection",
    resource_id: connection.id,
    purpose: "Iniciar consentimento Open Finance",
    fields_accessed: ["cpf_transient", "full_name_transient"],
    metadata_redacted: { provider: "belvo", environment: "sandbox" }
  });

  const widgetUrl = new URL("https://widget.belvo.io/");
  widgetUrl.searchParams.set("access_token", tokenData.access);
  widgetUrl.searchParams.set("locale", "pt");
  widgetUrl.searchParams.set("integration_type", "openfinance");
  widgetUrl.searchParams.set("country_codes", "BR");
  widgetUrl.searchParams.set("access_mode", "recurrent");
  widgetUrl.searchParams.set("external_id", connection.id);
  widgetUrl.searchParams.set("resources", "ACCOUNTS,TRANSACTIONS");

  return json({ widgetUrl: widgetUrl.toString(), connectionId: connection.id, environment: "sandbox" });
});
