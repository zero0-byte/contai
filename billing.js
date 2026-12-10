// Contas do cartão de crédito: em qual fatura cai cada compra, quando ela fecha e
// quando vence. Só datas e contas, sem Firebase: é usado pelo app e pelos testes.
//
// Um cartão tem o dia de fechamento e o de vencimento. Compra feita no dia do
// fechamento (ou depois) já vai para a fatura seguinte: é o "melhor dia de compra".
// Cada fatura é chamada pelo mês em que fecha ("AAAA-MM").

const pad = n => String(n).padStart(2, "0");
const toKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const lastDay = (y, m) => new Date(y, m + 1, 0).getDate();

/** Dia `day` do mês (m de 0 a 11), ou o último dia, se o mês for mais curto. */
const dayIn = (y, m, day) => new Date(y, m, Math.min(day, lastDay(y, m)));

/** "AAAA-MM" -> { y, m } com m de 0 a 11. */
const parseMonth = month => {
  const [y, m] = month.split("-").map(Number);
  return { y, m: m - 1 };
};

export const monthOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

/** Mês "AAAA-MM" andando `n` meses (negativo volta). */
export function shiftMonth(month, n) {
  const { y, m } = parseMonth(month);
  return monthOf(new Date(y, m + n, 1));
}

/**
 * A fatura que fecha em `month`: fecha no dia de fechamento, vence no dia de vencimento
 * (no mesmo mês, se vier depois do fechamento; senão no mês seguinte) e junta as
 * compras de `startKey` (o fechamento anterior) até `endKey` (a véspera deste).
 */
export function invoiceBounds(card, month) {
  const { y, m } = parseMonth(month);
  const close = dayIn(y, m, card.closingDay);
  const prevClose = dayIn(y, m - 1, card.closingDay);
  const end = new Date(close.getFullYear(), close.getMonth(), close.getDate() - 1);
  const due = card.dueDay > card.closingDay ? dayIn(y, m, card.dueDay) : dayIn(y, m + 1, card.dueDay);
  return { month, startKey: toKey(prevClose), endKey: toKey(end), closeKey: toKey(close), dueKey: toKey(due) };
}

/** A fatura em que entra uma compra feita em `dateKey` ("AAAA-MM-DD"). */
export function invoiceFor(card, dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const close = dayIn(y, m - 1, card.closingDay);
  const month = d < close.getDate() ? monthOf(close) : monthOf(new Date(y, m, 1));
  return invoiceBounds(card, month);
}

/** A fatura aberta hoje (a que recebe as compras de hoje). */
export const openInvoice = (card, today = new Date()) => invoiceFor(card, toKey(today));

/**
 * A fatura que já fechou e ainda não venceu (a que se paga agora), ou null. Existe
 * entre o fechamento e o vencimento; no dia do vencimento ela ainda aparece.
 */
export function closedInvoice(card, today = new Date()) {
  const prev = invoiceBounds(card, shiftMonth(openInvoice(card, today).month, -1));
  return toKey(today) <= prev.dueKey ? prev : null;
}

/** Soma das compras do cartão que caem numa fatura. */
export function invoiceTotal(expenses, card, invoice) {
  const cents = expenses
    .filter(e => e.card === card.id && e.date >= invoice.startKey && e.date <= invoice.endKey)
    .reduce((sum, e) => sum + Math.round((e.amount || 0) * 100), 0);
  return cents / 100;
}

/** Dias de hoje até `key` (0 = hoje, negativo = já passou). */
export function daysUntil(key, today = new Date()) {
  const [y, m, d] = key.split("-").map(Number);
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((new Date(y, m - 1, d) - base) / 86400000);
}

/** Saneia um cartão vindo do formulário ou do banco. Lança Error legível. */
export function normalizeCard({ name, closingDay, dueDay, limit = 0 }) {
  const label = String(name || "").trim().replace(/\s+/g, " ").slice(0, 24);
  if (!label) throw new Error("Dê um nome para o cartão.");
  const close = Math.round(Number(closingDay));
  const due = Math.round(Number(dueDay));
  if (!(close >= 1 && close <= 31)) throw new Error("O dia do fechamento precisa estar entre 1 e 31.");
  if (!(due >= 1 && due <= 31)) throw new Error("O dia do vencimento precisa estar entre 1 e 31.");
  if (due === close) throw new Error("O vencimento não pode ser no mesmo dia do fechamento.");
  const value = Number(limit) || 0;
  if (value < 0 || value >= 10_000_000) throw new Error("Limite do cartão inválido.");
  return { name: label, closingDay: close, dueDay: due, limit: Math.round(value * 100) / 100 };
}

/**
 * Gastos fixos no cartão que ainda vão ser lançados, como gastos "previstos" entre
 * `startKey` e `endKey`. O app lança cada gasto fixo só quando o dia chega (e só
 * depois de `lastMonth`), mas a fatura já precisa contar com ele. Os já lançados
 * (id `fixo-{id}-{AAAA-MM}` em `expenses`) não se repetem.
 */
export function projectRecurring(recurring, expenses, startKey, endKey) {
  const launched = new Set(expenses.map(e => e.id));
  const out = [];
  for (const r of recurring) {
    if (!r.active || !r.card) continue;
    // Antes do mês em que foi cadastrado, ele não lança (Timestamp no app, texto na API REST).
    const created = r.createdAt?.toDate?.() ?? (typeof r.createdAt === "string" ? new Date(r.createdAt) : null);
    const first = created && !Number.isNaN(created.getTime()) ? monthOf(created) : "";
    for (let month = startKey.slice(0, 7); month <= endKey.slice(0, 7); month = shiftMonth(month, 1)) {
      if (month < first) continue;
      const id = `fixo-${r.id}-${month}`;
      const date = `${month}-${String(r.day).padStart(2, "0")}`;
      if (date < startKey || date > endKey || launched.has(id)) continue;
      if (r.lastMonth && month <= r.lastMonth) continue;   // mês já passou por ele: foi lançado ou apagado
      out.push({ id, date, amount: r.amount, card: r.card, category: r.category, description: r.description, recurring: r.id, projected: true });
    }
  }
  return out;
}
