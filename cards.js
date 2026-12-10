// Tela "Cartões e faturas": os cartões de crédito da pessoa, quanto já tem na fatura
// aberta, a fatura fechada que falta pagar e o limite usado. As contas de datas
// (qual fatura, quando fecha, quando vence) ficam em billing.js.

import {
  money, toast, catOf, fetchCycle, fetchRecurring, createCard, saveCard, removeCard, fromKey, shortDate,
  todayKey, ensureCategory, createExpense, saveExpense, removeExpense
} from "./core.js";
import {
  invoiceBounds, openInvoice, closedInvoice, invoiceTotal, daysUntil, shiftMonth, projectRecurring
} from "./billing.js";
import { el, openPanel, closePanel, moneyField, readMoney, field } from "./panel.js";

const errorText = err => (err?.code ? "Não foi possível salvar. Verifique a conexão." : err.message);
const dateLabel = key => shortDate(fromKey(key));

/** "hoje", "amanhã", "em 5 dias", "há 2 dias". */
export function whenLabel(key, today = new Date()) {
  const n = daysUntil(key, today);
  if (n === 0) return "hoje";
  if (n === 1) return "amanhã";
  return n > 0 ? `em ${n} dias` : `há ${-n} dia${n === -1 ? "" : "s"}`;
}

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho",
  "agosto", "setembro", "outubro", "novembro", "dezembro"];
const invoiceName = month => `Fatura de ${MONTHS[Number(month.slice(5, 7)) - 1]}`;

// Ajuste manual da fatura: um gasto comum no cartão, com id fixo por cartão e fatura,
// que cobre a diferença entre as compras lançadas e o valor que a pessoa digitou
// (algo que ela esqueceu de lançar). Por ser um gasto, conta no mês e no limite.
const adjustId = (card, month) => `ajuste-${card.id}-${month}`;

// Os cartões vêm do onSnapshot do app (sempre a versão atual); `pick` abre um gasto
// para editar, ao tocar numa compra da fatura.
let getCards = () => [];
let pick = () => {};
// Gastos fixos, para contar na fatura os que caem no cartão e ainda não foram lançados.
let recurring = [];

export function openCards(cardsGetter, pickEntry) {
  getCards = cardsGetter;
  pick = pickEntry;
  return showCards();
}

/** A lista de cartões. `quiet`: sem "Carregando…" (ao voltar de outra tela, para não piscar). */
async function showCards({ quiet = false } = {}) {
  const cards = getCards();
  if (!cards.length) return openPanel("Cartões e faturas", body => {
    body.append(
      el("p", { class: "panel-lead" },
        "Cadastre seu cartão de crédito com o dia em que a fatura fecha e o dia em que vence. " +
        "Ao lançar um gasto, escolha o cartão, e o app mostra quanto já tem em cada fatura."),
      el("button", { type: "button", class: "btn primary block", onclick: () => openForm(null) }, "+ Cadastrar cartão"));
  });

  if (!quiet) openPanel("Cartões e faturas", body => body.append(el("p", { class: "panel-lead" }, "Carregando…")));
  const today = new Date();
  const views = cards.map(card => ({ card, open: openInvoice(card, today), closed: closedInvoice(card, today) }));
  const from = views.map(v => (v.closed || v.open).startKey).sort()[0];
  let expenses;
  try {
    // Até o fim dos tempos: parcelas futuras também ocupam o limite.
    [expenses, recurring] = await Promise.all([fetchCycle({ startKey: from, endKey: "9999-12-31" }), fetchRecurring()]);
    // Os gastos fixos no cartão até o fim das faturas abertas, mesmo antes de o dia chegar.
    const until = views.map(v => v.open.endKey).sort().pop();
    expenses.push(...projectRecurring(recurring, expenses, from, until));
  } catch (err) {
    console.error(err);
    return openPanel("Cartões e faturas", body => body.append(el("p", { class: "panel-lead" }, errorText(err))));
  }

  openPanel("Cartões e faturas", body => {
    body.append(el("p", { class: "panel-lead" },
      "Os gastos no cartão contam no mês em que você comprou. Aqui você vê quanto vai chegar em cada fatura."));

    for (const { card, open, closed } of views) {
      const openSum = invoiceTotal(expenses, card, open);
      const closedSum = closed ? invoiceTotal(expenses, card, closed) : 0;
      const used = expenses
        .filter(e => e.card === card.id && e.date >= (closed || open).startKey)
        .reduce((s, e) => s + e.amount, 0);
      const pct = card.limit ? Math.min(100, (used / card.limit) * 100) : 0;

      body.append(el("button", { type: "button", class: "card-box", onclick: () => openInvoiceView(card, open.month) },
        el("div", { class: "card-head" }, el("b", {}, `💳 ${card.name}`),
          el("span", {}, `fecha dia ${card.closingDay} · vence dia ${card.dueDay}`)),
        closed && el("div", { class: `card-line due${daysUntil(closed.dueKey, today) <= 3 ? " soon" : ""}` },
          el("span", {}, `Fatura fechada · vence ${dateLabel(closed.dueKey)} (${whenLabel(closed.dueKey, today)})`),
          el("b", {}, money(closedSum))),
        el("div", { class: "card-line" },
          el("span", {}, `Fatura aberta · fecha ${dateLabel(open.closeKey)}`),
          el("b", {}, money(openSum))),
        card.limit > 0 && el("div", { class: "card-limit" },
          el("div", { class: "bar thin" }, el("div", {
            class: `bar-fill${pct >= 100 ? " over" : pct >= 80 ? " warn" : ""}`, style: `width:${pct}%`
          })),
          el("small", {}, `Limite usado: ${money(used)} de ${money(card.limit)} · livre ${money(Math.max(0, card.limit - used))}`))
      ));
    }
    body.append(
      el("p", { class: "hint" }, "Os gastos fixos no cartão já contam na fatura antes do dia de serem lançados. O limite usado é uma estimativa: soma as compras ainda não pagas, com as parcelas futuras."),
      el("button", { type: "button", class: "btn primary block", onclick: () => openForm(null) }, "+ Cadastrar cartão"));
  });
}

/**
 * Uma fatura do cartão, com as compras. As setas andam entre os meses: aí a tela
 * atual fica até a outra fatura chegar (trocar por "Carregando…" fazia a aba piscar).
 */
async function openInvoiceView(card, month, { quiet = false } = {}) {
  const inv = invoiceBounds(card, month);
  const title = `${card.name}: ${invoiceName(month)}`;
  if (!quiet) openPanel(title, body => body.append(el("p", { class: "panel-lead" }, "Carregando…")));
  let items;
  try {
    const found = await fetchCycle({ startKey: inv.startKey, endKey: inv.endKey });
    items = [...found, ...projectRecurring(recurring, found, inv.startKey, inv.endKey)]
      .filter(e => e.card === card.id)
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch (err) {
    console.error(err);
    return openPanel(title, body => body.append(el("p", { class: "panel-lead" }, errorText(err))));
  }

  const adjust = items.find(e => e.id === adjustId(card, month)) || null;
  const today = new Date();
  const status = daysUntil(inv.closeKey, today) > 0 ? `Aberta · fecha ${dateLabel(inv.closeKey)}`
    : daysUntil(inv.dueKey, today) >= 0 ? `Fechada · vence ${dateLabel(inv.dueKey)} (${whenLabel(inv.dueKey, today)})`
    : `Venceu em ${dateLabel(inv.dueKey)}`;

  openPanel(title, body => {
    const go = n => e => {
      for (const b of body.querySelectorAll(".invoice-nav button")) b.disabled = true;
      openInvoiceView(card, shiftMonth(month, n), { quiet: true });
    };
    body.append(
      el("div", { class: "invoice-nav" },
        el("button", { type: "button", class: "icon-btn", "aria-label": "Fatura anterior", onclick: go(-1) }, "‹"),
        el("div", {}, el("b", {}, money(invoiceTotal(items, card, inv))), el("small", {}, status)),
        el("button", { type: "button", class: "icon-btn", "aria-label": "Próxima fatura", onclick: go(1) }, "›")),
      el("p", { class: "hint" }, `Compras de ${dateLabel(inv.startKey)} a ${dateLabel(inv.endKey)}. Vence ${dateLabel(inv.dueKey)}.`),
      el("button", { type: "button", class: "btn ghost block invoice-adjust", onclick: () => openAdjust(card, month, items, adjust) },
        adjust ? "✏️ Mudar o valor da fatura" : "✏️ Ajustar o valor da fatura"));

    if (!items.length) body.append(el("p", { class: "empty" }, "Nenhuma compra nesta fatura."));
    for (const e of items) {
      const cat = catOf(e.category);
      // O gasto fixo previsto ainda não existe: tocar só explica.
      const open = e === adjust ? () => openAdjust(card, month, items, adjust)
        : e.projected
        ? () => toast(`Gasto fixo: é lançado sozinho no dia ${dateLabel(e.date)}. Para mudar, use Gastos fixos no menu.`)
        : () => { closePanel(); pick({ ...e, kind: "gasto" }); };
      body.append(el("button", { type: "button", class: `tx${e.projected ? " projected" : ""}`, onclick: open },
        el("span", { class: "tx-ico", style: `background:${cat.color}22` }, cat.icon),
        el("span", { class: "tx-main" }, el("b", {}, e.description || cat.label),
          el("span", {}, `${dateLabel(e.date)} · ${e === adjust ? "valor que faltava lançar" : e.projected ? "gasto fixo, previsto" : cat.label}`)),
        el("span", { class: "tx-amt" }, el("b", {}, money(e.amount)))));
    }

    body.append(el("div", { class: "sheet-actions" },
      el("button", { type: "button", class: "btn ghost", onclick: () => showCards({ quiet: true }) }, "Voltar"),
      el("button", { type: "button", class: "btn ghost", onclick: () => openForm(card) }, "Editar cartão")));
  });
}

/**
 * Digitar o valor certo da fatura. A diferença para as compras lançadas vira (ou
 * atualiza) o gasto "Ajuste da fatura"; o mesmo valor das compras apaga o ajuste.
 */
function openAdjust(card, month, items, adjust) {
  const inv = invoiceBounds(card, month);
  const back = () => openInvoiceView(card, month, { quiet: true });
  const current = invoiceTotal(items, card, inv);
  const launched = Math.round((current - (adjust?.amount || 0)) * 100) / 100;

  openPanel(`${card.name}: ajustar fatura`, body => {
    const value = moneyField(current);
    const error = el("p", { class: "error hidden" });
    const save = el("button", { type: "submit", class: "btn primary" }, "Salvar");
    const fail = text => {
      error.textContent = text;
      error.classList.remove("hidden");
      save.disabled = false;
    };

    body.append(
      el("p", { class: "panel-lead" },
        "Esqueceu de lançar alguma compra? Digite o valor que veio na fatura. " +
        "A diferença entra como \"Ajuste da fatura\", conta no mês e no limite do cartão, e dá para mudar ou desfazer depois."),
      el("p", { class: "hint" }, `Compras lançadas nesta fatura: ${money(launched)}.`),
      el("form", {
        onsubmit: async e => {
          e.preventDefault();
          save.disabled = true;
          error.classList.add("hidden");
          const diff = Math.round((readMoney(value) - launched) * 100) / 100;
          if (diff < 0) return fail(`O valor é menor que as compras já lançadas (${money(launched)}). Para diminuir, corrija ou apague uma das compras.`);
          try {
            if (diff === 0) {
              if (adjust) await removeExpense(adjust.id, adjust);
            } else {
              // Dentro da fatura e nunca no futuro: o ajuste aparece no mês de hoje.
              const today = todayKey();
              const date = today < inv.startKey ? inv.startKey : today > inv.endKey ? inv.endKey : today;
              const data = {
                amount: diff, date, card: card.id,
                description: `Ajuste da fatura ${card.name}`.slice(0, 60),
                category: adjust?.category || await ensureCategory("Outros")
              };
              if (adjust) await saveExpense(adjust.id, data, adjust);
              else await createExpense(data, adjustId(card, month));
            }
            toast(diff === 0 ? "Ajuste removido." : "Fatura ajustada.");
            back();
          } catch (err) {
            console.error(err);
            fail(errorText(err));
          }
        }
      },
        field("Valor da fatura", value),
        error,
        el("div", { class: "sheet-actions" },
          adjust && el("button", {
            type: "button", class: "btn danger",
            onclick: async () => {
              try { await removeExpense(adjust.id, adjust); toast("Ajuste removido."); back(); }
              catch (err) { toast(errorText(err)); }
            }
          }, "Desfazer ajuste"),
          el("button", { type: "button", class: "btn ghost", onclick: back }, "Voltar"),
          save)));
  });
}

function openForm(card) {
  const editing = Boolean(card);
  openPanel(editing ? "Editar cartão" : "Novo cartão", body => {
    const days = selected => {
      const s = el("select", {}, Array.from({ length: 31 }, (_, i) => el("option", { value: i + 1 }, `dia ${i + 1}`)));
      s.value = String(selected);
      return s;
    };
    const name = el("input", { type: "text", maxLength: 24, placeholder: "Ex.: Nubank, Itaú", value: card?.name || "" });
    const closing = days(card?.closingDay || 1);
    const due = days(card?.dueDay || 8);
    const limit = moneyField(card?.limit || 0);
    const error = el("p", { class: "error hidden" });
    const save = el("button", { type: "submit", class: "btn primary" }, "Salvar");

    body.append(el("form", {
      onsubmit: async e => {
        e.preventDefault();
        save.disabled = true;
        error.classList.add("hidden");
        try {
          const data = { name: name.value, closingDay: Number(closing.value), dueDay: Number(due.value), limit: readMoney(limit) };
          if (editing) await saveCard(card.id, data);
          else await createCard(data);
          toast("Cartão salvo.");
          // O onSnapshot do app já tem o cartão novo (a gravação passa pelo aparelho antes).
          showCards();
        } catch (err) {
          console.error(err);
          error.textContent = errorText(err);
          error.classList.remove("hidden");
          save.disabled = false;
        }
      }
    },
      field("Nome do cartão", name),
      field("A fatura fecha no", closing, "Compras a partir desse dia já vão para a fatura do mês seguinte."),
      field("E vence no", due),
      field("Limite do cartão (opcional)", limit),
      error,
      el("div", { class: "sheet-actions" },
        editing && el("button", {
          type: "button", class: "btn danger",
          onclick: async () => {
            if (!confirm(`Excluir o cartão "${card.name}"? Os gastos feitos nele continuam, como à vista.`)) return;
            try { await removeCard(card.id); toast("Cartão excluído."); showCards(); }
            catch (err) { toast(errorText(err)); }
          }
        }, "Excluir"),
        el("button", { type: "button", class: "btn ghost", onclick: () => showCards({ quiet: true }) }, "Voltar"),
        save)
    ));
  });
}
