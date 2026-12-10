// Ponte entre o chat do app e a API da Anthropic.
//
// A chave da API fica só aqui, na variável de ambiente ANTHROPIC_API_KEY do Netlify;
// o navegador nunca a vê. Só passa quem está logado no Firebase, com o e-mail confirmado
// e listado em CHAT_ALLOWED_EMAILS (separados por vírgula; "*" libera qualquer conta logada).
// O modelo e os limites são decididos aqui, não pelo navegador.

// Chat desligado a pedido do Vini (30/09/2026). Para religar, troque para true:
// o botão 💬 e o passo dele no tour voltam sozinhos.
const CHAT_ENABLED = false;

const MODEL = "claude-opus-5";
const MAX_TOKENS = 8000;
const MAX_MESSAGES = 60;
const MAX_SYSTEM_CHARS = 60_000;
const MAX_BODY_CHARS = 600_000;
// Só as ferramentas do app (chat.js). Assim ninguém usa a chave para outras coisas,
// como ferramentas do servidor da Anthropic que cobram à parte.
const ALLOWED_TOOLS = new Set([
  "lancar_gasto", "lancar_recebimento", "editar_gasto", "excluir_gasto", "ajustar_plano", "consultar_ciclo"
]);

// Configuração pública do app web do Firebase (a mesma que está em core.js).
const FIREBASE_API_KEY = "AIzaSyB2gxg2c5SfPJTIfF-PsI1m1AUvGdtMUXQ";
const APP_ORIGIN = "https://appcontai.netlify.app";

const fail = (status, message) =>
  new Response(JSON.stringify({ error: { message } }), {
    status,
    // x-contai-error avisa o app que a mensagem é desta função e pode ir direto para a tela.
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-contai-error": "1" }
  });

/** Confere o token de login do Firebase e devolve o usuário, ou null. */
async function firebaseUser(idToken) {
  if (!idToken) return null;
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_API_KEY}`, {
    method: "POST",
    headers: { "content-type": "application/json", referer: `${APP_ORIGIN}/` },
    body: JSON.stringify({ idToken })
  });
  if (!res.ok) return null;
  const user = (await res.json()).users?.[0];
  return user?.localId ? user : null;
}

function isAllowed(email) {
  const list = (Netlify.env.get("CHAT_ALLOWED_EMAILS") || "")
    .split(",").map(e => e.trim().toLowerCase()).filter(Boolean);
  return list.includes("*") || (Boolean(email) && list.includes(email.toLowerCase()));
}

export default async function handler(request) {
  const apiKey = CHAT_ENABLED ? Netlify.env.get("ANTHROPIC_API_KEY") : "";

  // GET: o app pergunta se o chat está configurado, para mostrar ou esconder o botão 💬.
  if (request.method === "GET") {
    return new Response(JSON.stringify({ enabled: Boolean(apiKey) }), {
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
    });
  }
  if (request.method !== "POST") return fail(405, "Use POST.");

  if (!CHAT_ENABLED) return fail(503, "O chat está desligado.");
  if (!apiKey) return fail(503, "O chat ainda não foi configurado: falta a chave da Anthropic no Netlify.");

  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const user = await firebaseUser(token);
  if (!user) return fail(401, "Sua sessão expirou. Saia e entre de novo no app.");
  // Sem e-mail confirmado, qualquer um poderia criar conta com o e-mail de outra pessoa.
  if (!user.emailVerified) return fail(403, "Confirme seu e-mail para usar o chat.");
  if (!isAllowed(user.email)) return fail(403, "O chat com o Claude ainda não está liberado para a sua conta.");

  let body;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_CHARS) return fail(413, "Conversa grande demais. Limpe o histórico do chat.");
    body = JSON.parse(raw);
  } catch { return fail(400, "Pedido inválido."); }
  if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > MAX_MESSAGES
      || !body.messages.every(m => m && (m.role === "user" || m.role === "assistant"))) {
    return fail(400, "Conversa inválida.");
  }
  const tools = Array.isArray(body.tools) ? body.tools : undefined;
  if (tools && !tools.every(t => t && ALLOWED_TOOLS.has(t.name) && t.input_schema && !t.type)) {
    return fail(400, "Ferramenta inválida.");
  }

  const upstream = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-beta": "server-side-fallback-2026-07-01"
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      stream: true,
      system: String(body.system || "").slice(0, MAX_SYSTEM_CHARS),
      messages: body.messages,
      tools,
      // Pensa antes de responder, sem gastar tokens à toa numa conversa curta.
      output_config: { effort: "low" },
      // Se um classificador recusar, o servidor da Anthropic reencaminha sozinho.
      fallbacks: "default"
    })
  });

  // O stream da Anthropic (ou o erro dela) volta para o app como veio.
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      "content-type": upstream.headers.get("content-type") || "text/event-stream",
      "cache-control": "no-store"
    }
  });
}

export const config = { path: "/api/chat" };
