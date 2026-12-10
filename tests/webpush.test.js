import { test } from "node:test";
import assert from "node:assert/strict";
import { encryptPayload, vapidToken, generateVapidKeys, b64url, fromB64url } from "../netlify/lib/webpush.mjs";

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const hmac = async (key, data) => new Uint8Array(await subtle.sign("HMAC",
  await subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), data));
const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };

/** O lado do navegador (RFC 8291): decifra o que o servidor mandou. */
async function decrypt(body, uaKeys, authSecret) {
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const asPublic = body.slice(21, 21 + idlen);
  const cipher = body.slice(21 + idlen);
  const uaPublic = new Uint8Array(await subtle.exportKey("raw", uaKeys.publicKey));
  const asKey = await subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: asKey }, uaKeys.privateKey, 256));
  const ikm = await hmac(await hmac(authSecret, ecdh), cat(enc.encode("WebPush: info\0"), uaPublic, asPublic, [1]));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode("Content-Encoding: aes128gcm\0"), [1]))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode("Content-Encoding: nonce\0"), [1]))).slice(0, 12);
  const key = await subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, cipher));
  assert.equal(plain[plain.length - 1], 2);
  return new TextDecoder().decode(plain.slice(0, -1));
}

test("o navegador consegue decifrar a notificação", async () => {
  const uaKeys = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const sub = { keys: { p256dh: b64url(new Uint8Array(await subtle.exportKey("raw", uaKeys.publicKey))), auth: b64url(auth) } };
  const text = JSON.stringify({ title: "Amanhã vence: Fatura Nubank", body: "R$ 540,00 · ção" });
  const body = await encryptPayload(sub, text);
  assert.equal(body.slice(16, 20).join(","), "0,0,16,0");
  assert.equal(await decrypt(body, uaKeys, auth), text);
});

test("o token VAPID é um JWT ES256 válido para a chave pública", async () => {
  const vapid = { ...(await generateVapidKeys()), subject: "mailto:teste@example.com" };
  assert.equal(fromB64url(vapid.publicKey).length, 65);
  const jwt = await vapidToken("https://fcm.googleapis.com/fcm/send/abc", vapid, 1_700_000_000_000);
  const [h, p, s] = jwt.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(p, "base64url")), { aud: "https://fcm.googleapis.com", exp: 1_700_000_000 + 43200, sub: "mailto:teste@example.com" });
  const pub = await subtle.importKey("raw", fromB64url(vapid.publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, fromB64url(s), enc.encode(`${h}.${p}`)));
});
