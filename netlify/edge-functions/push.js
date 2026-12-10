// GET /api/push: o app pergunta se as notificações estão configuradas no servidor e pega
// a chave pública VAPID para inscrever o aparelho. Quem manda as notificações é a função
// agendada netlify/functions/reminders.mjs.

export default function handler() {
  const publicKey = Netlify.env.get("VAPID_PUBLIC_KEY") || "";
  const enabled = Boolean(publicKey && Netlify.env.get("VAPID_PRIVATE_KEY")
    && Netlify.env.get("FIREBASE_CLIENT_EMAIL") && Netlify.env.get("FIREBASE_PRIVATE_KEY"));
  return new Response(JSON.stringify({ enabled, publicKey: enabled ? publicKey : "" }), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

export const config = { path: "/api/push" };
