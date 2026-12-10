// Comparação de cada categoria com o período anterior (card "Por categoria").
// Sem dependências, para rodar também nos testes (node --test).

const DAY = 86400000;
const pad = n => String(n).padStart(2, "0");
const toKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const midnight = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/**
 * Até que dia do período anterior a comparação vai. Com o período aberto ainda em
 * andamento, só até o mesmo ponto (5 dias de mês contra os 5 primeiros do anterior);
 * senão, o período anterior inteiro. `partial` diz se cortou.
 */
export function compareCutoff(cycle, prev, today = new Date()) {
  const now = midnight(today);
  if (now < cycle.start || now > cycle.end) return { endKey: prev.endKey, partial: false };
  const elapsed = Math.round((now - cycle.start) / DAY);
  const cut = new Date(prev.start.getFullYear(), prev.start.getMonth(), prev.start.getDate() + elapsed);
  return cut >= prev.end
    ? { endKey: prev.endKey, partial: false }
    : { endKey: toKey(cut), partial: true, day: cut.getDate() };
}

/** Soma por categoria dos gastos até `endKey` (inclusive). `catId` diz a categoria de cada gasto. */
export function totalsByCategory(expenses, catId, endKey) {
  const sums = new Map();
  for (const e of expenses) {
    if (endKey && e.date > endKey) continue;
    const id = catId(e);
    sums.set(id, (sums.get(id) || 0) + (e.amount || 0));
  }
  return sums;
}

/**
 * Diferença de uma categoria contra o período anterior. `dir`: "up" (gastou mais, ruim),
 * "down" (gastou menos, bom) ou "same". `pct` só existe quando havia gasto antes.
 */
export function categoryDiff(now, before) {
  const diff = Math.round(((now || 0) - (before || 0)) * 100) / 100;
  const dir = Math.abs(diff) < 0.01 ? "same" : diff > 0 ? "up" : "down";
  const pct = before > 0 ? Math.round((diff / before) * 100) : null;
  return { diff, dir, pct, isNew: !(before > 0) && now > 0 };
}
