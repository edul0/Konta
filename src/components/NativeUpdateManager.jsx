import { useCallback, useEffect, useState } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import { CheckCircle2, Download, ShieldCheck, Sparkles, X } from "lucide-react";
import { isUpdateAvailable, validateReleaseManifest } from "../lib/app-update.mjs";
import { CURRENT_RELEASE } from "../lib/release-info.mjs";

const UPDATE_MANIFEST_URL = "https://konta-sable.vercel.app/app-update.json";
const LAST_SEEN_RELEASE_KEY = "konta-last-seen-release";

export default function NativeUpdateManager() {
  const [installed, setInstalled] = useState(null);
  const [available, setAvailable] = useState(null);
  const [showWhatsNew, setShowWhatsNew] = useState(false);
  const [openingDownload, setOpeningDownload] = useState(false);

  const checkForUpdate = useCallback(async () => {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return;
    try {
      const info = await CapacitorApp.getInfo();
      setInstalled(info);
      const seen = localStorage.getItem(LAST_SEEN_RELEASE_KEY);
      const installedKey = `${info.build}:${info.version}`;
      if (seen !== installedKey) setShowWhatsNew(true);
      const response = await fetch(`${UPDATE_MANIFEST_URL}?t=${Date.now()}`, {
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      if (!response.ok) throw new Error("Não foi possível consultar a versão disponível.");
      const release = validateReleaseManifest(await response.json());
      const snoozedUntil = Number(localStorage.getItem(`konta-update-snoozed:${release.versionCode}`) || 0);
      setAvailable(isUpdateAvailable(info, release) && (release.mandatory || snoozedUntil < Date.now()) ? release : null);
    } catch (error) {
      console.warn("Desaperta update check failed", error);
    }
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return undefined;
    checkForUpdate();
    let listener;
    CapacitorApp.addListener("appStateChange", ({ isActive }) => {
      if (isActive) checkForUpdate();
    }).then((registered) => { listener = registered; });
    const interval = window.setInterval(checkForUpdate, 6 * 60 * 60 * 1000);
    return () => {
      window.clearInterval(interval);
      listener?.remove();
    };
  }, [checkForUpdate]);

  useEffect(() => {
    const openReleaseNotes = () => setShowWhatsNew(true);
    window.addEventListener("konta:show-release-notes", openReleaseNotes);
    return () => window.removeEventListener("konta:show-release-notes", openReleaseNotes);
  }, []);

  const dismissWhatsNew = () => {
    const key = `${installed?.build || CURRENT_RELEASE.versionCode}:${installed?.version || CURRENT_RELEASE.versionName}`;
    localStorage.setItem(LAST_SEEN_RELEASE_KEY, key);
    setShowWhatsNew(false);
  };

  const downloadUpdate = async () => {
    if (!available || openingDownload) return;
    setOpeningDownload(true);
    try {
      await Browser.open({ url: available.downloadUrl, presentationStyle: "popover" });
    } finally {
      setOpeningDownload(false);
    }
  };

  const snoozeUpdate = () => {
    if (!available) return;
    localStorage.setItem(`konta-update-snoozed:${available.versionCode}`, String(Date.now() + 24 * 60 * 60 * 1000));
    setAvailable(null);
  };

  if (available) return <div className="modal-overlay native-update-overlay" role="dialog" aria-modal="true" aria-labelledby="update-title">
    <section className="connect-modal native-update-card">
      {!available.mandatory && <button className="modal-close" type="button" onClick={snoozeUpdate} aria-label="Lembrar amanhã"><X size={18}/></button>}
      <div className="modal-icon"><Download size={23}/></div>
      <p className="eyebrow">ATUALIZAÇÃO DISPONÍVEL</p>
      <h2 id="update-title">{available.title}</h2>
      <p className="modal-copy">{available.message}</p>
      <div className="update-version-row"><span>Instalada <b>{installed?.version || "—"}</b></span><span>Nova <b>{available.versionName}</b></span></div>
      {!!available.releaseNotes.length && <ul className="update-notes">{available.releaseNotes.map((note)=><li key={note}><CheckCircle2 size={16}/><span>{note}</span></li>)}</ul>}
      <button className="auth-submit update-download" type="button" disabled={openingDownload} onClick={downloadUpdate}><Download size={18}/>{openingDownload ? "Abrindo download…" : "Baixar atualização segura"}</button>
      {!available.mandatory && <button className="secondary-form-button" type="button" onClick={snoozeUpdate}>Lembrar amanhã</button>}
      <small className="secure-caption"><ShieldCheck size={12}/> APK entregue por konta-sable.vercel.app. O Android pedirá sua confirmação final.</small>
    </section>
  </div>;

  if (showWhatsNew) return <div className="modal-overlay native-update-overlay" role="dialog" aria-modal="true" aria-labelledby="whats-new-title">
    <section className="connect-modal native-update-card whats-new-card">
      <button className="modal-close" type="button" onClick={dismissWhatsNew} aria-label="Fechar novidades"><X size={18}/></button>
      <div className="modal-icon"><Sparkles size={23}/></div>
      <p className="eyebrow">O QUE HÁ DE NOVO</p>
      <h2 id="whats-new-title">{CURRENT_RELEASE.title}</h2>
      <span className="release-version">Desaperta {installed?.version || CURRENT_RELEASE.versionName}</span>
      <ul className="update-notes">{CURRENT_RELEASE.releaseNotes.map((note)=><li key={note}><CheckCircle2 size={16}/><span>{note}</span></li>)}</ul>
      <button className="auth-submit" type="button" onClick={dismissWhatsNew}>Continuar para a Desaperta</button>
    </section>
  </div>;

  return null;
}
