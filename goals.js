// Metas do guardado ("Viagem: R$ 3.000 até dezembro"). O progresso de cada meta é a
// soma do que foi guardado nela menos o que foi tirado dela (campo `goal` das
// movimentações do guardado).

import { money, toast, signedSaving, createGoal, saveGoal, removeGoal, monthsUntil } from "./core.js";
import { el, openPanel, closePanel, moneyField, readMoney, field } from "./panel.js";

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
export const deadlineLabel = ym => (ym ? `${MONTHS[Number(ym.slice(5, 7)) - 1]}/${ym.slice(2, 4)}` : "");

/** Quanto já foi para a meta, quanto falta e quanto guardar por mês até o prazo. */
export function goalProgress(goal, savings) {
  const saved = savings.filter(s => s.goal === goal.id).reduce((sum, s) => sum + signedSaving(s), 0);
  const missing = Math.max(0, goal.target - saved);
  const months = monthsUntil(goal.deadline);
  return {
    saved, missing,
    pct: Math.max(0, Math.min(100, (saved / goal.target) * 100)),
    perMonth: months && missing ? missing / months : 0
  };
}

/** Linha de uma meta, para o card do guardado e para esta tela. */
export function goalRow(goal, savings, onClick) {
  const p = goalProgress(goal, savings);
  const detail = p.missing <= 0
    ? "Meta alcançada! 🎉"
    : [`faltam ${money(p.missing)}`, p.perMonth ? `${money(p.perMonth)}/mês até ${deadlineLabel(goal.deadline)}` : null]
      .filter(Boolean).join(" · ");
  return el("button", { type: "button", class: "goal-row", onclick: onClick },
    el("div", { class: "goal-head" }, el("b", {}, goal.name), el("span", {}, `${money(p.saved)} de ${money(goal.target)}`)),
    el("div", { class: "bar thin" }, el("div", { class: "bar-fill plan", style: `width:${p.pct}%` })),
    el("small", {}, detail)
  );
}

export function openGoals(goals, savings) {
  openPanel("Metas", body => {
    body.append(el("p", { class: "panel-lead" },
      "Para o que você está guardando? Ao guardar dinheiro, escolha a meta, e o app mostra quanto falta e quanto guardar por mês."));
    if (!goals.length) body.append(el("p", { class: "empty" }, "Nenhuma meta ainda."));
    for (const g of goals) body.append(goalRow(g, savings, () => openForm(g, goals, savings)));
    body.append(el("button", { type: "button", class: "btn primary block", onclick: () => openForm(null, goals, savings) }, "+ Nova meta"));
  });
}

function openForm(goal, goals, savings) {
  const editing = Boolean(goal);
  openPanel(editing ? "Editar meta" : "Nova meta", body => {
    const name = el("input", { type: "text", maxLength: 40, placeholder: "Ex.: Viagem, reserva de emergência", value: goal?.name || "" });
    const target = moneyField(goal?.target || 0);
    const deadline = el("input", { type: "month", value: goal?.deadline || "" });
    const error = el("p", { class: "error hidden" });
    const back = () => openGoals(goals, savings);

    body.append(el("form", {
      onsubmit: async e => {
        e.preventDefault();
        try {
          const data = { name: name.value, target: readMoney(target), deadline: deadline.value };
          if (editing) await saveGoal(goal.id, data);
          else await createGoal(data);
          toast("Meta salva.");
          // A lista de metas chega pelo onSnapshot do app; fechar evita mostrar a versão velha.
          closePanel();
        } catch (err) {
          error.textContent = err?.code ? "Não foi possível salvar. Verifique a conexão." : err.message;
          error.classList.remove("hidden");
        }
      }
    },
      field("Nome", name),
      field("Quanto quer juntar", target),
      field("Até quando (opcional)", deadline, "Com prazo, o app calcula quanto guardar por mês."),
      error,
      el("div", { class: "sheet-actions" },
        editing && el("button", {
          type: "button", class: "btn danger",
          onclick: async () => {
            if (!confirm(`Excluir a meta "${goal.name}"? O dinheiro guardado continua no total do guardado.`)) return;
            try { await removeGoal(goal.id); toast("Meta excluída."); closePanel(); }
            catch (err) { toast(err?.code ? "Não foi possível excluir." : err.message); }
          }
        }, "Excluir"),
        el("button", { type: "button", class: "btn ghost", onclick: back }, "Voltar"),
        el("button", { type: "submit", class: "btn primary" }, "Salvar"))
    ));
  });
}
