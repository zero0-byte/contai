import { test } from "node:test";
import assert from "node:assert/strict";
import { compareCutoff, totalsByCategory, categoryDiff } from "../compare.js";

const cycle = (y, m, d) => {
  const start = new Date(y, m, d), end = new Date(y, m + 1, d - 1);
  const k = x => x.toISOString().slice(0, 10);
  return { start, end, startKey: k(new Date(Date.UTC(y, m, d))), endKey: k(new Date(Date.UTC(y, m + 1, d - 1))) };
};

test("período em andamento compara até o mesmo ponto do anterior", () => {
  const cur = cycle(2026, 9, 1), prev = cycle(2026, 8, 1);   // outubro e setembro
  assert.deepEqual(compareCutoff(cur, prev, new Date(2026, 9, 5, 14)), { endKey: "2026-09-05", partial: true, day: 5 });
  // Mês com dia de virada 15: 15/10 a 14/11 contra 15/09 a 14/10.
  const c15 = cycle(2026, 9, 15), p15 = cycle(2026, 8, 15);
  assert.deepEqual(compareCutoff(c15, p15, new Date(2026, 9, 20)), { endKey: "2026-09-20", partial: true, day: 20 });
});

test("período fechado (ou fim do mês) compara com o anterior inteiro", () => {
  const cur = cycle(2026, 8, 1), prev = cycle(2026, 7, 1);
  assert.deepEqual(compareCutoff(cur, prev, new Date(2026, 9, 5)), { endKey: "2026-08-31", partial: false });
  // 31/10 com setembro de 30 dias: setembro inteiro.
  assert.deepEqual(compareCutoff(cycle(2026, 9, 1), cycle(2026, 8, 1), new Date(2026, 9, 31)),
    { endKey: "2026-09-30", partial: false });
});

test("soma por categoria respeita o corte", () => {
  const list = [
    { category: "food", date: "2026-09-02", amount: 30 },
    { category: "food", date: "2026-09-04", amount: 20 },
    { category: "uber", date: "2026-09-10", amount: 15 }
  ];
  const sums = totalsByCategory(list, e => e.category, "2026-09-05");
  assert.equal(sums.get("food"), 50);
  assert.equal(sums.has("uber"), false);
  assert.equal(totalsByCategory(list, e => e.category).get("uber"), 15);
});

test("diferença: mais é ruim, menos é bom", () => {
  assert.deepEqual(categoryDiff(150, 100), { diff: 50, dir: "up", pct: 50, isNew: false });
  assert.deepEqual(categoryDiff(80, 100), { diff: -20, dir: "down", pct: -20, isNew: false });
  assert.deepEqual(categoryDiff(100, 100), { diff: 0, dir: "same", pct: 0, isNew: false });
  assert.deepEqual(categoryDiff(40, 0), { diff: 40, dir: "up", pct: null, isNew: true });
});
