// Lembretes do Cont.Ai: todo dia às 8h (de Brasília), manda uma notificação para cada
// aparelho que ligou os lembretes, com as contas que vencem e o aviso de limite.
//
// Precisa de, no Netlify (Environment variables):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY   par gerado com `node scripts/vapid-keys.mjs`
//   VAPID_SUBJECT                          "mailto:seu@email" (contato para o serviço de push)
//   FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY   da conta de serviço do Firebase
// Sem elas, a função não faz nada.

import { connect, serviceAccountFromEnv } from "../lib/firestore-rest.mjs";
import { sendPush } from "../lib/webpush.mjs";
import { upcomingDues, dailyNotifications, cycleRange, expensesStartFor, sanitizePrefs } from "../../alerts.js";

const PROJECT_ID = "contaiapp-96e46";
const env = name => (globalThis.Netlify?.env.get(name) ?? process.env[name]);

/** Hoje em Brasília, como data local (as contas de data usam getDate/getMonth). */
function todayInBrazil(now = new Date()) {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now).split("-").map(Number);
  return new Date(y, m - 1, d);
}

const pad = n => String(n).padStart(2, "0");
const toKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const total = list => Math.round(list.reduce((s, e) => s + Math.round((e.amount || 0) * 100), 0)) / 100;

export default async function handler() {
  const account = serviceAccountFromEnv(env);
  const vapid = { publicKey: env("VAPID_PUBLIC_KEY"), privateKey: env("VAPID_PRIVATE_KEY"), subject: env("VAPID_SUBJECT") || "mailto:contato@cont.ai" };
  if (!account || !vapid.publicKey || !vapid.privateKey) {
    console.log("lembretes: variáveis não configuradas, nada a fazer");
    return new Response("not configured");
  }

  const db = await connect(account, PROJECT_ID);
  const today = todayInBrazil();
  const todayKey = toKey(today);

  // Aparelhos que ligaram as notificações, agrupados por pessoa.
  const byUser = new Map();
  for (const d of await db.group("devices")) {
    const uid = d.path.split("/")[1];
    if (!byUser.has(uid)) byUser.set(uid, []);
    byUser.get(uid).push(d);
  }

  let sent = 0, gone = 0;
  for (const [uid, devices] of byUser) {
    try {
      const base = `users/${uid}`;
      const [user, prefsDoc, recurring, cards] = await Promise.all([
        db.get(base), db.get(`${base}/reminders/prefs`), db.list(`${base}/recurring`), db.list(`${base}/cards`)
      ]);
      const prefs = sanitizePrefs(prefsDoc || {});
      const settings = user?.settings || {};
      const cycle = cycleRange(Number(settings.cycleStartDay) || 1, today);
      const from = [cycle.startKey, expensesStartFor(cards, today)].sort()[0];
      const expenses = await db.range(base, "expenses", "date", from, "9999-12-31");
      const spent = total(expenses.filter(e => e.date >= cycle.startKey && e.date <= cycle.endKey));

      const dues = upcomingDues({ recurring, cards, expenses, today, days: 7 });
      const { notifications, nextLastLimit } = dailyNotifications({
        prefs, dues, spent, limit: Number(settings.limit) || 0,
        cycleStartKey: cycle.startKey, lastLimit: prefsDoc?.lastLimit || ""
      });
      if (!notifications.length) continue;

      for (const device of devices) {
        for (const n of notifications) {
          const status = await sendPush(device, { ...n, url: "/", day: todayKey }, vapid);
          if (status === 404 || status === 410) { await db.remove(device.path); gone++; break; }
          if (status >= 400) console.warn(`lembretes: push ${status} para ${uid}`);
          else sent++;
        }
      }
      if (nextLastLimit !== (prefsDoc?.lastLimit || "")) await db.setStrings(`${base}/reminders/prefs`, { lastLimit: nextLastLimit });
    } catch (err) {
      console.error(`lembretes: ${uid}:`, err);
    }
  }
  console.log(`lembretes: ${byUser.size} pessoa(s), ${sent} notificação(ões), ${gone} aparelho(s) removido(s)`);
  return new Response("ok");
}

// 11h UTC = 8h em Brasília.
export const config = { schedule: "0 11 * * *" };
