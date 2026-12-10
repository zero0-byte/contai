// "Exportar planilha": todos os gastos, recebimentos e movimentações do guardado num
// arquivo do Excel (.xlsx), que abre certinho no Excel, no Numbers do iPhone e no Google
// Planilhas: datas como datas, valores em reais (entrada em verde com +, saída em vermelho
// com -), cartão e parcela em colunas próprias, uma tabela dinâmica por tipo, categoria e
// mês e uma aba com o resumo por mês. Serve também de backup.

import { toast, catOf, expensesRef, incomesRef, savingsRef, fetchAll } from "./core.js";
import { exportSheets } from "./exportdata.js";
import { buildXlsx } from "./xlsx.js";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export async function exportSpreadsheet({ cards = [], goals = [] } = {}) {
  toast("Preparando a planilha…");
  let expenses, incomes, savings;
  try {
    [expenses, incomes, savings] = await Promise.all([fetchAll(expensesRef()), fetchAll(incomesRef()), fetchAll(savingsRef())]);
  } catch (err) {
    console.error(err);
    return toast("Não foi possível ler seus dados. Verifique a conexão.");
  }

  const { sheets, pivot } = exportSheets({ expenses, incomes, savings, cards, goals, catLabel: id => catOf(id).label });
  const count = sheets[0].rows.length;
  const blob = new Blob([buildXlsx(sheets, pivot)], { type: XLSX_TYPE });
  const name = `cont-ai-${new Date().toISOString().slice(0, 10)}.xlsx`;
  const file = new File([blob], name, { type: XLSX_TYPE });

  // No celular, a folha de compartilhar deixa salvar em Arquivos, abrir no Numbers etc.
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: "Cont.Ai — planilha" });
      return;
    } catch (err) {
      if (err.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  toast(`Planilha baixada: ${count} lançamento${count === 1 ? "" : "s"}.`);
}
