// Aba genérica que sobe de baixo: o menu e as telas extras (colar lista, gastos fixos,
// categorias, metas, comparar meses) montam o próprio conteúdo dentro dela.

import { $, money } from "./core.js";

let onClose = null;

/** Elemento com atributos e filhos; texto vira nó de texto (nunca HTML). */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key in node && key !== "list") node[key] = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child != null && child !== false) node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

/**
 * Abre o painel com `title` e o conteúdo que `build(body)` monta. Chamar de novo troca
 * o conteúdo sem fechar (usado para ir e voltar entre telas do menu).
 */
export function openPanel(title, build, { closed } = {}) {
  $("panel-title").textContent = title;
  const body = $("panel-body");
  body.replaceChildren();
  onClose = closed || null;
  build(body);
  $("panel").scrollTop = 0;
  $("panel-backdrop").onclick = closePanel;
  $("panel-backdrop").classList.remove("hidden");
  $("panel").classList.remove("hidden");
}

export function closePanel() {
  $("panel").classList.add("hidden");
  $("panel-backdrop").classList.add("hidden");
  $("panel-body").replaceChildren();
  const done = onClose;
  onClose = null;
  done?.();
}

export const isPanelOpen = () => !$("panel").classList.contains("hidden");

/* ---- Campos prontos para as telas do painel ---- */

/** Campo de valor em reais, estilo calculadora (os dígitos entram pelos centavos). */
export function moneyField(value = 0, onChange = null) {
  const input = el("input", { type: "text", inputMode: "decimal", placeholder: "R$ 0,00", autocomplete: "off" });
  input.value = value > 0 ? money(value) : "";
  input.addEventListener("input", () => {
    const cents = Number(input.value.replace(/\D/g, "")) || 0;
    input.value = cents ? money(cents / 100) : "";
    onChange?.(cents / 100);
  });
  return input;
}

/** Valor em reais de um campo criado por moneyField. */
export const readMoney = input => (Number(input.value.replace(/\D/g, "")) || 0) / 100;

/** Rótulo + campo no estilo dos formulários do app. */
export const field = (label, input, hint = null) =>
  el("label", { class: "field" }, el("span", {}, label), input, hint && el("small", { class: "hint" }, hint));

