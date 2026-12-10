import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAmount, parseDate, cleanDescription, readStatement, decodeFile, splitCSV } from "../statement.js";

test("valores no jeito brasileiro e no americano", () => {
  assert.equal(parseAmount("1.234,56"), 1234.56);
  assert.equal(parseAmount("-12,34"), -12.34);
  assert.equal(parseAmount("12.34"), 12.34);
  assert.equal(parseAmount("-1,234.50"), -1234.5);
  assert.equal(parseAmount("R$ -5,00"), -5);
  assert.equal(parseAmount("(12,34)"), -12.34);
  assert.equal(parseAmount("12,34 D"), -12.34);
  assert.equal(parseAmount("12,34 C"), 12.34);
  assert.equal(parseAmount("1.500"), 1500);
  assert.ok(Number.isNaN(parseAmount("abc")));
  assert.ok(Number.isNaN(parseAmount("")));
});

test("datas", () => {
  assert.equal(parseDate("22/09/2026"), "2026-09-22");
  assert.equal(parseDate("22/09/26"), "2026-09-22");
  assert.equal(parseDate("2026-09-22"), "2026-09-22");
  assert.equal(parseDate("20260922120000[-3:BRT]"), "2026-09-22");
  assert.equal(parseDate("31/02/2026"), null);
  assert.equal(parseDate("Data"), null);
});

test("descrição limpa", () => {
  assert.equal(cleanDescription("COMPRA CARTAO - UBER   TRIP"), "Uber trip");
  assert.equal(cleanDescription("Pix enviado - Maria Silva"), "Maria Silva");
  assert.equal(cleanDescription("Padaria Pão Quente"), "Padaria Pão Quente");
  assert.equal(cleanDescription("PAGAMENTO EFETUADO"), "Pagamento efetuado");
});

const OFX_BANK = `OFXHEADER:100
DATA:OFXSGML
CHARSET:1252

<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260922100000[-3:BRT]
<TRNAMT>-45.90
<FITID>ABC1
<MEMO>COMPRA CARTAO - SUPERMERCADO DIA
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260905
<TRNAMT>3000,00
<FITID>ABC2
<MEMO>SALARIO EMPRESA X
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260910
<TRNAMT>-812.30
<FITID>ABC3
<MEMO>PAGAMENTO FATURA CARTAO
</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

test("OFX de conta: saída é gasto, entrada é recebimento desmarcado, fatura desmarcada", () => {
  const { rows, error } = readStatement(OFX_BANK, "extrato.ofx");
  assert.equal(error, null);
  assert.deepEqual(rows.map(r => [r.date, r.amount, r.kind, r.checked, r.description]), [
    ["2026-09-22", 45.9, "gasto", true, "Supermercado dia"],
    ["2026-09-05", 3000, "recebi", false, "Salario empresa x"],
    ["2026-09-10", 812.3, "gasto", false, "Pagamento fatura cartao"]
  ]);
  // O mesmo lançamento gera sempre a mesma chave; outro gera outra.
  assert.equal(readStatement(OFX_BANK).rows[0].key, rows[0].key);
  assert.notEqual(rows[0].key, rows[1].key);
});

test("OFX de cartão (XML): compra negativa é gasto", () => {
  const xml = `<?xml version="1.0"?><OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><BANKTRANLIST>
    <STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20260915</DTPOSTED><TRNAMT>-19.90</TRNAMT><FITID>x1</FITID><MEMO>Netflix.com</MEMO></STMTTRN>
    <STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20260910</DTPOSTED><TRNAMT>500.00</TRNAMT><FITID>x2</FITID><MEMO>Pagamento recebido</MEMO></STMTTRN>
  </BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;
  const { rows, card } = readStatement(xml, "fatura.ofx");
  assert.equal(card, true);
  assert.deepEqual(rows.map(r => [r.amount, r.kind, r.checked]), [[19.9, "gasto", true], [500, "recebi", false]]);
});

test("CSV da fatura do Nubank: compras positivas", () => {
  const csv = "date,title,amount\n2026-09-20,Uber *Trip,23.45\n2026-09-21,iFood,58.00\n2026-09-10,Pagamento recebido,-900.00\n";
  const { rows, card } = readStatement(csv, "Nubank_2026-10-03.csv");
  assert.equal(card, true);
  assert.deepEqual(rows.map(r => [r.date, r.amount, r.kind, r.description]), [
    ["2026-09-20", 23.45, "gasto", "Uber *Trip"], ["2026-09-21", 58, "gasto", "iFood"], ["2026-09-10", 900, "recebi", "Pagamento recebido"]
  ]);
});

test("CSV da conta com ponto e vírgula, aspas e linhas de saldo", () => {
  const csv = [
    "Extrato de conta corrente",
    "Data;Lançamento;Valor (R$);Saldo (R$)",
    '22/09/2026;"PIX ENVIADO - JOAO; LANCHE";-15,00;985,00',
    "23/09/2026;SALDO DO DIA;;985,00",
    "24/09/2026;TED RECEBIDA;1.200,00;2.185,00"
  ].join("\r\n");
  const { rows } = readStatement(csv, "extrato.csv");
  assert.deepEqual(rows.map(r => [r.date, r.amount, r.kind, r.description]), [
    ["2026-09-22", 15, "gasto", "Joao; lanche"], ["2026-09-24", 1200, "recebi", "Ted recebida"]
  ]);
});

test("CSV com colunas de débito e crédito separadas", () => {
  const csv = "Data,Histórico,Débito,Crédito\n01/09/2026,Farmácia,32.50,\n02/09/2026,Pix recebido Ana,,50.00\n";
  const { rows } = readStatement(csv);
  assert.deepEqual(rows.map(r => [r.amount, r.kind]), [[32.5, "gasto"], [50, "recebi"]]);
});

test("CSV sem cabeçalho: colunas achadas pelo conteúdo", () => {
  const csv = "05/09/2026;Mercado Bom Preço;-120,40\n06/09/2026;Posto Shell;-200,00\n";
  const { rows } = readStatement(csv);
  assert.deepEqual(rows.map(r => [r.date, r.amount, r.description]), [["2026-09-05", 120.4, "Mercado Bom Preço"], ["2026-09-06", 200, "Posto Shell"]]);
});

test("arquivo sem lançamentos dá erro legível", () => {
  assert.match(readStatement("oi\ntudo bem").error, /colunas|lançamentos/);
});

test("Windows-1252 vira texto certo", () => {
  const bytes = new Uint8Array([0x46, 0x61, 0x72, 0x6d, 0xe1, 0x63, 0x69, 0x61]);   // "Farmácia"
  assert.equal(decodeFile(bytes.buffer), "Farmácia");
  assert.equal(decodeFile(new TextEncoder().encode("﻿Ação").buffer), "Ação");
});

test("aspas duplas dentro de campo", () => {
  assert.deepEqual(splitCSV('a,"b ""c"", d",e', ","), [["a", 'b "c", d', "e"]]);
});

test("linhas iguais no mesmo arquivo ganham chaves diferentes", () => {
  const { rows } = readStatement("Data;Descrição;Valor\n01/09/2026;Café;-5,00\n01/09/2026;Café;-5,00\n");
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].key, rows[1].key);
});
