import { test } from "node:test";
import assert from "node:assert/strict";
import { upcomingDues, dailyNotifications, cycleRange, limitLevel, sanitizePrefs, expensesStartFor } from "../alerts.js";

const today = new Date(2026, 8, 30);   // 30/09/2026
const nubank = { id: "nu", name: "Nubank", closingDay: 3, dueDay: 10 };
const itau = { id: "it", name: "Itaú", closingDay: 25, dueDay: 2 };

test("mês do usuário", () => {
  assert.deepEqual(cycleRange(15, today), { startKey: "2026-09-15", endKey: "2026-10-14" });
  assert.deepEqual(cycleRange(15, new Date(2026, 8, 3)), { startKey: "2026-08-15", endKey: "2026-09-14" });
  assert.deepEqual(cycleRange(1, today), { startKey: "2026-09-01", endKey: "2026-09-30" });
});

test("vencimentos dos próximos dias: fixos (sem os do cartão) e faturas com valor", () => {
  const recurring = [
    { description: "Aluguel", amount: 1200, day: 1, active: true },
    { description: "Internet", amount: 100, day: 30, active: true },
    { description: "Academia", amount: 90, day: 20, active: true },
    { description: "Netflix", amount: 40, day: 2, active: true, card: "nu" },
    { description: "Pausado", amount: 10, day: 1, active: false }
  ];
  const expenses = [
    { card: "it", date: "2026-09-20", amount: 300 },     // fatura Itaú fechada 25/09, vence 02/10
    { card: "nu", date: "2026-09-29", amount: 50 }       // fatura Nubank aberta: fecha 03/10, vence 10/10
  ];
  const dues = upcomingDues({ recurring, cards: [nubank, itau], expenses, today, days: 7 });
  assert.deepEqual(dues.map(d => [d.name, d.dueKey, d.days, d.amount]), [
    ["Internet", "2026-09-30", 0, 100],
    ["Aluguel", "2026-10-01", 1, 1200],
    ["Fatura Itaú", "2026-10-02", 2, 300]
  ]);
  // Com 10 dias de prazo, a fatura aberta do Nubank (vence 10/10) também entra.
  assert.ok(upcomingDues({ recurring: [], cards: [nubank], expenses, today, days: 10 }).some(d => d.name === "Fatura Nubank" && d.amount === 50));
  assert.equal(expensesStartFor([nubank, itau], today), "2026-08-25");
});

test("notificação do dia: vencimentos de hoje e com a antecedência escolhida", () => {
  const dues = [
    { kind: "fixo", name: "Internet", days: 0, amount: 100 },
    { kind: "fixo", name: "Aluguel", days: 1, amount: 1200 },
    { kind: "fatura", name: "Fatura Itaú", days: 2, amount: 300 }
  ];
  const { notifications } = dailyNotifications({ prefs: { daysBefore: 2 }, dues, spent: 0, limit: 1000, cycleStartKey: "2026-09-01" });
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].title, "2 contas vencendo");
  assert.equal(notifications[0].body, "Hoje: Internet, R$ 100,00\nEm 2 dias: Fatura Itaú, R$ 300,00");
  // Faturas desligadas.
  const off = dailyNotifications({ prefs: { daysBefore: 2, cards: false }, dues, spent: 0, limit: 1000, cycleStartKey: "x" });
  assert.equal(off.notifications[0].title, "Hoje vence: Internet");
});

test("aviso de limite só uma vez por nível em cada mês", () => {
  const base = { prefs: {}, dues: [], limit: 1000, cycleStartKey: "2026-09-01" };
  const a = dailyNotifications({ ...base, spent: 850 });
  assert.equal(a.notifications[0].title, "Você já usou 80% do limite do mês");
  assert.equal(a.nextLastLimit, "2026-09-01|80");
  assert.equal(dailyNotifications({ ...base, spent: 900, lastLimit: a.nextLastLimit }).notifications.length, 0);
  const b = dailyNotifications({ ...base, spent: 1100, lastLimit: a.nextLastLimit });
  assert.equal(b.notifications[0].title, "Você passou do limite do mês");
  assert.equal(b.nextLastLimit, "2026-09-01|100");
  // Mês novo: começa de novo.
  assert.equal(dailyNotifications({ ...base, spent: 850, cycleStartKey: "2026-10-01", lastLimit: b.nextLastLimit }).notifications.length, 1);
  assert.equal(dailyNotifications({ ...base, prefs: { limit: false }, spent: 5000 }).notifications.length, 0);
});

test("níveis e preferências", () => {
  assert.equal(limitLevel(799, 1000), 0);
  assert.equal(limitLevel(800, 1000), 80);
  assert.equal(limitLevel(1000.01, 1000), 100);
  assert.deepEqual(sanitizePrefs({ bills: false, daysBefore: 99 }), { bills: false, cards: true, limit: true, daysBefore: 1 });
});

test("fatura do lembrete conta o gasto fixo no cartão ainda não lançado", () => {
  // Cadastrado em 20/10, dia 26: o primeiro lançamento é 26/10 (não 26/09).
  const recurring = [{ id: "net", description: "Netflix", amount: 40, day: 26, active: true, card: "it", lastMonth: "", createdAt: "2026-10-20T12:00:00Z" }];
  const itau2 = { id: "it", name: "Itaú", closingDay: 25, dueDay: 2 };
  // Em 28/10 a fatura que vence 02/11 (compras de 25/09 a 24/10) está vazia; os 40 da
  // Netflix de 26/10 caem na aberta, que vence 02/12, fora dos 7 dias.
  const dues = upcomingDues({ recurring, cards: [itau2], expenses: [], today: new Date(2026, 9, 28), days: 7 });
  assert.deepEqual(dues, []);
  const later = upcomingDues({ recurring, cards: [itau2], expenses: [], today: new Date(2026, 10, 27), days: 7 });
  assert.deepEqual(later.map(d => [d.name, d.dueKey, d.amount]), [["Fatura Itaú", "2026-12-02", 40]]);
});
