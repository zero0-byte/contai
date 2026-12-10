// "Importar extrato": lê o arquivo OFX ou CSV que o banco exporta e lança os gastos
// (e, se a pessoa quiser, as entradas como recebimentos), com prévia antes de salvar.
// A leitura do arquivo fica em statement.js.

import {
  money, toast, categories, guessCategory, ensureCategory, createExpense, createIncome,
  fetchCycle, incomesRef, fromKey, shortDate
} from "./core.js";
import { decodeFile, readStatement } from "./statement.js";
import { el, openPanel, closePanel } from "./panel.js";

const MAX_ROWS = 600;

/**
 * Abre a importação. `history`: descrição -> categoria dos gastos já lançados;
 * `cards`: cartões de crédito, para dizer que o arquivo é a fatura de um deles.
 */
export function openImport(history, cards = []) {
  let cardId = "";

  openPanel("Importar extrato", body => {
    const input = el("input", {
      type: "file", accept: ".ofx,.csv,.txt,application/x-ofx,text/csv", class: "hidden",
      onchange: async () => {
        const file = input.files[0];
        if (!file) return;
        if (file.size > 5_000_000) return toast("Arquivo grande demais. Exporte um período menor.");
        const text = decodeFile(await file.arrayBuffer());
        const parsed = readStatement(text, file.name);
        if (parsed.error) return toast(parsed.error);
        if (parsed.rows.length > MAX_ROWS) return toast(`O arquivo tem ${parsed.rows.length} lançamentos. Exporte até ${MAX_ROWS} por vez.`);
        for (const r of parsed.rows) r.category = r.kind === "gasto" ? guessCategory(r.description, history) : "";
        preview(parsed, file.name);
      }
    });
    const cardPick = cards.length > 0 && el("select", { onchange: e => { cardId = e.target.value; } },
      el("option", { value: "" }, "Não, é extrato da conta"),
      cards.map(c => el("option", { value: c.id }, `Sim, do cartão ${c.name}`)));

    body.append(
      el("p", { class: "panel-lead" },
        "No app ou no site do banco, exporte o extrato (ou a fatura do cartão) em OFX ou CSV e escolha o arquivo aqui. " +
        "Você confere tudo antes de salvar, e importar o mesmo arquivo de novo não duplica nada."),
      cardPick && el("label", { class: "field" }, el("span", {}, "É a fatura de um cartão?"), cardPick,
        el("small", { class: "hint" }, "Assim os gastos entram na fatura certa.")),
      input,
      el("button", { type: "button", class: "btn primary block", onclick: () => input.click() }, "Escolher arquivo"),
      el("p", { class: "hint" },
        "Onde achar: Nubank (fatura → exportar CSV; conta → extrato em OFX), Itaú, Bradesco, Santander, Caixa, BB e Inter " +
        "(extrato → exportar/salvar em OFX ou CSV). Nada sai do seu aparelho além dos lançamentos que você salvar.")
    );
  });

  const preview = ({ rows, skipped }, fileName) => openPanel("Confira antes de salvar", body => {
    const summary = el("p", { class: "panel-lead" });
    const save = el("button", { type: "button", class: "btn primary block" });
    const labels = el("datalist", { id: "imp-cats" },
      [...new Set([...categories.map(c => c.label), ...rows.map(r => r.category).filter(Boolean)])].map(l => el("option", { value: l })));

    const refresh = () => {
      const chosen = rows.filter(r => r.checked);
      const spent = chosen.filter(r => r.kind === "gasto");
      const got = chosen.filter(r => r.kind === "recebi");
      const sum = list => list.reduce((s, r) => s + r.amount, 0);
      summary.textContent = `${fileName}: ${rows.length} lançamento${rows.length === 1 ? "" : "s"}. ` +
        `Marcados: ${spent.length} gasto${spent.length === 1 ? "" : "s"} (${money(sum(spent))})` +
        (got.length ? ` e ${got.length} recebimento${got.length === 1 ? "" : "s"} (${money(sum(got))})` : "") + "." +
        (skipped.length ? ` ${skipped.length} linha${skipped.length === 1 ? "" : "s"} sem data ou valor ficaram de fora.` : "");
      save.textContent = `Salvar ${chosen.length} lançamento${chosen.length === 1 ? "" : "s"}`;
      save.disabled = !chosen.length;
    };

    const row = r => {
      const box = el("input", { type: "checkbox", checked: r.checked, "aria-label": "Importar",
        onchange: e => { r.checked = e.target.checked; line.classList.toggle("off", !r.checked); refresh(); } });
      const line = el("div", { class: `imp-row${r.checked ? "" : " off"}${r.kind === "recebi" ? " in" : ""}` },
        box,
        el("input", { type: "text", value: r.description, maxLength: 60, "aria-label": "Descrição", class: "imp-desc",
          oninput: e => { r.description = e.target.value; } }),
        el("b", { class: "imp-amt" }, (r.kind === "recebi" ? "+" : "") + money(r.amount)),
        el("small", { class: "imp-date" }, shortDate(fromKey(r.date))),
        r.kind === "gasto"
          ? el("input", { type: "text", value: r.category, maxLength: 24, list: "imp-cats", "aria-label": "Categoria", class: "imp-cat",
            oninput: e => { r.category = e.target.value; } })
          : el("small", { class: "imp-cat" }, "entra como recebimento"));
      return line;
    };

    const out = rows.filter(r => r.kind === "gasto");
    const inn = rows.filter(r => r.kind === "recebi");
    save.addEventListener("click", async () => {
      save.disabled = true;
      save.textContent = "Salvando…";
      try {
        const { added, repeated } = await saveRows(rows.filter(r => r.checked), cardId);
        closePanel();
        toast(`${added} lançamento${added === 1 ? "" : "s"} importado${added === 1 ? "" : "s"}` +
          (repeated ? `, ${repeated} já existia${repeated === 1 ? "" : "m"}` : "") + ".");
      } catch (err) {
        console.error(err);
        toast(err?.code ? "Não foi possível salvar. Verifique a conexão." : err.message);
        refresh();
      }
    });

    refresh();
    body.append(summary, labels,
      out.length > 0 && el("p", { class: "hist-sub" }, "Saídas"),
      out.length > 0 && el("p", { class: "hint imp-note" }, "Pagamento de fatura, aplicações e transferências entre suas contas vêm desmarcados: normalmente não são gasto novo."),
      el("div", { class: "imp-rows" }, out.map(row)),
      inn.length > 0 && el("p", { class: "hist-sub" }, "Entradas"),
      inn.length > 0 && el("p", { class: "hint imp-note" }, "Marque as que quer lançar como recebimento (freela, pix de alguém). O salário fixo do plano já conta sozinho."),
      el("div", { class: "imp-rows" }, inn.map(row)),
      save,
      el("button", { type: "button", class: "btn link block", onclick: () => openImport(history, cards) }, "Escolher outro arquivo"));
  });
}

/**
 * Lança as linhas marcadas. Cada uma tem id fixo (`key`), e as que já existem (pelo id,
 * ou com mesma data, valor e descrição, lançadas à mão) são puladas.
 */
async function saveRows(rows, cardId) {
  if (!rows.length) return { added: 0, repeated: 0 };
  const dates = rows.map(r => r.date).sort();
  const range = { startKey: dates[0], endKey: dates[dates.length - 1] };
  const [expenses, incomes] = await Promise.all([fetchCycle(range), fetchCycle(range, incomesRef())]);
  const same = (list, r) => list.findIndex(e => e.id === r.key ||
    (e.date === r.date && e.amount === r.amount && (e.description || "").toLowerCase() === r.description.trim().toLowerCase()));

  let added = 0, repeated = 0;
  for (const r of rows) {
    const list = r.kind === "gasto" ? expenses : incomes;
    const hit = same(list, r);
    if (hit >= 0) { list.splice(hit, 1); repeated++; continue; }
    const data = { amount: r.amount, date: r.date, description: r.description.trim().slice(0, 60) };
    if (r.kind === "gasto") {
      await createExpense({ ...data, category: await ensureCategory(r.category || "Outros"), card: cardId }, r.key);
    } else {
      await createIncome(data, r.key);
    }
    added++;
  }
  return { added, repeated };
}
