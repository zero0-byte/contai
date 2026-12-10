import { test } from "node:test";
import assert from "node:assert/strict";
import { savingsInCycle } from "../savings.js";

const cycle = { startKey: "2026-10-01", endKey: "2026-10-31" };

test("separa o que foi guardado do que foi tirado no período", () => {
  const savings = [
    { kind: "guardei", amount: 500, date: "2026-10-02" },
    { kind: "tirei", amount: 1000, date: "2026-10-10" },
    { kind: "tirei", amount: 200, date: "2026-10-31" },
    { kind: "guardei", amount: 300, date: "2026-10-01" }
  ];
  assert.deepEqual(savingsInCycle(savings, cycle), { saved: 800, taken: 1200, net: -400 });
});

test("ignora o que está fora do período", () => {
  const savings = [
    { kind: "tirei", amount: 1000, date: "2026-09-30" },
    { kind: "guardei", amount: 50, date: "2026-11-01" }
  ];
  assert.deepEqual(savingsInCycle(savings, cycle), { saved: 0, taken: 0, net: 0 });
});
