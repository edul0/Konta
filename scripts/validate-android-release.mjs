import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

// Run on Linux/CI with the Android SDK configured. Never publish a debug APK.
const [previousApk, releaseApk] = process.argv.slice(2);
if (!previousApk || !releaseApk || !existsSync(previousApk) || !existsSync(releaseApk)) {
  throw new Error("Uso: node scripts/validate-android-release.mjs APK_ANTERIOR APK_RELEASE");
}
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!sdk) throw new Error("Configure ANDROID_HOME para validar a release com as ferramentas oficiais.");
const apksigner = join(sdk, "build-tools", "36.0.0", "apksigner");
const apkanalyzer = join(sdk, "cmdline-tools", "latest", "bin", "apkanalyzer");
function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.error || result.status !== 0) throw new Error(`Falha na validação: ${command}. ${result.stderr || result.error?.message || ""}`);
  return result.stdout.trim();
}
function inspect(apk) {
  const verified = run(apksigner, ["verify", "--print-certs", apk]);
  const certificates = [...verified.matchAll(/^Signer #\d+ certificate SHA-256 digest:\s*([a-f\d]+)$/gim)].map((match) => match[1].toLowerCase()).sort();
  if (!certificates.length) throw new Error("Não foi possível identificar o certificado de assinatura.");
  return {
    certificates,
    applicationId: run(apkanalyzer, ["manifest", "application-id", apk]),
    versionCode: Number(run(apkanalyzer, ["manifest", "version-code", apk])),
    debuggable: run(apkanalyzer, ["manifest", "debuggable", apk]) === "true"
  };
}
const previous = inspect(previousApk);
const release = inspect(releaseApk);
if (release.debuggable) throw new Error("APK debug não pode substituir a release pública.");
if (release.applicationId !== previous.applicationId) throw new Error("O applicationId mudou; o APK não atualizará a instalação existente.");
if (JSON.stringify(release.certificates) !== JSON.stringify(previous.certificates)) throw new Error("A chave de assinatura difere da release anterior. Publicação bloqueada.");
if (!Number.isFinite(release.versionCode) || release.versionCode <= previous.versionCode) throw new Error("versionCode precisa ser maior que o da release anterior.");
console.log(JSON.stringify({ valid: true, applicationId: release.applicationId, previousVersionCode: previous.versionCode, releaseVersionCode: release.versionCode }));
