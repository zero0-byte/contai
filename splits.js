// "Contas divididas": quanto cada pessoa te deve (ou você deve a ela) pelos gastos
// divididos em aberto, e o botão para acertar (zerar) a conta. E os convites: gastos
// que alguém dividiu com o seu e-mail, para aceitar ou recusar.

import {
  money, toast, dayTitle, fetchOpenSplits, splitBalances, settleSplits,
  acceptShare, declineShare, ensureCategory, categories, catOf
} from "./core.js";
import { el, openPanel, closePanel } from "./panel.js";

/** Como está o convite de um gasto que eu dividi por e-mail. */
function shareNote(e) {
  if (!e.split?.email) return "";
  const status = { pending: "esperando aceitar", accepted: "aceitou", declined: "recusou" }[e.share?.status];
  return status ? ` · ${e.split.email} ${status}` : ` · convite para ${e.split.email}`;
}

/** `onPick(entry)`: abrir um gasto da lista para editar. */
export async function openSplits(onPick) {
  openPanel("Contas divididas", body => body.append(el("p", { class: "panel-lead" }, "Carregando…")));
  let people;
  try {
    people = splitBalances(await fetchOpenSplits());
  } catch (err) {
    console.error(err);
    toast("Não foi possível carregar as contas divididas.");
    return;
  }

  openPanel("Contas divididas", body => {
    body.append(el("p", { class: "panel-lead" },
      "Gastos que você dividiu e ainda não acertou. Quando a pessoa pagar (ou você pagar), toque em Acertar."));
    if (!people.length) {
      body.append(el("p", { class: "empty" }, "Nenhuma conta em aberto. Para dividir um gasto, ligue \"Dividi com alguém\" ao lançar."));
      return;
    }

    for (const p of people) {
      const text = p.balance > 0 ? `${p.name} te deve` : p.balance < 0 ? `Você deve para ${p.name}` : `Você e ${p.name} estão quites`;
      body.append(el("div", { class: "split-person" },
        el("div", { class: "split-head" },
          el("span", {}, text),
          el("b", { class: p.balance > 0 ? "in" : p.balance < 0 ? "out" : "" }, money(Math.abs(p.balance)))),
        ...p.items.map(e => el("button", { type: "button", class: "split-item", onclick: () => onPick({ ...e, kind: "gasto" }) },
          el("span", {}, `${e.description || "Gasto"} · ${dayTitle(e.date)}`),
          el("small", {}, e.split.paidBy === "me"
            ? `você pagou ${money(e.split.total)}; parte de ${p.name}: ${money(e.split.other)}${shareNote(e)}`
            : `${p.name} pagou ${money(e.split.total)}; sua parte: ${money(e.amount)}${shareNote(e)}`))),
        el("button", {
          type: "button", class: "btn ghost block",
          onclick: async () => {
            const what = p.balance > 0 ? `${p.name} te pagou ${money(p.balance)}`
              : p.balance < 0 ? `você pagou ${money(-p.balance)} para ${p.name}` : "a conta está zerada";
            const linked = p.items.some(e => e.split.email || e.split.share)
              ? ` A conta também fica acertada para ${p.name} no Cont.Ai.` : "";
            if (!confirm(`Confirmar que ${what}? Os ${p.items.length} gasto${p.items.length === 1 ? "" : "s"} saem da lista de contas em aberto.${linked}`)) return;
            try {
              await settleSplits(p.items);
              toast(`Conta com ${p.name} acertada.`);
              openSplits(onPick);
            } catch (err) {
              console.error(err);
              toast("Não foi possível acertar. Verifique a conexão.");
            }
          }
        }, "Acertar")
      ));
    }
  });
}

/**
 * Convites que chegaram. `invites()`: a lista atual (vem do app, que escuta o Firestore);
 * `onDone`: depois de aceitar um. Nada entra na conta sem tocar em Aceitar.
 */
export function openInvites(invites, onDone) {
  const handled = new Set();
  const render = () => openPanel("Divididos com você", body => {
    const list = invites().filter(s => !handled.has(s.id));
    body.append(el("p", { class: "panel-lead" },
      "Alguém lançou um gasto dividido com o seu e-mail. Aceitando, a sua parte entra nos seus gastos e a conta aparece em Contas divididas."));
    if (!list.length) {
      body.append(el("p", { class: "empty" }, "Nenhum convite esperando resposta."));
      return;
    }
    const names = el("datalist", { id: "invite-cats" }, ...categories.map(c => el("option", { value: c.label })));
    body.append(names);

    for (const s of list) {
      const mine = Math.round((s.total - s.toPart) * 100) / 100;
      const who = s.fromEmail;
      const name = el("input", { type: "text", maxLength: 30, value: who.split("@")[0], autocomplete: "off" });
      const cat = el("input", { type: "text", maxLength: 30, list: "invite-cats", placeholder: "Ex.: mercado", autocomplete: "off" });
      const error = el("p", { class: "error hidden" });
      const buttons = [];
      const busy = on => buttons.forEach(b => { b.disabled = on; });

      const accept = el("button", {
        type: "button", class: "btn primary",
        onclick: async () => {
          error.classList.add("hidden");
          if (!name.value.trim()) return fail("Como essa pessoa aparece para você?");
          if (!cat.value.trim()) return fail("Escolha ou crie uma categoria.");
          busy(true);
          try {
            const category = await ensureCategory(cat.value.trim());
            await acceptShare(s, { name: name.value.trim(), category });
            handled.add(s.id);
            toast(`Gasto de ${money(s.toPart)} adicionado (${catOf(category).label}).`);
            onDone?.();
            invites().some(i => !handled.has(i.id)) ? render() : closePanel();
          } catch (err) {
            console.error(err);
            fail(err?.code ? "Não foi possível aceitar. Verifique a conexão." : err.message);
            busy(false);
          }
        }
      }, "Aceitar");
      const decline = el("button", {
        type: "button", class: "btn ghost",
        onclick: async () => {
          if (!confirm(`Recusar o gasto que ${who} dividiu com você? Nada entra na sua conta.`)) return;
          busy(true);
          try {
            await declineShare(s);
            handled.add(s.id);
            invites().some(i => !handled.has(i.id)) ? render() : closePanel();
          } catch (err) {
            console.error(err);
            fail("Não foi possível recusar. Verifique a conexão.");
            busy(false);
          }
        }
      }, "Recusar");
      buttons.push(accept, decline);
      function fail(msg) { error.textContent = msg; error.classList.remove("hidden"); }

      body.append(el("div", { class: "split-person invite" },
        el("div", { class: "split-head" },
          el("span", {}, `${s.description || "Gasto"} · ${dayTitle(s.date)}`),
          el("b", { class: "out" }, money(s.toPart))),
        el("p", { class: "note" },
          `${who} ${s.toExpense ? "mudou este gasto" : "dividiu com você"}: total ${money(s.total)}, sua parte ${money(s.toPart)}, parte da pessoa ${money(mine)}. `,
          s.paidBy === "me" ? `Quem pagou foi ${who}: você deve ${money(s.toPart)}.` : `Quem pagou foi você: ${who} te deve ${money(mine)}.`),
        el("label", { class: "field" }, el("span", {}, "Como essa pessoa aparece para você"), name),
        el("label", { class: "field" }, el("span", {}, "Categoria"), cat),
        error,
        el("div", { class: "invite-actions" }, decline, accept)));
    }
  });
  render();
}
