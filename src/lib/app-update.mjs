const OFFICIAL_APP_ORIGIN = "https://konta-sable.vercel.app";

export function normalizeBuild(value) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function isUpdateAvailable(currentInfo, release) {
  const currentBuild = normalizeBuild(currentInfo?.build);
  const availableBuild = normalizeBuild(release?.versionCode);
  return availableBuild > currentBuild;
}

export function validateReleaseManifest(value) {
  if (!value || typeof value !== "object") throw new Error("Manifesto de atualização inválido.");
  const versionCode = normalizeBuild(value.versionCode);
  const versionName = String(value.versionName || "").trim();
  const downloadUrl = new URL(String(value.downloadUrl || ""));
  if (!versionCode || !versionName) throw new Error("Versão da atualização inválida.");
  if (downloadUrl.origin !== OFFICIAL_APP_ORIGIN || downloadUrl.protocol !== "https:") {
    throw new Error("A atualização não está no domínio oficial da Desaperta.");
  }
  if (!/^\/downloads\/[a-z0-9._-]+\.apk$/i.test(downloadUrl.pathname)) {
    throw new Error("Arquivo de atualização inválido.");
  }
  return {
    versionCode,
    versionName,
    minimumVersionCode: normalizeBuild(value.minimumVersionCode),
    mandatory: Boolean(value.mandatory),
    title: String(value.title || `Desaperta ${versionName} disponível`).slice(0, 100),
    message: String(value.message || "Uma nova versão da Desaperta está pronta.").slice(0, 500),
    downloadUrl: downloadUrl.toString(),
    sha256: /^[a-f0-9]{64}$/i.test(String(value.sha256 || "")) ? String(value.sha256).toLowerCase() : "",
    releaseNotes: Array.isArray(value.releaseNotes)
      ? value.releaseNotes.map((item) => String(item).trim()).filter(Boolean).slice(0, 8)
      : []
  };
}

