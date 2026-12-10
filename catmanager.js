// Tela "Categorias": renomear, trocar o ícone, definir limite por mês, juntar duas
// categorias numa só ou apagar (os gastos vão para "Outros").

import { money, toast, categories, updateCategory, mergeCategory, deleteCategory } from "./core.js";
import { el, openPanel, moneyField, readMoney, field } from "./panel.js";

const errorText = err => (err?.code ? "Não foi possível salvar. Verifique a conexão." : err.message);

export function openCategories() {
  openPanel("Categorias", body => {
    body.append(el("p", { class: "panel-lead" },
      "Toque numa categoria para mudar o nome, o ícone ou colocar um limite de gasto por mês."));
    if (!categories.length) {
      body.append(el("p", { class: "empty" }, "Suas categorias aparecem aqui quando você lança gastos."));
      return;
    }
    const sorted = [...categories].sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
    for (const cat of sorted) {
      body.append(el("button", { type: "button", class: "tx", onclick: () => openForm(cat) },
        el("span", { class: "tx-ico", style: `background:${cat.color}22` }, cat.icon),
        el("span", { class: "tx-main" },
          el("b", {}, cat.label),
          el("span", {}, cat.limit ? `limite de ${money(cat.limit)} por mês` : "sem limite")),
        el("span", { class: "tx-amt" }, el("small", {}, "editar ›"))
      ));
    }
  });
}

function openForm(cat) {
  openPanel(`Categoria: ${cat.label}`, body => {
    const label = el("input", { type: "text", maxLength: 24, value: cat.label });
    const icon = el("input", { type: "text", maxLength: 8, value: cat.icon, class: "icon-input", "aria-label": "Ícone" });
    const limit = moneyField(cat.limit);
    const others = categories.filter(c => c.id !== cat.id).sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
    const target = el("select", {}, el("option", { value: "" }, "Escolha…"), others.map(c => el("option", { value: c.id }, `${c.icon} ${c.label}`)));
    const error = el("p", { class: "error hidden" });
    const fail = err => { error.textContent = errorText(err); error.classList.remove("hidden"); };

    body.append(
      el("form", {
        onsubmit: async e => {
          e.preventDefault();
          try {
            await updateCategory(cat.id, { label: label.value, icon: icon.value, limit: readMoney(limit) });
            toast("Categoria salva.");
            openCategories();
          } catch (err) { fail(err); }
        }
      },
        field("Nome", label),
        field("Ícone", icon, "Um emoji. Deixe em branco para o app escolher pelo nome."),
        field("Limite de gasto por mês", limit, "Opcional. O app avisa quando você chegar perto."),
        error,
        el("div", { class: "sheet-actions" },
          el("button", { type: "button", class: "btn ghost", onclick: openCategories }, "Voltar"),
          el("button", { type: "submit", class: "btn primary" }, "Salvar"))
      ),

      !others.length ? "" : el("div", { class: "panel-section" },
        el("h3", {}, "Juntar com outra categoria"),
        el("p", { class: "panel-lead" }, `Todos os gastos de "${cat.label}", de todos os meses, passam para a categoria escolhida, e "${cat.label}" deixa de existir.`),
        target,
        el("button", {
          type: "button", class: "btn ghost block",
          onclick: async () => {
            if (!target.value) return toast("Escolha a categoria de destino.");
            const dest = others.find(c => c.id === target.value);
            if (!confirm(`Passar todos os gastos de "${cat.label}" para "${dest.label}"?`)) return;
            try {
              const moved = await mergeCategory(cat.id, dest.id);
              toast(`${moved} gasto${moved === 1 ? "" : "s"} passou${moved === 1 ? "" : "aram"} para ${dest.label}.`);
              openCategories();
            } catch (err) { fail(err); }
          }
        }, "Juntar")
      ),

      el("div", { class: "panel-section" },
        el("button", {
          type: "button", class: "btn danger block",
          onclick: async () => {
            if (!confirm(`Apagar "${cat.label}"? Os gastos dela vão para "Outros".`)) return;
            try {
              const moved = await deleteCategory(cat.id);
              toast(`Categoria apagada${moved ? `; ${moved} gasto${moved === 1 ? "" : "s"} foi para Outros` : ""}.`);
              openCategories();
            } catch (err) { fail(err); }
          }
        }, "Apagar categoria")
      )
    );
  });
}
