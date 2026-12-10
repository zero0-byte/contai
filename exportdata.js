// Monta as abas da planilha exportada a partir dos lançamentos. Separado do export.js
// (que fala com o Firebase) para dar para testar no Node.

const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

const brMoney = n => "R$ " + (Math.round(n * 100) / 100).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");

/** "Mercado (3/10)" → "Mercado": a parcela vai numa coluna própria. */
const withoutInstallment = (text, e) =>
  e.installments ? String(text || "").replace(/\s*\(\d+\/\d+\)$/, "") : String(text || "");

/**
 * data: { expenses, incomes, savings, cards, goals, catLabel(id) } → { sheets, pivot } para
 * o buildXlsx. O sinal segue o ponto de vista de quem lança: recebimento e dinheiro guardado
 * entram positivos (verde, +); gasto e dinheiro tirado do guardado, negativos (vermelho, -).
 */
export function exportSheets({ expenses = [], incomes = [], savings = [], cards = [], goals = [], catLabel = id => id }) {
  const cardName = id => cards.find(c => c.id === id)?.name || "";
  const goalName = id => goals.find(g => g.id === id)?.name || "";

  const rows = [
    ...expenses.map(e => [
      e.date, String(e.date).slice(0, 7), "Gasto", catLabel(e.category), withoutInstallment(e.description, e),
      e.card ? cardName(e.card) || "Cartão apagado" : "",
      e.installments ? `${e.installment}/${e.installments}` : "",
      e.split ? `${e.split.with} (total ${brMoney(e.split.total)})` : "",
      -e.amount
    ]),
    ...incomes.map(e => [e.date, String(e.date).slice(0, 7), "Recebimento", "", e.description || "", "", "", "", e.amount]),
    ...savings.map(e => [
      e.date, String(e.date).slice(0, 7), e.kind === "tirei" ? "Tirei do guardado" : "Guardei", goalName(e.goal),
      e.description || "", "", "", "", e.kind === "tirei" ? -e.amount : e.amount
    ])
  ].filter(r => typeof r[0] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r[0]) && Number.isFinite(Number(r[8])))
    .sort((a, b) => b[0].localeCompare(a[0]));

  const entries = {
    name: "Lançamentos",
    columns: [
      { title: "Data", type: "date", width: 12 },
      { title: "Mês", width: 10 },
      { title: "Tipo", width: 18 },
      { title: "Categoria / meta", width: 20 },
      { title: "Descrição", width: 34 },
      { title: "Cartão", width: 16 },
      { title: "Parcela", width: 11 },
      { title: "Dividido com", width: 26 },
      { title: "Valor (R$)", type: "money", width: 15 }
    ],
    rows
  };

  // Resumo por mês do calendário (dia 1 ao último dia), do mais recente para o mais antigo.
  const months = new Map();
  const month = key => {
    const m = key.slice(0, 7);
    if (!months.has(m)) months.set(m, { spent: 0, received: 0, saved: 0 });
    return months.get(m);
  };
  for (const e of expenses) if (rowOk(e)) month(e.date).spent += e.amount;
  for (const e of incomes) if (rowOk(e)) month(e.date).received += e.amount;
  for (const e of savings) if (rowOk(e)) month(e.date).saved += (e.kind === "tirei" ? -1 : 1) * e.amount;

  const summary = {
    name: "Resumo por mês",
    columns: [
      { title: "Mês", width: 16 },
      { title: "Gastos", type: "amount", width: 15 },
      { title: "Recebimentos lançados", type: "amount", width: 22 },
      { title: "Guardado no mês", type: "amount", width: 17 }
    ],
    rows: [...months.keys()].sort().reverse().map(m => {
      const v = months.get(m);
      return [`${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`, v.spent, v.received, v.saved];
    }),
    totals: true
  };

  // Tabela dinâmica: Tipo e Categoria nas linhas, Mês nas colunas, soma do Valor.
  const TYPE_ORDER = ["Recebimento", "Gasto", "Guardei", "Tirei do guardado"];
  const pivot = {
    name: "Tabela dinâmica", source: 0, at: 1,
    rows: [2, 3], cols: [1], value: 8, caption: "Soma de Valor (R$)",
    note: "Tabela dinâmica dos lançamentos. No Excel, clique nela para trocar os campos ou filtrar.",
    order: {
      1: (a, b) => a.localeCompare(b),
      2: (a, b) => TYPE_ORDER.indexOf(a) - TYPE_ORDER.indexOf(b),
      3: (a, b) => a.localeCompare(b, "pt-BR")
    }
  };

  return { sheets: [entries, summary], pivot };
}

const rowOk = e => typeof e.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && Number.isFinite(Number(e.amount));
