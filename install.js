// Popup que ensina a colocar o Cont.Ai na tela inicial do celular.
// Aparece sozinho uma vez por aparelho; depois só pelo link em "Meu dinheiro".

import { $ } from "./core.js";

const SEEN_KEY = "contai.install_seen";

const ua = navigator.userAgent;
// iPad com iPadOS se apresenta como Mac; o toque denuncia.
const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(ua);
const isInstalled = () =>
  window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

const seen = {
  get: () => { try { return localStorage.getItem(SEEN_KEY) === "1"; } catch { return false; } },
  set: () => { try { localStorage.setItem(SEEN_KEY, "1"); } catch {} }
};

// Chrome no Android oferece a instalação por este evento; guardado para o botão "Instalar agora".
let installPrompt = null;
window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault();
  installPrompt = e;
  $("install-now").classList.remove("hidden");
});
window.addEventListener("appinstalled", () => {
  seen.set();
  closeInstall();
});

function showSteps(os) {
  for (const btn of $("install-os").children) btn.setAttribute("aria-pressed", String(btn.dataset.os === os));
  $("install-steps-iphone").classList.toggle("hidden", os !== "iphone");
  $("install-steps-android").classList.toggle("hidden", os !== "android");
  $("install-now").classList.toggle("hidden", os !== "android" || !installPrompt);
}

export function openInstall() {
  showSteps(isAndroid ? "android" : "iphone");
  $("install-done").classList.toggle("hidden", !isInstalled());
  $("install-backdrop").classList.remove("hidden");
  $("install").classList.remove("hidden");
}

function closeInstall() {
  seen.set();
  $("install").classList.add("hidden");
  $("install-backdrop").classList.add("hidden");
}

/** Na primeira visita pelo navegador do celular, abre o passo a passo. */
export function maybeShowInstallTip() {
  if ((isIOS || isAndroid) && !isInstalled() && !seen.get()) openInstall();
}

export function initInstall() {
  for (const btn of $("install-os").children) {
    btn.addEventListener("click", () => showSteps(btn.dataset.os));
  }
  $("install-ok").addEventListener("click", closeInstall);
  $("install-backdrop").addEventListener("click", closeInstall);
  $("install-now").addEventListener("click", async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    installPrompt = null;
    $("install-now").classList.add("hidden");
    if (outcome === "accepted") closeInstall();
  });
}

export const isInstallOpen = () => !$("install").classList.contains("hidden");
export { closeInstall };
