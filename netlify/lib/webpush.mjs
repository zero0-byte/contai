// Web Push sem dependências (só Web Crypto, que o Node 20 e o Deno têm): a assinatura
// VAPID (RFC 8292) e a criptografia do conteúdo em aes128gcm (RFC 8291).

// Web Crypto do node:crypto: o Node 18 só tem o globalThis.crypto com flag.
import { webcrypto } from "node:crypto";

const enc = new TextEncoder();
const subtle = webcrypto.subtle;

export const b64url = bytes => Buffer.from(bytes).toString("base64url");
export const fromB64url = text => new Uint8Array(Buffer.from(text, "base64url"));

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

async function hmac(key, data) {
  const k = await subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await subtle.sign("HMAC", k, data));
}

/** Chave privada VAPID (32 bytes, base64url) + pública (65 bytes, base64url) -> CryptoKey de assinatura. */
async function vapidSigningKey(publicKey, privateKey) {
  const pub = fromB64url(publicKey);
  return subtle.importKey("jwk", {
    kty: "EC", crv: "P-256", ext: true,
    d: privateKey, x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65))
  }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

/** JWT ES256 que o serviço de push confere com a chave pública VAPID. */
export async function vapidToken(endpoint, { publicKey, privateKey, subject }, now = Date.now()) {
  const header = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = b64url(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject
  })));
  const key = await vapidSigningKey(publicKey, privateKey);
  const sig = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64url(new Uint8Array(sig))}`;
}

/**
 * Criptografa `payload` (texto) para a inscrição do navegador ({ keys: { p256dh, auth } }).
 * Devolve o corpo pronto para o POST: cabeçalho aes128gcm + um único registro.
 */
export async function encryptPayload(subscription, payload, { salt, localKeys } = {}) {
  const uaPublic = fromB64url(subscription.keys.p256dh);
  const authSecret = fromB64url(subscription.keys.auth);
  salt ??= webcrypto.getRandomValues(new Uint8Array(16));
  localKeys ??= await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await subtle.exportKey("raw", localKeys.publicKey));
  const uaKey = await subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: uaKey }, localKeys.privateKey, 256));

  // IKM = HKDF(auth, ecdh, "WebPush: info" || 0 || ua_public || as_public)
  const prkKey = await hmac(authSecret, ecdhSecret);
  const ikm = await hmac(prkKey, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic, [1]));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode("Content-Encoding: aes128gcm\0"), [1]))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode("Content-Encoding: nonce\0"), [1]))).slice(0, 12);

  const key = await subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  // 0x02 marca o último (e único) registro.
  const cipher = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(enc.encode(payload), [2])));
  const rs = new Uint8Array([0, 0, 16, 0]);   // tamanho do registro: 4096
  return concat(salt, rs, [asPublic.length], asPublic, cipher);
}

/**
 * Manda uma notificação. Devolve o status HTTP do serviço de push: 201 = entregue;
 * 404 ou 410 = a inscrição não existe mais (o aparelho desligou ou desinstalou).
 */
export async function sendPush(subscription, payload, vapid) {
  const body = await encryptPayload(subscription, JSON.stringify(payload));
  const res = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      authorization: `vapid t=${await vapidToken(subscription.endpoint, vapid)}, k=${vapid.publicKey}`,
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: "86400",
      urgency: "normal"
    },
    body
  });
  return res.status;
}

/** Par de chaves VAPID novo, em base64url (para o scripts/vapid-keys.mjs). */
export async function generateVapidKeys() {
  const keys = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const jwk = await subtle.exportKey("jwk", keys.privateKey);
  const pub = new Uint8Array(await subtle.exportKey("raw", keys.publicKey));
  return { publicKey: b64url(pub), privateKey: jwk.d };
}
