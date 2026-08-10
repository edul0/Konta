import { useEffect } from "react";
import { Capacitor } from "@capacitor/core";
import { supabase } from "../lib/supabase";
import { CURRENT_RELEASE } from "../lib/release-info.mjs";

const ALLOWED_CONTEXT_KEYS = new Set(["online", "fileType", "operation", "screen"]);

function safeContext(context = {}) {
  return Object.fromEntries(Object.entries(context)
    .filter(([key, value]) => ALLOWED_CONTEXT_KEYS.has(key) && ["string", "number", "boolean"].includes(typeof value))
    .map(([key, value]) => [key, typeof value === "string" ? value.slice(0, 40) : value]));
}
export default function PrivateErrorMonitor() {
  useEffect(() => {
    if (!supabase) return undefined;
    const report = async (errorCode, area = "global", context = {}) => {
      const code = String(errorCode || "UNKNOWN_ERROR").toUpperCase().replace(/[^A-Z0-9_]/g, "_").slice(0, 64);
      const storageKey = `konta-error-reported:${code}:${new Date().toISOString().slice(0, 10)}`;
      if (sessionStorage.getItem(storageKey)) return;
      sessionStorage.setItem(storageKey, "1");
      try {
        const { data } = await supabase.auth.getUser();
        if (!data.user) return;
        await supabase.from("app_error_events").insert({
          user_id: data.user.id,
          error_code: code.length >= 3 ? code : "UNKNOWN_ERROR",
          area: String(area || "global").replace(/[^a-z0-9_-]/gi, "_").slice(0, 64),
          platform: Capacitor.isNativePlatform() ? Capacitor.getPlatform() : "web",
          app_version: CURRENT_RELEASE.versionName,
          context: safeContext({ online: navigator.onLine, ...context })
        });
      } catch {
        // Monitoring must never interrupt the user's financial workflow.
      }
    };
    window.reportKontaError = report;
    const onError = () => report("UI_RUNTIME_ERROR", "global");
    const onRejection = () => report("UNHANDLED_PROMISE", "global");
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      delete window.reportKontaError;
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
