import { test } from "node:test";
import assert from "node:assert/strict";
import {
  invoiceFor, invoiceBounds, openInvoice, closedInvoice, invoiceTotal, shiftMonth, daysUntil, normalizeCard
} from "../billing.js";

const nubank = { id: "nu", closingDay: 3, dueDay: 10 };   // fecha 3, vence 10 do mesmo mês
const itau = { id: "it", closingDay: 25, dueDay: 5 };     // fecha 25, vence 5 do mês seguinte

test("compra antes do fechamento entra na fatura do mês", () => {
  const inv = invoiceFor(nubank, "2026-09-02");
  assert.equal(inv.month, "2026-09");
  assert.equal(inv.closeKey, "2026-09-03");
  assert.equal(inv.dueKey, "2026-09-10");
  assert.equal(inv.startKey, "2026-08-03");
  assert.equal(inv.endKey, "2026-09-02");
});

test("compra no dia do fechamento já vai para a fatura seguinte", () => {
  assert.equal(invoiceFor(nubank, "2026-09-03").month, "2026-10");
  assert.equal(invoiceFor(nubank, "2026-09-30").month, "2026-10");
});

test("vencimento antes do fechamento cai no mês seguinte", () => {
  const inv = invoiceFor(itau, "2026-12-26");
  assert.equal(inv.month, "2027-01");
  assert.equal(inv.closeKey, "2027-01-25");
  assert.equal(inv.dueKey, "2027-02-05");
});

test("dia 31 em mês curto vira o último dia", () => {
  const card = { id: "x", closingDay: 31, dueDay: 7 };
  const feb = invoiceBounds(card, "2026-02");
  assert.equal(feb.closeKey, "2026-02-28");
  assert.equal(feb.startKey, "2026-01-31");
  assert.equal(feb.endKey, "2026-02-27");
  assert.equal(invoiceFor(card, "2026-02-28").month, "2026-03");
  assert.equal(invoiceBounds(card, "2026-03").startKey, "2026-02-28");
});

test("faturas seguidas não se sobrepõem nem deixam buraco", () => {
  for (const card of [nubank, itau, { id: "z", closingDay: 30, dueDay: 8 }]) {
    let month = "2026-01";
    for (let i = 0; i < 14; i++) {
      const a = invoiceBounds(card, month);
      const b = invoiceBounds(card, shiftMonth(month, 1));
      const next = new Date(a.endKey + "T12:00");
      next.setDate(next.getDate() + 1);
      assert.equal(next.toISOString().slice(0, 10), b.startKey, `${card.id} ${month}`);
      month = shiftMonth(month, 1);
    }
  }
});

test("fatura fechada aparece até o dia do vencimento", () => {
  assert.equal(openInvoice(nubank, new Date(2026, 8, 5)).month, "2026-10");
  assert.equal(closedInvoice(nubank, new Date(2026, 8, 5)).month, "2026-09");
  assert.equal(closedInvoice(nubank, new Date(2026, 8, 10)).month, "2026-09");
  assert.equal(closedInvoice(nubank, new Date(2026, 8, 11)), null);
  assert.equal(closedInvoice(itau, new Date(2026, 9, 2)).dueKey, "2026-10-05");
});

test("total da fatura soma só as compras do cartão no período", () => {
  const inv = invoiceBounds(nubank, "2026-09");
  const list = [
    { card: "nu", date: "2026-08-03", amount: 10.1 },
    { card: "nu", date: "2026-09-02", amount: 20.2 },
    { card: "nu", date: "2026-09-03", amount: 99 },
    { card: "it", date: "2026-08-20", amount: 50 },
    { date: "2026-08-20", amount: 7 }
  ];
  assert.equal(invoiceTotal(list, nubank, inv), 30.3);
});

test("dias até uma data", () => {
  const today = new Date(2026, 8, 30);
  assert.equal(daysUntil("2026-09-30", today), 0);
  assert.equal(daysUntil("2026-10-01", today), 1);
  assert.equal(daysUntil("2026-09-28", today), -2);
});

test("cartão inválido é recusado com mensagem legível", () => {
  assert.throws(() => normalizeCard({ name: "", closingDay: 3, dueDay: 10 }), /nome/);
  assert.throws(() => normalizeCard({ name: "Nu", closingDay: 0, dueDay: 10 }), /fechamento/);
  assert.throws(() => normalizeCard({ name: "Nu", closingDay: 5, dueDay: 5 }), /mesmo dia/);
  assert.deepEqual(normalizeCard({ name: "  Nu  bank ", closingDay: "3", dueDay: 10, limit: 1500.555 }),
    { name: "Nu bank", closingDay: 3, dueDay: 10, limit: 1500.56 });
});

test("gastos fixos no cartão entram na fatura antes de serem lançados", async () => {
  const { projectRecurring } = await import("../billing.js");
  const recurring = [
    { id: "net", description: "Netflix", amount: 40, day: 15, active: true, card: "nu", category: "assinaturas", lastMonth: "2026-09" },
    { id: "spo", description: "Spotify", amount: 22, day: 5, active: true, card: "nu", category: "assinaturas", lastMonth: "" },
    { id: "alu", description: "Aluguel", amount: 1200, day: 5, active: true, card: "", lastMonth: "" },
    { id: "off", description: "Pausado", amount: 9, day: 5, active: false, card: "nu", lastMonth: "" }
  ];
  const expenses = [{ id: "fixo-spo-2026-10", date: "2026-10-05", amount: 22, card: "nu" }];
  // Fatura do Nubank que fecha 03/11: compras de 03/10 a 02/11.
  const inv = invoiceBounds(nubank, "2026-11");
  const projected = projectRecurring(recurring, expenses, inv.startKey, inv.endKey);
  assert.deepEqual(projected.map(p => [p.id, p.date, p.projected]), [["fixo-net-2026-10", "2026-10-15", true]]);
  assert.equal(invoiceTotal([...expenses, ...projected], nubank, inv), 62);
});
