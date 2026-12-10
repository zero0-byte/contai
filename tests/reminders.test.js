// A função agendada inteira, com o Google e o serviço de push de mentira (fetch trocado).
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { generateVapidKeys, b64url } from "../netlify/lib/webpush.mjs";

const subtle = globalThis.crypto.subtle;
const str = v => ({ stringValue: v }), num = v => ({ doubleValue: v }), int = v => ({ integerValue: String(v) }), bool = v => ({ booleanValue: v });
const ROOT = "projects/contaiapp-96e46/databases/(default)/documents";
const docOf = (path, fields) => ({ name: `${ROOT}/${path}`, fields });

test("manda a notificação do dia, guarda o aviso de limite e tira aparelho desinstalado", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const ua = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const p256dh = b64url(new Uint8Array(await subtle.exportKey("raw", ua.publicKey)));
  Object.assign(process.env, {
    FIREBASE_CLIENT_EMAIL: "robo@contaiapp-96e46.iam.gserviceaccount.com",
    FIREBASE_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).replace(/\n/g, "\\n"),
    ...Object.fromEntries(Object.entries(await generateVapidKeys()).map(([k, v]) => [k === "publicKey" ? "VAPID_PUBLIC_KEY" : "VAPID_PRIVATE_KEY", v]))
  });

  // Hoje em Brasília: 30/09/2026 (as 11h UTC da execução).
  const realNow = Date.now;
  Date.now = () => new Date("2026-09-30T11:00:00Z").getTime();
  const RealDate = globalThis.Date;
  globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [Date.now()])); } static now() { return RealDate.parse("2026-09-30T11:00:00Z"); } };

  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    calls.push([init.method || "GET", url]);
    const json = body => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    if (url === "https://oauth2.googleapis.com/token") return json({ access_token: "tok" });
    if (url.endsWith("/documents:runQuery")) return json([
      { document: docOf("users/u1/devices/d1", { endpoint: str("https://push.example/ok"), keys: { mapValue: { fields: { p256dh: str(p256dh), auth: str(b64url(new Uint8Array(16))) } } } }) },
      { document: docOf("users/u1/devices/d2", { endpoint: str("https://push.example/gone"), keys: { mapValue: { fields: { p256dh: str(p256dh), auth: str(b64url(new Uint8Array(16))) } } } }) }
    ]);
    if (url.endsWith("/users/u1")) return json(docOf("users/u1", { settings: { mapValue: { fields: { limit: int(1000), cycleStartDay: int(1) } } } }));
    if (url.endsWith("/users/u1/reminders/prefs") && !init.method) return new Response("{}", { status: 404 });
    if (url.includes("/users/u1/recurring")) return json({ documents: [docOf("users/u1/recurring/r1", { description: str("Internet"), amount: num(100), day: int(30), active: bool(true), card: str("") })] });
    if (url.includes("/users/u1/cards")) return json({});
    if (url.endsWith("/users/u1:runQuery")) return json([{ document: docOf("users/u1/expenses/e1", { date: str("2026-09-10"), amount: num(850) }) }]);
    if (url.startsWith("https://push.example/ok")) {
      assert.match(init.headers.authorization, /^vapid t=.+, k=/);
      return new Response("", { status: 201 });
    }
    if (url.startsWith("https://push.example/gone")) return new Response("", { status: 410 });
    if (init.method === "PATCH" || init.method === "DELETE") return json({});
    throw new Error(`fetch inesperado: ${url}`);
  };

  try {
    const { default: handler } = await import("../netlify/functions/reminders.mjs");
    assert.equal(await (await handler()).text(), "ok");
  } finally {
    globalThis.fetch = realFetch;
    globalThis.Date = RealDate;
    Date.now = realNow;
  }

  // Duas notificações (vencimento de hoje e 80% do limite) para o aparelho bom.
  assert.equal(calls.filter(([, u]) => u === "https://push.example/ok").length, 2);
  // O aparelho que não existe mais foi apagado depois do primeiro 410.
  assert.deepEqual(calls.filter(([m]) => m === "DELETE").map(([, u]) => u.split("/documents/")[1]), ["users/u1/devices/d2"]);
  // O aviso de limite ficou guardado para não repetir amanhã.
  const patch = calls.find(([m]) => m === "PATCH");
  assert.match(patch[1], /users\/u1\/reminders\/prefs\?updateMask\.fieldPaths=lastLimit$/);
});
