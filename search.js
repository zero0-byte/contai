// "Buscar lançamentos": procura em todos os meses, pela descrição, pela categoria e
// pelo nome de quem dividiu o gasto. Mostra o total do que achou.

import { money, toast, slugify, catOf, dayTitle, expensesRef, incomesRef, fetchAll } from "./core.js";
import { el, openPanel } from "./panel.js";

const MAX_SHOWN = 150;

/** `onPick(entry)`: o que fazer ao tocar num resultado (abrir para editar). */
export async function openSearch(onPick) {
  openPanel("Buscar lançamentos", body => body.append(el("p", { class: "panel-lead" }, "Carregando seus lançamentos…")));
  let all;
  try {
    const [expenses, incomes] = await Promise.all([fetchAll(expensesRef()), fetchAll(incomesRef())]);
    all = [
      ...expenses.map(e => ({ ...e, kind: "gasto" })),
      ...incomes.map(e => ({ ...e, kind: "recebi" }))
    ].sort((a, b) => b.date.localeCompare(a.date));
  } catch (err) {
    console.error(err);
    toast("Não foi possível carregar os lançamentos.");
    return;
  }

  // Texto de busca de cada lançamento, sem acento: "uber transporte ana".
  const haystack = e => slugify([e.description, e.kind === "gasto" ? catOf(e.category).label : "recebido", e.split?.with]
    .filter(Boolean).join(" "));
  const indexed = all.map(e => ({ e, text: haystack(e) }));

  openPanel("Buscar lançamentos", body => {
    const input = el("input", { type: "search", placeholder: "Ex.: uber, farmácia, Ana", autocomplete: "off", class: "search-input" });
    const summary = el("p", { class: "panel-lead search-summary" });
    const results = el("div", { class: "tx-list" });

    const run = () => {
      const words = slugify(input.value).split("-").filter(Boolean);
      results.replaceChildren();
      if (!words.length) {
        summary.textContent = `${all.length} lançamentos no total. Digite para buscar.`;
        return;
      }
      const found = indexed.filter(({ text }) => words.every(w => text.includes(w))).map(x => x.e);
      const spent = found.filter(e => e.kind === "gasto").reduce((s, e) => s + e.amount, 0);
      const received = found.filter(e => e.kind === "recebi").reduce((s, e) => s + e.amount, 0);
      summary.textContent = !found.length ? "Nada encontrado."
        : [`${found.length} lançamento${found.length === 1 ? "" : "s"}`,
          spent ? `${money(spent)} gastos` : null, received ? `+${money(received)} recebidos` : null].filter(Boolean).join(" · ");

      for (const e of found.slice(0, MAX_SHOWN)) {
        const isIncome = e.kind === "recebi";
        const cat = isIncome ? { label: "Recebido", icon: "💰", color: "#4ade80" } : catOf(e.category);
        results.append(el("button", { type: "button", class: isIncome ? "tx in" : "tx", onclick: () => onPick(e) },
          el("span", { class: "tx-ico", style: `background:${cat.color}22` }, cat.icon),
          el("span", { class: "tx-main" },
            el("b", {}, e.description || cat.label),
            el("span", {}, `${dayTitle(e.date)} · ${cat.label}${e.split ? ` · com ${e.split.with}` : ""}`)),
          el("span", { class: "tx-amt" }, el("b", {}, `${isIncome ? "+" : ""}${money(e.amount)}`))
        ));
      }
      if (found.length > MAX_SHOWN) results.append(el("p", { class: "empty" }, `Mostrando os ${MAX_SHOWN} mais recentes.`));
    };

    input.addEventListener("input", run);
    body.append(input, summary, results);
    run();
    setTimeout(() => input.focus(), 250);
  });
}
