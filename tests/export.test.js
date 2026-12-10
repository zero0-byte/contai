import { test } from "node:test";
import assert from "node:assert/strict";
import { exportSheets } from "../exportdata.js";
import { buildXlsx, crc32, dateSerial } from "../xlsx.js";

test("crc32 e datas do Excel", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  assert.equal(dateSerial("1900-03-01"), 61);
  assert.equal(dateSerial("2026-09-30"), 46295);
});

test("abas com cartão, parcela e divisão em colunas próprias", () => {
  const { sheets: [entries, summary], pivot } = exportSheets({
    expenses: [
      { date: "2026-09-10", amount: 50, category: "mercado", description: "Feira (2/3)", card: "c1", installment: 2, installments: 3 },
      { date: "2026-09-12", amount: 40, category: "lazer", description: "Cinema", split: { with: "Ana", total: 1080 } }
    ],
    incomes: [{ date: "2026-08-05", amount: 3000, description: "Salário" }],
    savings: [{ date: "2026-09-01", amount: 200, kind: "guardei", goal: "g1", description: "" }],
    cards: [{ id: "c1", name: "Nubank" }],
    goals: [{ id: "g1", name: "Viagem" }],
    catLabel: id => ({ mercado: "Mercado", lazer: "Lazer" })[id]
  });
  assert.deepEqual(entries.rows, [
    ["2026-09-12", "2026-09", "Gasto", "Lazer", "Cinema", "", "", "Ana (total R$ 1.080,00)", -40],
    ["2026-09-10", "2026-09", "Gasto", "Mercado", "Feira", "Nubank", "2/3", "", -50],
    ["2026-09-01", "2026-09", "Guardei", "Viagem", "", "", "", "", 200],
    ["2026-08-05", "2026-08", "Recebimento", "", "Salário", "", "", "", 3000]
  ]);
  assert.equal(entries.columns[pivot.value].title, "Valor (R$)");
  assert.deepEqual(pivot.rows.map(i => entries.columns[i].title), ["Tipo", "Categoria / meta"]);
  assert.equal(entries.columns[pivot.cols[0]].title, "Mês");
  assert.deepEqual(summary.rows, [["Setembro 2026", 90, 0, 200], ["Agosto 2026", 0, 3000, 0]]);
});

test("gera um zip válido com os textos escapados", () => {
  const bytes = buildXlsx([{ name: "Teste", columns: [{ title: "A" }, { title: "B", type: "money" }],
    rows: [["<Café & pão> \u0001", 12.5]], totals: true }]);
  assert.equal(new DataView(bytes.buffer).getUint32(0, true), 0x04034b50);
  const text = new TextDecoder().decode(bytes);
  assert.ok(text.includes("&lt;Café &amp; pão&gt; <"));
  assert.ok(text.includes("<f>SUM(B2:B2)</f>"));
});

test("tabela dinâmica com cache, registros e definição", () => {
  const sheets = [{ name: "Dados", columns: [{ title: "Data", type: "date" }, { title: "Tipo" }, { title: "Cat" }, { title: "Valor", type: "money" }],
    rows: [["2026-09-01", "Gasto", "Mercado", -10], ["2026-09-02", "Gasto", "", -5.5], ["2026-08-01", "Recebimento", "", 100]] }];
  const text = new TextDecoder().decode(buildXlsx(sheets, { name: "Dinâmica", source: 0, at: 1, rows: [1], cols: [2], value: 3, caption: "Soma" }));
  assert.ok(text.includes('<pivotCache cacheId="1"'));
  assert.ok(text.includes('<sharedItems containsBlank="1" count="2"><s v="Mercado"/><m/></sharedItems>'));
  assert.ok(text.includes('<r><d v="2026-09-02T00:00:00"/><x v="0"/><x v="1"/><n v="-5.5"/></r>'));
  assert.ok(text.includes('<dataField name="Soma" fld="3"'));
  // Sem lançamentos, sem tabela dinâmica.
  const empty = new TextDecoder().decode(buildXlsx([{ ...sheets[0], rows: [] }], { name: "Dinâmica", source: 0, rows: [1], cols: [2], value: 3, caption: "Soma" }));
  assert.ok(!empty.includes("pivotCache"));
});
