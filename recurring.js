// Tela "Gastos fixos": contas que se repetem todo mês (aluguel, internet, assinaturas).
// O lançamento em si é feito por runRecurring (core.js) sempre que o app abre.

import {
  money, toast, catOf, categories, ensureCategory,
  fetchRecurring, createRecurring, saveRecurring, removeRecurring, runRecurring
} from "./core.js";
import { el, openPanel, moneyField, readMoney, field } from "./panel.js";

const errorText = err => (err?.code ? "Não foi possível salvar. Verifique a conexão." : err.message);

// Cartões de crédito da pessoa, para o gasto fixo que cai no cartão (ex.: Netflix).
let cards = [];

export async function openRecurring(cardList = cards) {
  cards = cardList;
  openPanel("Gastos fixos", body => body.append(el("p", { class: "panel-lead" }, "Carregando…")));
  let list;
  try {
    list = await fetchRecurring();
  } catch (err) {
    console.error(err);
    return openPanel("Gastos fixos", body => body.append(el("p", { class: "panel-lead" }, errorText(err))));
  }

  openPanel("Gastos fixos", body => {
    body.append(el("p", { class: "panel-lead" },
      "Contas que se repetem todo mês. Quando chega o dia, o app lança o gasto sozinho (na próxima vez que for aberto)."));

    if (!list.length) body.append(el("p", { class: "empty" }, "Nenhum gasto fixo ainda."));
    for (const r of list) {
      const cat = catOf(r.category);
      body.append(el("button", { type: "button", class: `tx${r.active ? "" : " paused"}`, onclick: () => openForm(r) },
        el("span", { class: "tx-ico", style: `background:${cat.color}22` }, cat.icon),
        el("span", { class: "tx-main" },
          el("b", {}, r.description),
          el("span", {}, `todo dia ${r.day} · ${cat.label}${cardName(r.card)}${r.active ? "" : " · pausado"}`)),
        el("span", { class: "tx-amt" }, el("b", {}, money(r.amount)))
      ));
    }
    const monthly = list.filter(r => r.active).reduce((s, r) => s + r.amount, 0);
    if (monthly) body.append(el("p", { class: "panel-foot" }, `Total por mês: ${money(monthly)}`));
    body.append(el("button", { type: "button", class: "btn primary block", onclick: () => openForm(null) }, "+ Novo gasto fixo"));
  });
}

const cardName = id => {
  const card = id && cards.find(c => c.id === id);
  return card ? ` · 💳 ${card.name}` : "";
};

function openForm(item) {
  const editing = Boolean(item);
  openPanel(editing ? "Editar gasto fixo" : "Novo gasto fixo", body => {
    const description = el("input", { type: "text", maxLength: 60, placeholder: "Ex.: aluguel, internet, Netflix", value: item?.description || "" });
    const amount = moneyField(item?.amount || 0);
    const category = el("input", { type: "text", maxLength: 24, list: "rec-cats", placeholder: "Ex.: Moradia, Contas",
      value: item ? catOf(item.category).label : "" });
    const day = el("select", {}, Array.from({ length: 28 }, (_, i) => el("option", { value: i + 1 }, `dia ${i + 1}`)));
    day.value = String(item?.day || Math.min(28, new Date().getDate()));
    const active = el("input", { type: "checkbox", class: "switch", role: "switch", checked: item ? item.active : true });
    const card = el("select", {},
      el("option", { value: "" }, "Dinheiro, Pix, débito ou boleto"),
      cards.map(c => el("option", { value: c.id }, `Cartão ${c.name}`)));
    card.value = cards.some(c => c.id === item?.card) ? item.card : "";
    const error = el("p", { class: "error hidden" });
    const save = el("button", { type: "submit", class: "btn primary" }, "Salvar");

    const form = el("form", {
      onsubmit: async e => {
        e.preventDefault();
        save.disabled = true;
        error.classList.add("hidden");
        try {
          if (!category.value.trim()) throw new Error("Escolha ou crie uma categoria.");
          const data = {
            description: description.value, amount: readMoney(amount),
            category: await ensureCategory(category.value), day: Number(day.value), active: active.checked,
            card: card.value
          };
          if (editing) await saveRecurring(item.id, data);
          else await createRecurring(data);
          // Se o dia deste já chegou, o lançamento sai agora mesmo.
          const launched = await runRecurring();
          toast(launched ? `Salvo. ${launched} lançamento${launched > 1 ? "s" : ""} feito${launched > 1 ? "s" : ""} agora.` : "Gasto fixo salvo.");
          openRecurring();
        } catch (err) {
          console.error(err);
          error.textContent = errorText(err);
          error.classList.remove("hidden");
          save.disabled = false;
        }
      }
    },
      field("O que é", description),
      field("Valor por mês", amount),
      field("Categoria", category),
      el("datalist", { id: "rec-cats" }, categories.map(c => el("option", { value: c.label }))),
      cards.length > 0 && field("Como paga?", card),
      field("Todo mês, no", day, editing ? null : "Se o dia já passou neste mês, o primeiro lançamento é no mês que vem."),
      editing && el("div", { class: "field" },
        el("label", { class: "switch-row" }, el("span", {}, "Ativo", el("small", {}, "Desligado, ele fica pausado e não lança.")), active)),
      error,
      el("div", { class: "sheet-actions" },
        editing && el("button", {
          type: "button", class: "btn danger",
          onclick: async () => {
            if (!confirm("Excluir este gasto fixo? Os lançamentos que ele já fez continuam.")) return;
            try { await removeRecurring(item.id); toast("Gasto fixo excluído."); openRecurring(); }
            catch (err) { toast(errorText(err)); }
          }
        }, "Excluir"),
        el("button", { type: "button", class: "btn ghost", onclick: () => openRecurring() }, "Voltar"),
        save)
    );
    body.append(form);
  });
}
