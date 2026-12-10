// Lembretes: o que vence nos próximos dias (gastos fixos e faturas do cartão) e o aviso
// de limite do mês. Só contas, sem Firebase: é usado pelo app (tela Lembretes e aviso ao
// abrir) e pela função agendada do Netlify que manda as notificações.

import { invoiceBounds, openInvoice, closedInvoice, invoiceTotal, daysUntil, shiftMonth, projectRecurring } from "./billing.js";

const pad = n => String(n).padStart(2, "0");
const toKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const money = v => brl.format(v || 0);

export const DEFAULT_PREFS = { bills: true, cards: true, limit: true, daysBefore: 1 };

/** Preferências salvas (ou nada) -> preferências completas e válidas. */
export function sanitizePrefs(raw = {}) {
  const days = Math.round(Number(raw.daysBefore));
  return {
    bills: raw.bills !== false,
    cards: raw.cards !== false,
    limit: raw.limit !== false,
    daysBefore: days >= 0 && days <= 7 ? days : DEFAULT_PREFS.daysBefore
  };
}

/** O mês do usuário (ciclo) que contém `today`, com a virada no dia `startDay`. */
export function cycleRange(startDay, today = new Date()) {
  const start = today.getDate() >= startDay
    ? new Date(today.getFullYear(), today.getMonth(), startDay)
    : new Date(today.getFullYear(), today.getMonth() - 1, startDay);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, startDay - 1);
  return { startKey: toKey(start), endKey: toKey(end) };
}

/** A próxima data (hoje ou depois) com o dia `day` do mês. */
function nextDay(day, today) {
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const here = new Date(base.getFullYear(), base.getMonth(), day);
  return here >= base ? here : new Date(base.getFullYear(), base.getMonth() + 1, day);
}

/**
 * De onde buscar os gastos para saber o valor das faturas que vencem nos próximos
 * `days` dias: o começo da fatura mais antiga que pode vencer nesse prazo.
 */
export function expensesStartFor(cards, today = new Date()) {
  const starts = cards.map(c => (closedInvoice(c, today) || openInvoice(c, today)).startKey);
  return starts.sort()[0] || toKey(today);
}

/**
 * O que vence de hoje até daqui a `days` dias, do mais próximo ao mais distante:
 *   { kind: "fixo" | "fatura", dueKey, days, name, amount }
 * Gasto fixo pago no cartão fica de fora: ele já está na fatura. `expenses` precisa
 * cobrir as faturas (ver expensesStartFor).
 */
export function upcomingDues({ recurring = [], cards = [], expenses = [], today = new Date(), days = 7 }) {
  const list = [];
  for (const r of recurring) {
    if (!r.active || r.card) continue;
    const due = toKey(nextDay(r.day, today));
    const n = daysUntil(due, today);
    if (n <= days) list.push({ kind: "fixo", dueKey: due, days: n, name: r.description, amount: r.amount });
  }
  // Gastos fixos no cartão que ainda não foram lançados também pesam na fatura.
  const invoices = cards.flatMap(card => {
    const open = openInvoice(card, today);
    return [closedInvoice(card, today), open, invoiceBounds(card, shiftMonth(open.month, 1))].filter(Boolean);
  });
  if (invoices.length) {
    const from = invoices.map(i => i.startKey).sort()[0], to = invoices.map(i => i.endKey).sort().pop();
    expenses = [...expenses, ...projectRecurring(recurring, expenses, from, to)];
  }
  for (const card of cards) {
    const open = openInvoice(card, today);
    // A fatura fechada que falta pagar e a aberta (pode fechar e vencer dentro do prazo).
    for (const inv of [closedInvoice(card, today), open, invoiceBounds(card, shiftMonth(open.month, 1))]) {
      if (!inv) continue;
      const n = daysUntil(inv.dueKey, today);
      if (n < 0 || n > days) continue;
      const amount = invoiceTotal(expenses, card, inv);
      if (amount > 0) list.push({ kind: "fatura", dueKey: inv.dueKey, days: n, name: `Fatura ${card.name}`, amount });
    }
  }
  return list.sort((a, b) => a.days - b.days || b.amount - a.amount);
}

export const whenText = n => (n === 0 ? "Hoje" : n === 1 ? "Amanhã" : `Em ${n} dias`);

/** Nível do limite do mês: 0, 80 (perto) ou 100 (passou). */
export const limitLevel = (spent, limit) => (limit > 0 ? (spent > limit ? 100 : spent >= limit * 0.8 ? 80 : 0) : 0);

/**
 * As notificações do dia para uma pessoa:
 * - vencimentos que caem exatamente daqui a `daysBefore` dias, e os de hoje;
 * - o limite, quando passa de um nível (80% ou 100%) que ainda não foi avisado neste
 *   mês. `lastLimit` é "início do ciclo|nível" do último aviso; `nextLastLimit` é o novo.
 */
export function dailyNotifications({ prefs, dues, spent, limit, cycleStartKey, lastLimit = "" }) {
  const p = sanitizePrefs(prefs);
  const out = [];
  const due = dues.filter(d => (d.kind === "fixo" ? p.bills : p.cards) && (d.days === 0 || d.days === p.daysBefore));
  if (due.length) {
    const first = due[0];
    out.push({
      tag: "vencimentos",
      title: due.length === 1 ? `${whenText(first.days)} vence: ${first.name}` : `${due.length} contas vencendo`,
      body: due.map(d => `${whenText(d.days)}: ${d.name}, ${money(d.amount)}`).join("\n")
    });
  }

  let nextLastLimit = lastLimit;
  const level = p.limit ? limitLevel(spent, limit) : 0;
  const [lastCycle, lastLevel] = String(lastLimit).split("|");
  const already = lastCycle === cycleStartKey ? Number(lastLevel) || 0 : 0;
  if (level > already) {
    out.push({
      tag: "limite",
      title: level === 100 ? "Você passou do limite do mês" : "Você já usou 80% do limite do mês",
      body: level === 100
        ? `Gastou ${money(spent)} de ${money(limit)}: ${money(spent - limit)} a mais.`
        : `Gastou ${money(spent)} de ${money(limit)}. Ainda pode gastar ${money(limit - spent)}.`
    });
    nextLastLimit = `${cycleStartKey}|${level}`;
  }
  return { notifications: out, nextLastLimit };
}
