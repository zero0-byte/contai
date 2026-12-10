// Quanto entrou e quanto saiu do guardado num período (card "Guardado").
// Sem dependências, para rodar também nos testes (node --test).

/** Soma o que foi guardado (`saved`) e o que foi tirado (`taken`) entre as datas do período. */
export function savingsInCycle(savings, cycle) {
  let saved = 0, taken = 0;
  for (const e of savings) {
    if (!(e.date >= cycle.startKey && e.date <= cycle.endKey)) continue;
    if (e.kind === "tirei") taken += e.amount || 0;
    else saved += e.amount || 0;
  }
  return { saved, taken, net: saved - taken };
}
