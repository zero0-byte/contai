// Trava opcional com Face ID / digital (WebAuthn, autenticador do próprio aparelho).
//
// É uma trava de tela: impede quem pegar o celular desbloqueado de ver as finanças.
// Não protege os dados no servidor (isso é o login) e vale só neste aparelho: a chave
// criada pelo Face ID/digital fica no celular, e o id dela fica em localStorage.

import { $ } from "./core.js";

const KEY = "contai.lock";
const RELOCK_AFTER_MS = 60_000;   // fora do app por mais de 1 minuto: pede de novo

const toB64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const random = n => crypto.getRandomValues(new Uint8Array(n));

const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; } };
export const lockEnabled = () => Boolean(read()?.id);

/** O aparelho tem Face ID, Touch ID ou digital disponível para sites? */
export async function lockAvailable() {
  try {
    return Boolean(window.PublicKeyCredential &&
      await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}

/** Liga a trava: o celular pede o Face ID/digital para criar a chave deste app. */
export async function enableLock(email) {
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: random(32),
      rp: { name: "Cont.Ai", id: location.hostname },
      user: { id: random(16), name: email || "cont.ai", displayName: email || "Cont.Ai" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
      timeout: 60_000
    }
  });
  localStorage.setItem(KEY, JSON.stringify({ id: toB64(cred.rawId) }));
}

export function disableLock() {
  try { localStorage.removeItem(KEY); } catch {}
  hideLock();
}

/** Pede o Face ID/digital. Devolve true se a pessoa foi reconhecida. */
async function verify() {
  const { id } = read() || {};
  if (!id) return true;
  await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      allowCredentials: [{ type: "public-key", id: fromB64(id) }],
      userVerification: "required",
      timeout: 60_000
    }
  });
  return true;
}

function showLock() {
  $("lock-error").classList.add("hidden");
  $("lock-screen").classList.remove("hidden");
}

function hideLock() {
  $("lock-screen").classList.add("hidden");
}

async function unlock(silent = false) {
  const btn = $("lock-unlock");
  btn.disabled = true;
  try {
    if (await verify()) hideLock();
  } catch (err) {
    // Cancelado ou não reconhecido: a tela continua travada. A tentativa automática, ao
    // abrir, costuma ser recusada pelo Safari (ele exige um toque): aí não há erro a mostrar.
    if (!silent && err?.name !== "AbortError") {
      $("lock-error").textContent = err?.name === "NotAllowedError"
        ? "Não foi possível confirmar. Toque em Desbloquear para tentar de novo."
        : "Face ID/digital indisponível agora. Tente de novo.";
      $("lock-error").classList.remove("hidden");
    }
  } finally {
    btn.disabled = false;
  }
}

/**
 * Começa travado (se a trava estiver ligada) e trava de novo quando o app fica mais de
 * 1 minuto em segundo plano. `onEscape`: entrar com e-mail e senha (sai da conta).
 */
export function initLock(onEscape) {
  $("lock-unlock").addEventListener("click", () => unlock());
  $("lock-escape").addEventListener("click", onEscape);

  // Registrado sempre: a trava pode ser ligada no meio do uso.
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (!lockEnabled()) return;
    if (document.visibilityState === "hidden") hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > RELOCK_AFTER_MS) { showLock(); unlock(true); }
  });

  if (lockEnabled()) {
    showLock();
    unlock(true);   // tenta direto; se o aparelho exigir um toque, fica o botão
  }
}
