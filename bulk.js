// "Colar lista de gastos": transforma um texto como o abaixo em lançamentos, com prévia.
//
//   dia 22
//   trem 5,40
//   lanche à noite 141
//   25/09 314,54 pagamento viagem
//
// Linhas "dia N" ou "DD/MM" definem a data dos itens seguintes (a mais recente com esse
// dia, até hoje). Em cada item, o número é o valor e o resto é a descrição.

import {
  money, toast, todayKey, toKey, categories,
  guessCategory, ensureCategory, createExpense, fetchCycle
} from "./core.js";
import { el, openPanel, closePanel } from "./panel.js";

/** "5,40" -> 5.4; "1.234,56" -> 1234.56; "12.5" -> 12.5; inválido -> NaN. */
export function parseMoney(text) {
  const clean = String(text).replace(/R\$|\s/g, "");
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(clean)) return Number(clean.replace(/\./g, "").replace(",", "."));
  if (/^\d+(,\d{1,2})?$/.test(clean)) return Number(clean.replace(",", "."));
  if (/^\d+\.\d{1,2}$/.test(clean)) return Number(clean);
  return NaN;
}

/** A data mais recente (até hoje) cujo dia do mês é `day`. */
function lastDateWithDay(day, today) {
  for (let back = 0; back < 62; back++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back);
    if (d.getDate() === day) return toKey(d);
  }
  return toKey(today);
}

/** "22/09" ou "22/09/26": sem ano, é o ano atual, a não ser que caia no futuro. */
function dateFromSlashes(d, m, y, today) {
  let year = y ? Number(y.length === 2 ? `20${y}` : y) : today.getFullYear();
  let date = new Date(year, Number(m) - 1, Number(d));
  if (!y && date > today) date = new Date(year - 1, Number(m) - 1, Number(d));
  return date.getDate() === Number(d) ? toKey(date) : null;
}

// Números com milhar e centavos, com centavos, com ponto decimal ou inteiros. A busca
// anda da esquerda para a direita e cada alternativa consome o número inteiro.
const MONEY_TOKEN = /(?:R\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+,\d{1,2}|\d+\.\d{1,2}|\d+)(?![\d.,]*\d)/g;

/** Um item: acha o valor (prefere o número com centavos) e deixa o resto como descrição. */
function parseItem(line) {
  const tokens = [...line.matchAll(MONEY_TOKEN)].map(m => ({ text: m[0], value: parseMoney(m[1]), index: m.index }));
  const valid = tokens.filter(t => t.value > 0);
  if (!valid.length) return null;
  const pick = valid.find(t => /[.,]\d{1,2}$/.test(t.text)) || valid[valid.length - 1];
  const description = (line.slice(0, pick.index) + " " + line.slice(pick.index + pick.text.length))
    .replace(/R\$/g, "").replace(/\s+/g, " ").replace(/^[\s\-–:,;.]+|[\s\-–:,;.]+$/g, "").trim();
  return { amount: Math.round(pick.value * 100) / 100, description: description.charAt(0).toUpperCase() + description.slice(1) };
}

/** Texto colado -> linhas { date, description, amount, category } e as linhas não entendidas. */
export function parseList(text, history = new Map(), today = new Date()) {
  let date = todayKey();
  const rows = [];
  const skipped = [];
  for (const raw of String(text).split(/\r?\n/)) {
    let line = raw.trim().replace(/^[•*\-–]\s*/, "");
    if (!line) continue;

    const dia = line.match(/^dia\s+(\d{1,2})\b/i);
    if (dia) {
      date = lastDateWithDay(Number(dia[1]), today);
      line = line.slice(dia[0].length).replace(/^\s*\([^)]*\)/, "").replace(/^[\s:–-]+/, "");
      if (!line) continue;
    }
    const slash = line.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
    if (slash) {
      date = dateFromSlashes(slash[1], slash[2], slash[3], today) || date;
      line = line.slice(slash[0].length).replace(/^[\s:–-]+/, "");
      if (!line) continue;
    }

    const item = parseItem(line);
    if (!item) { skipped.push(raw.trim()); continue; }
    const description = item.description || "Gasto";
    rows.push({ date, description, amount: item.amount, category: guessCategory(description, history) });
  }
  return { rows, skipped };
}

/* ==================== Tela ==================== */

const EXAMPLE = "dia 22\ntrem 5,40\nchocolate 8,00\n\ndia 23\nalmoço 32\n314,54 pagamento viagem";

/** Abre o "Colar lista". `history`: mapa descrição -> categoria dos gastos já lançados. */
export function openPasteList(history) {
  let text = "";
  const step1 = () => openPanel("Colar lista de gastos", body => {
    const area = el("textarea", {
      class: "paste-area", rows: 11, placeholder: EXAMPLE, value: text,
      oninput: e => { text = e.target.value; }
    });
    body.append(
      el("p", { class: "panel-lead" },
        "Cole ou escreva seus gastos, um por linha. Use \"dia 22\" (ou \"22/09\") para mudar a data dos itens de baixo."),
      area,
      el("button", {
        type: "button", class: "btn primary block",
        onclick: () => {
          const parsed = parseList(text, history);
          if (!parsed.rows.length) return toast("Não achei nenhum valor. Ex.: \"trem 5,40\".");
          step2(parsed);
        }
      }, "Ver prévia")
    );
    setTimeout(() => area.focus(), 250);
  });

  const step2 = ({ rows, skipped }) => openPanel("Confira antes de salvar", body => {
    const list = el("div", { class: "paste-rows" });
    const summary = el("p", { class: "panel-lead" });
    const save = el("button", { type: "button", class: "btn primary block" });
    const labels = el("datalist", { id: "paste-cats" },
      [...new Set([...categories.map(c => c.label), ...rows.map(r => r.category)])].map(l => el("option", { value: l })));

    const refresh = () => {
      const valid = rows.filter(r => r.amount > 0 && r.date);
      const sum = valid.reduce((s, r) => s + r.amount, 0);
      summary.textContent = `${valid.length} gasto${valid.length === 1 ? "" : "s"}, total ${money(sum)}.` +
        (skipped.length ? ` ${skipped.length} linha${skipped.length === 1 ? "" : "s"} sem valor ficaram de fora.` : "");
      save.textContent = `Salvar ${valid.length} gasto${valid.length === 1 ? "" : "s"}`;
      save.disabled = !valid.length;
    };

    rows.forEach(row => {
      const line = el("div", { class: "paste-row" },
        el("input", { type: "date", value: row.date, "aria-label": "Data", oninput: e => { row.date = e.target.value; refresh(); } }),
        el("input", { type: "text", value: row.description, maxLength: 60, "aria-label": "Descrição",
          oninput: e => { row.description = e.target.value; } }),
        el("input", { type: "text", value: row.category, maxLength: 24, list: "paste-cats", "aria-label": "Categoria",
          class: "paste-cat", oninput: e => { row.category = e.target.value; } }),
        el("input", { type: "text", value: money(row.amount).replace(/^R\$\s?/, ""), inputMode: "decimal",
          "aria-label": "Valor", class: "paste-amount",
          oninput: e => { row.amount = parseMoney(e.target.value) || 0; refresh(); } }),
        el("button", { type: "button", class: "icon-btn paste-remove", "aria-label": "Tirar da lista",
          onclick: () => { rows.splice(rows.indexOf(row), 1); line.remove(); refresh(); } }, "✕")
      );
      list.append(line);
    });

    save.addEventListener("click", async () => {
      save.disabled = true;
      save.textContent = "Salvando…";
      try {
        const { added, repeated } = await saveRows(rows.filter(r => r.amount > 0 && r.date));
        closePanel();
        toast(`${added} gasto${added === 1 ? "" : "s"} lançado${added === 1 ? "" : "s"}` +
          (repeated ? `, ${repeated} já existia${repeated === 1 ? "" : "m"}` : "") + ".");
      } catch (err) {
        console.error(err);
        toast(err?.code ? "Não foi possível salvar. Verifique a conexão." : err.message);
        refresh();
      }
    });

    refresh();
    body.append(
      summary, labels, list, save,
      el("button", { type: "button", class: "btn link block", onclick: step1 }, "Voltar e editar o texto")
    );
  });

  step1();
}

/**
 * Lança as linhas, pulando as que já existem (mesma data, valor e descrição): colar a
 * mesma lista duas vezes não duplica nada.
 */
async function saveRows(rows) {
  const dates = rows.map(r => r.date).sort();
  const existing = await fetchCycle({ startKey: dates[0], endKey: dates[dates.length - 1] });
  let added = 0, repeated = 0;
  for (const row of rows) {
    const description = row.description.trim().slice(0, 60);
    const same = existing.findIndex(e => e.date === row.date && e.amount === row.amount && e.description === description);
    if (same >= 0) { existing.splice(same, 1); repeated++; continue; }
    const category = await ensureCategory(row.category || "Outros");
    await createExpense({ amount: row.amount, date: row.date, category, description });
    added++;
  }
  return { added, repeated };
}
