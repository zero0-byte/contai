// Firestore pela API REST, com a conta de serviço do Firebase (acesso de administrador:
// as regras do Firestore não valem aqui). Sem dependências: o token é um JWT RS256
// assinado com Web Crypto e trocado por um token de acesso do Google.

import { webcrypto as crypto } from "node:crypto";

const enc = new TextEncoder();
const b64url = data => Buffer.from(typeof data === "string" ? enc.encode(data) : data).toString("base64url");

/** Conta de serviço das variáveis FIREBASE_CLIENT_EMAIL e FIREBASE_PRIVATE_KEY. */
export function serviceAccountFromEnv(env) {
  const email = env("FIREBASE_CLIENT_EMAIL");
  // No painel do Netlify as quebras de linha da chave costumam virar "\n" literais.
  const key = (env("FIREBASE_PRIVATE_KEY") || "").replace(/\\n/g, "\n");
  return email && key.includes("PRIVATE KEY") ? { email, key } : null;
}

async function accessToken({ email, key }) {
  const der = Buffer.from(key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, ""), "base64");
  const signer = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({
    iss: email, scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600
  }))}`;
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signer, enc.encode(unsigned)));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(sig)}` })
  });
  if (!res.ok) throw new Error(`token do Google: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

/** Valor do Firestore REST -> valor JS. */
export function fromValue(v) {
  if (!v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("nullValue" in v) return null;
  if ("mapValue" in v) return fromFields(v.mapValue.fields || {});
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromValue);
  return null;
}
export const fromFields = fields => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, fromValue(v)]));

/** Documento REST -> { id, path, ...campos }. `path` é relativo a /documents. */
const toDoc = d => {
  const path = d.name.split("/documents/")[1];
  return { id: path.split("/").pop(), path, ...fromFields(d.fields || {}) };
};

export async function connect(account, projectId) {
  const token = await accessToken(account);
  const root = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
  const call = async (url, init = {}) => {
    const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...init.headers } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Firestore ${res.status}: ${await res.text()}`);
    return res.json();
  };
  const runQuery = async (parent, structuredQuery) =>
    ((await call(`${root}${parent ? `/${parent}` : ""}:runQuery`, { method: "POST", body: JSON.stringify({ structuredQuery }) })) || [])
      .filter(r => r.document).map(r => toDoc(r.document));

  return {
    /** Um documento, ou null. */
    get: async path => {
      const d = await call(`${root}/${path}`);
      return d ? toDoc(d) : null;
    },
    /** Todos os documentos de uma coleção (até 1000). */
    list: async path => ((await call(`${root}/${path}?pageSize=1000`))?.documents || []).map(toDoc),
    /** Todos os documentos com esse id de coleção, em qualquer usuário. */
    group: collectionId => runQuery("", { from: [{ collectionId, allDescendants: true }] }),
    /** Documentos de `collection` dentro de `parent` com `field` entre `from` e `to`. */
    range: (parent, collectionId, field, from, to) => runQuery(parent, {
      from: [{ collectionId }],
      where: { compositeFilter: { op: "AND", filters: [
        { fieldFilter: { field: { fieldPath: field }, op: "GREATER_THAN_OR_EQUAL", value: { stringValue: from } } },
        { fieldFilter: { field: { fieldPath: field }, op: "LESS_THAN_OR_EQUAL", value: { stringValue: to } } }
      ] } }
    }),
    /** Grava campos de texto (cria o documento se não existir). */
    setStrings: (path, data) => call(
      `${root}/${path}?${Object.keys(data).map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&")}`,
      { method: "PATCH", body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, { stringValue: v }])) }) }),
    remove: path => call(`${root}/${path}`, { method: "DELETE" })
  };
}
