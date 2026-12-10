// "Apagar todos os dados" (menu ☰): começa do zero na mesma conta. Apaga tudo o que foi
// lançado, mas o login continua. Para não apagar sem querer, pede para digitar APAGAR, e
// oferece baixar a planilha antes, como backup.

import { toast, resetAllData } from "./core.js";
import { el, openPanel, field } from "./panel.js";
import { exportSpreadsheet } from "./export.js";

const WORD = "APAGAR";

/** `done`: chamado depois de apagar (o app recarrega a tela). */
export function openReset({ cards = [], goals = [] } = {}, done) {
  openPanel("Apagar todos os dados", body => {
    const typed = el("input", {
      type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: false,
      placeholder: WORD, "aria-label": `Digite ${WORD} para confirmar`
    });
    const error = el("p", { class: "error hidden" });
    const go = el("button", { type: "button", class: "btn danger block", disabled: true }, "Apagar tudo");
    typed.addEventListener("input", () => { go.disabled = typed.value.trim().toUpperCase() !== WORD; });

    go.addEventListener("click", async () => {
      if (go.disabled) return;
      go.disabled = true;
      typed.disabled = true;
      go.textContent = "Apagando…";
      error.classList.add("hidden");
      try {
        await resetAllData();
        toast("Pronto, tudo apagado. Começando do zero…");
        done?.();
      } catch (err) {
        console.error("apagar tudo:", err);
        error.textContent = err?.code
          ? "Não foi possível apagar tudo. Verifique a internet e tente de novo."
          : err.message;
        error.classList.remove("hidden");
        go.textContent = "Apagar tudo";
        typed.disabled = false;
        go.disabled = typed.value.trim().toUpperCase() !== WORD;
      }
    });

    body.append(
      el("p", { class: "panel-lead" },
        "Apaga tudo desta conta, de todos os meses: gastos, recebimentos, guardado e metas, cartões e faturas, " +
        "gastos fixos, categorias, lembretes e o seu plano (salário e limite). Não dá para desfazer."),
      el("p", { class: "panel-lead" },
        "Seu login continua: você entra com o mesmo e-mail e começa do zero. Se você dividiu gastos com alguém, " +
        "o que a outra pessoa já aceitou continua na conta dela."),
      el("button", {
        type: "button", class: "btn ghost block",
        onclick: () => exportSpreadsheet({ cards, goals })
      }, "📤 Baixar a planilha antes (backup)"),
      field(`Para confirmar, digite ${WORD}`, typed),
      error,
      go
    );
  });
}
