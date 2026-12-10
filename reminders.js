// Tela "Lembretes": o que vence nos próximos dias, o que avisar e as notificações neste
// aparelho. As notificações saem da função agendada (netlify/functions/reminders.mjs),
// mesmo com o app fechado; o aviso ao abrir o app (remindOnOpen) funciona sem elas.

import {
  money, toast, fetchCycle, fetchRecurring, fromKey, shortDate, todayKey,
  loadReminderPrefs, saveReminderPrefs, saveDevice, removeDevice
} from "./core.js";
import { upcomingDues, expensesStartFor, whenText } from "./alerts.js";
import { el, openPanel } from "./panel.js";

const errorText = err => (err?.code ? "Não foi possível salvar. Verifique a conexão." : err.message);

/** Vencimentos de hoje até daqui a `days` dias (gastos fixos e faturas dos cartões). */
async function loadDues(cards, days) {
  const today = new Date();
  const [recurring, expenses] = await Promise.all([
    fetchRecurring(),
    cards.length ? fetchCycle({ startKey: expensesStartFor(cards, today), endKey: "9999-12-31" }) : []
  ]);
  return upcomingDues({ recurring, cards, expenses, today, days });
}

/* ---- Notificações neste aparelho (Web Push) ---- */

const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

/** A chave pública do servidor, ou "" se as notificações não estiverem configuradas lá. */
async function serverKey() {
  try {
    const res = await fetch("/api/push", { cache: "no-store" });
    const { enabled, publicKey } = res.ok ? await res.json() : {};
    return enabled ? publicKey : "";
  } catch {
    return "";
  }
}

const keyBytes = b64 => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

async function currentSubscription() {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

async function turnOn(publicKey) {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Sem permissão, o app não consegue mandar notificações. Libere nos ajustes do celular.");
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  await saveDevice(sub);
}

async function turnOff() {
  const sub = await currentSubscription();
  if (!sub) return;
  await removeDevice(sub.endpoint);
  await sub.unsubscribe();
}

/** Bloco das notificações: explica o que falta ou mostra o botão de ligar/desligar. */
async function pushSection(refresh) {
  const box = el("div", { class: "rem-push" }, el("p", { class: "hint" }, "Conferindo este aparelho…"));
  const say = (...nodes) => box.replaceChildren(...nodes);

  if (!pushSupported()) {
    say(el("p", { class: "note" }, isIOS() && !isStandalone()
      ? "No iPhone, as notificações só funcionam com o Cont.Ai instalado na tela de início (menu ☰ → Instalar no celular), no iOS 16.4 ou mais novo. Depois abra por lá e volte aqui."
      : "Este navegador não recebe notificações. Os avisos aparecem quando você abrir o app."));
    return box;
  }
  const publicKey = await serverKey();
  if (!publicKey) {
    say(el("p", { class: "note" }, "As notificações ainda não foram configuradas no servidor. Por enquanto, os avisos aparecem quando você abrir o app."));
    return box;
  }
  const sub = Notification.permission === "granted" ? await currentSubscription() : null;
  if (sub) {
    say(
      el("p", { class: "rem-on" }, "🔔 Notificações ligadas neste aparelho, todo dia às 8h quando houver aviso."),
      el("button", { type: "button", class: "btn ghost block", onclick: async () => {
        try { await turnOff(); toast("Notificações desligadas neste aparelho."); refresh(); }
        catch (err) { console.error(err); toast(errorText(err)); }
      } }, "Desligar neste aparelho"));
  } else {
    const btn = el("button", { type: "button", class: "btn primary block", onclick: async () => {
      btn.disabled = true;
      try { await turnOn(publicKey); toast("Pronto: as notificações chegam mesmo com o app fechado."); refresh(); }
      catch (err) { console.error(err); toast(errorText(err)); btn.disabled = false; }
    } }, "Ligar notificações neste aparelho");
    say(Notification.permission === "denied"
      ? el("p", { class: "note" }, "As notificações do Cont.Ai estão bloqueadas neste aparelho. Libere nos ajustes do celular (ou do navegador) e volte aqui.")
      : btn);
  }
  return box;
}

/* ---- Tela ---- */

export async function openReminders(cards) {
  openPanel("Lembretes", body => body.append(el("p", { class: "panel-lead" }, "Carregando…")));
  let prefs, dues;
  try {
    [prefs, dues] = await Promise.all([loadReminderPrefs(), loadDues(cards, 7)]);
  } catch (err) {
    console.error(err);
    return openPanel("Lembretes", body => body.append(el("p", { class: "panel-lead" }, errorText(err))));
  }

  const refresh = () => openReminders(cards);
  const push = await pushSection(refresh);

  openPanel("Lembretes", body => {
    body.append(el("p", { class: "panel-lead" },
      "O app avisa das contas fixas e das faturas do cartão que vão vencer, e quando você chega perto do limite do mês."));

    body.append(el("p", { class: "hist-sub" }, "Próximos 7 dias"));
    if (!dues.length) body.append(el("p", { class: "empty" }, "Nada vencendo nos próximos 7 dias."));
    for (const d of dues) {
      body.append(el("div", { class: `rem-due${d.days <= 1 ? " soon" : ""}` },
        el("span", { class: "rem-ico" }, d.kind === "fatura" ? "💳" : "🔁"),
        el("span", { class: "tx-main" }, el("b", {}, d.name), el("span", {}, `${whenText(d.days)} · ${shortDate(fromKey(d.dueKey))}`)),
        el("b", {}, money(d.amount))));
    }

    const save = async patch => {
      try { prefs = await saveReminderPrefs({ ...prefs, ...patch }); }
      catch (err) { console.error(err); toast(errorText(err)); }
    };
    const toggle = (key, label, hint) => el("label", { class: "switch-row" },
      el("span", {}, label, el("small", {}, hint)),
      el("input", { type: "checkbox", class: "switch", role: "switch", checked: prefs[key],
        onchange: e => save({ [key]: e.target.checked }) }));
    const before = el("select", { onchange: e => save({ daysBefore: Number(e.target.value) }) },
      [0, 1, 2, 3, 5, 7].map(n => el("option", { value: n }, n === 0 ? "Só no dia" : n === 1 ? "1 dia antes (e no dia)" : `${n} dias antes (e no dia)`)));
    before.value = String(prefs.daysBefore);

    body.append(
      el("p", { class: "hist-sub" }, "O que avisar"),
      el("div", { class: "field" }, toggle("bills", "Contas fixas", "Aluguel, internet, assinaturas (as do cartão vão na fatura)")),
      el("div", { class: "field" }, toggle("cards", "Faturas do cartão", "Quanto vai pagar e quando vence")),
      el("div", { class: "field" }, toggle("limit", "Limite do mês", "Ao chegar a 80% e ao passar do limite, uma vez cada")),
      el("label", { class: "field" }, el("span", {}, "Avisar"), before),
      el("p", { class: "hist-sub" }, "Neste aparelho"),
      push);
  });
}

/* ---- Aviso ao abrir o app ---- */

/**
 * Uma vez por dia, ao abrir, avisa o que vence hoje ou amanhã. Funciona sem as
 * notificações (e sem servidor), então vale para todo mundo.
 */
export async function remindOnOpen(cards) {
  const key = "contai.reminded";
  try { if (localStorage.getItem(key) === todayKey()) return; } catch { return; }
  try {
    const prefs = await loadReminderPrefs();
    const dues = (await loadDues(cards, 1)).filter(d => (d.kind === "fixo" ? prefs.bills : prefs.cards));
    try { localStorage.setItem(key, todayKey()); } catch {}
    if (!dues.length) return;
    const first = dues[0];
    toast(dues.length === 1
      ? `🔔 ${whenText(first.days)} vence: ${first.name}, ${money(first.amount)}`
      : `🔔 ${dues.length} contas vencem até amanhã: ${dues.map(d => d.name).join(", ")}`);
  } catch (err) {
    console.warn("lembretes:", err);
  }
}
