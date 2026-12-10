// Tela "Comparar meses": gasto dos últimos 6 períodos contra o limite, uma tabela com
// gasto e guardado de cada um, e as categorias que mais subiram em relação ao anterior.
//
// Um gráfico só (gasto x limite, uma escala); o guardado fica na tabela, porque é outra
// grandeza. Uma cor para as barras; o vermelho de alerta só aparece, com ícone e texto,
// no período que passou do limite.

import {
  money, toast, budget, catOf, total, signedSaving,
  cycleOf, shiftCycle, fetchCycle
} from "./core.js";
import { el, openPanel } from "./panel.js";

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
/** Nome curto do período pelo mês em que ele termina (o do pagamento seguinte). */
const cycleName = c => `${MONTHS[c.start.getMonth()]}/${String(c.start.getFullYear()).slice(2)}`;

export async function openHistory(savings) {
  openPanel("Comparar meses", body => body.append(el("p", { class: "panel-lead" }, "Carregando os últimos 6 meses…")));

  const current = cycleOf(new Date());
  const cycles = [5, 4, 3, 2, 1, 0].map(back => shiftCycle(current, -back));
  let expenses;
  try {
    expenses = await Promise.all(cycles.map(c => fetchCycle(c)));
  } catch (err) {
    console.error(err);
    toast("Não foi possível carregar o histórico.");
    return;
  }

  const limit = budget();
  const rows = cycles.map((c, i) => {
    const inCycle = s => s.date >= c.startKey && s.date <= c.endKey;
    return {
      cycle: c, name: cycleName(c), list: expenses[i],
      spent: total(expenses[i]),
      saved: savings.filter(inCycle).reduce((sum, s) => sum + signedSaving(s), 0)
    };
  });

  openPanel("Comparar meses", body => renderHistory(body, rows, limit));
}

/**
 * Desenha a tela: gráfico, tabela e categorias que mudaram. `rows`: um item por período,
 * do mais antigo ao atual, com { cycle, name, list, spent, saved }.
 */
export function renderHistory(body, rows, limit) {
  const max = Math.max(limit, ...rows.map(r => r.spent), 1);
  const readout = el("p", { class: "chart-readout", "aria-live": "polite" });
  const show = r => {
    const over = r.spent > limit;
    readout.replaceChildren(
      el("b", {}, r.name), ` · ${money(r.spent)} gastos`,
      limit ? el("span", { class: over ? "chart-over" : "" }, over ? ` · ⚠ ${money(r.spent - limit)} acima do limite` : ` · ${Math.round((r.spent / limit) * 100)}% do limite`) : ""
    );
    bars.querySelectorAll(".chart-col").forEach(col => col.classList.toggle("active", col.dataset.key === r.cycle.startKey));
  };

  const bars = el("div", { class: "chart-bars", role: "img", "aria-label": "Gasto por mês nos últimos 6 meses" },
    limit ? el("div", { class: "chart-limit", style: `bottom:${(limit / max) * 100}%` }, el("span", {}, `limite ${money(limit)}`)) : "",
    rows.map(r => {
      const col = el("button", { type: "button", class: "chart-col", onclick: () => show(r), "aria-label": `${r.name}: ${money(r.spent)}` },
        el("div", { class: "chart-track" },
          el("div", { class: `chart-bar${r.spent > limit ? " over" : ""}`, style: `height:${(r.spent / max) * 100}%` })),
        el("span", { class: "chart-x" }, r.name));
      col.dataset.key = r.cycle.startKey;
      return col;
    })
  );

  body.append(el("h3", { class: "chart-title" }, "Quanto você gastou por mês"), readout, bars);
  show(rows[rows.length - 1]);

  // Tabela: os mesmos números, sem depender de cor ou de tocar nas barras.
  body.append(el("table", { class: "hist-table" },
    el("thead", {}, el("tr", {}, el("th", {}, "Mês"), el("th", {}, "Gasto"), el("th", {}, "Guardado"))),
    el("tbody", {}, [...rows].reverse().map(r => el("tr", {},
      el("td", {}, r.name),
      el("td", { class: r.spent > limit ? "chart-over" : "" }, money(r.spent)),
      el("td", {}, r.saved ? money(r.saved) : "—"))))
  ));

  // Categorias que mais subiram do mês anterior para o atual.
  const [prev, now] = rows.slice(-2);
  const byCat = list => list.reduce((m, e) => m.set(catOf(e.category).id, (m.get(catOf(e.category).id) || 0) + e.amount), new Map());
  const before = byCat(prev.list), after = byCat(now.list);
  const changes = [...new Set([...before.keys(), ...after.keys()])]
    .map(id => ({ cat: catOf(id), diff: (after.get(id) || 0) - (before.get(id) || 0), now: after.get(id) || 0 }))
    .filter(c => Math.abs(c.diff) >= 0.01)
    .sort((a, b) => b.diff - a.diff);
  const up = changes.filter(c => c.diff > 0).slice(0, 3);
  const down = changes.filter(c => c.diff < 0).slice(-3).reverse();

  body.append(el("h3", { class: "chart-title" }, `${now.name} comparado com ${prev.name}`));
  if (!up.length && !down.length) {
    body.append(el("p", { class: "panel-lead" }, "Ainda não há gastos para comparar."));
  } else {
    const line = (c, sign) => el("div", { class: "hist-change" },
      el("span", {}, `${c.cat.icon} ${c.cat.label}`),
      el("b", { class: sign > 0 ? "up" : "down" }, `${sign > 0 ? "▲ +" : "▼ −"}${money(Math.abs(c.diff))}`));
    if (up.length) body.append(el("p", { class: "hist-sub" }, "Subiram"), ...up.map(c => line(c, 1)));
    if (down.length) body.append(el("p", { class: "hist-sub" }, "Caíram"), ...down.map(c => line(c, -1)));
  }
}
