import test from "node:test";
import assert from "node:assert/strict";
import { isUpdateAvailable, normalizeBuild, validateReleaseManifest } from "./app-update.mjs";

test("compara atualizações pelo versionCode do Android", () => {
  assert.equal(isUpdateAvailable({ build: "6" }, { versionCode: 7 }), true);
  assert.equal(isUpdateAvailable({ build: "6" }, { versionCode: 6 }), false);
  assert.equal(isUpdateAvailable({ build: "6" }, { versionCode: 5 }), false);
});

test("aceita somente APK servido pelo domínio oficial", () => {
  const release = validateReleaseManifest({
    versionCode: 7,
    versionName: "1.0.0-beta.7",
    downloadUrl: "https://konta-sable.vercel.app/downloads/Konta-latest.apk",
    releaseNotes: ["Novo painel"]
  });
  assert.equal(release.versionCode, 7);
  assert.deepEqual(release.releaseNotes, ["Novo painel"]);
  assert.throws(() => validateReleaseManifest({
    versionCode: 7,
    versionName: "1.0.0-beta.7",
    downloadUrl: "https://site-falso.example/Konta.apk"
  }), /domínio oficial/);
});

test("normaliza códigos de versão inesperados sem liberar downgrade", () => {
  assert.equal(normalizeBuild("06"), 6);
  assert.equal(normalizeBuild("inválido"), 0);
  assert.equal(isUpdateAvailable({ build: "6" }, { versionCode: "inválido" }), false);
});

