// Leitura do extrato do banco ou da fatura do cartão (OFX ou CSV), sem Firebase: é
// usado pela tela de importar (import.js) e pelos testes.
//
// Cada banco exporta de um jeito. O OFX é padrão (Itaú, Bradesco, Santander, Caixa, BB,
// Inter, Nubank...). No CSV, as colunas são achadas pelo nome (data, descrição, valor)
// ou, sem cabeçalho, pelo conteúdo.

/** Bytes do arquivo -> texto. Bancos brasileiros ainda mandam muito em Windows-1252. */
export function decodeFile(buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer).replace(/^﻿/, "");
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

const pad = n => String(n).padStart(2, "0");
const plain = text => String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** "1.234,56", "-12,34", "12.34", "R$ -5", "(12,34)", "12,34 D" -> número com sinal; inválido -> NaN. */
export function parseAmount(text) {
  let t = String(text ?? "").trim().replace(/\s+/g, "").replace(/^R\$/i, "").replace(/R\$/i, "");
  let sign = 1;
  if (/^\(.*\)$/.test(t)) { sign = -1; t = t.slice(1, -1); }
  if (/D$/i.test(t)) { sign = -sign; t = t.slice(0, -1); } else if (/C$/i.test(t)) t = t.slice(0, -1);
  if (t.startsWith("-")) { sign = -sign; t = t.slice(1); } else if (t.startsWith("+")) t = t.slice(1);
  if (t.endsWith("-")) { sign = -sign; t = t.slice(0, -1); }
  t = t.replace(/^R\$/i, "");
  if (!/^[\d.,]+$/.test(t)) return NaN;
  const comma = t.lastIndexOf(","), dot = t.lastIndexOf(".");
  // O separador que vem por último, seguido de 1 ou 2 dígitos, é o decimal.
  if (comma > dot) t = t.replace(/\./g, "").replace(",", ".");
  else if (dot > comma && /\.\d{1,2}$/.test(t) && comma >= 0) t = t.replace(/,/g, "");
  else if (dot > comma && !/\.\d{1,2}$/.test(t)) t = t.replace(/\./g, "");
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(sign * n * 100) / 100 : NaN;
}

/** "22/09/2026", "22/09/26", "2026-09-22", "22-09-2026", "20260922" -> "2026-09-22"; inválido -> null. */
export function parseDate(text) {
  const t = String(text || "").trim();
  let y, m, d, hit;
  if ((hit = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) [, y, m, d] = hit;
  else if ((hit = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/))) [, d, m, y] = hit;
  else if ((hit = t.match(/^(\d{4})(\d{2})(\d{2})/))) [, y, m, d] = hit;
  else return null;
  y = Number(y.length === 2 ? `20${y}` : y);
  const date = new Date(y, Number(m) - 1, Number(d));
  if (date.getMonth() !== Number(m) - 1 || date.getDate() !== Number(d) || y < 2000 || y > 2100) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

// Começos de descrição que só repetem o tipo da operação ("COMPRA CARTAO - UBER").
const NOISE = /^(compra (com |no )?(cartao|debito|credito)( de debito| de credito)?|compra|pix (enviado|recebido)|transferencia (enviada|recebida)( pelo pix)?|pagamento (efetuado|de boleto)|pagto|pag\*|deb(ito)? aut(omatico)?|debito)\b[\s\-:*]*/i;

/** Descrição mais limpa: sem o tipo da operação, sem espaços repetidos e sem TUDO EM MAIÚSCULAS. */
export function cleanDescription(text) {
  let t = String(text || "").replace(/\s+/g, " ").trim();
  const stripped = t.normalize("NFD").replace(/[̀-ͯ]/g, "").match(NOISE);
  if (stripped && stripped[0].length < t.length) t = t.slice(stripped[0].length).trim();
  if (t === t.toUpperCase() && /[A-Z]/.test(t)) t = t.charAt(0) + t.slice(1).toLowerCase();
  return t.slice(0, 60);
}

/* ==================== OFX ==================== */

/**
 * OFX (SGML ou XML). Cada <STMTTRN> vira uma linha com o valor com sinal do arquivo:
 * negativo é saída (compra, pagamento). `card` diz se é fatura de cartão (CCSTMTRS).
 */
export function parseOFX(text) {
  const tag = (block, name) => {
    const hit = block.match(new RegExp(`<${name}>([^<\\r\\n]*)`, "i"));
    return hit ? hit[1].trim() : "";
  };
  const rows = [];
  const skipped = [];
  for (const [, block] of text.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>|$)/gi)) {
    const date = parseDate(tag(block, "DTPOSTED"));
    const amount = parseAmount(tag(block, "TRNAMT"));
    const raw = tag(block, "MEMO") || tag(block, "NAME") || tag(block, "PAYEE");
    if (!date || !Number.isFinite(amount) || amount === 0) { skipped.push(raw || block.trim().slice(0, 60)); continue; }
    rows.push({ date, amount, raw: decodeEntities(raw), fitid: tag(block, "FITID") });
  }
  return { rows, skipped, card: /<CCSTMTRS>/i.test(text) };
}

const decodeEntities = t => t.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");

/* ==================== CSV ==================== */

/** Divide o texto em linhas e colunas, respeitando aspas. */
export function splitCSV(text, delimiter) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell.trim() === "") { quoted = true; cell = ""; }
    else if (c === delimiter) { row.push(cell.trim()); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell.trim()); cell = "";
      if (row.some(Boolean)) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

/** O separador que mais aparece, igual, nas primeiras linhas. */
function guessDelimiter(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim()).slice(0, 15);
  let best = ",", score = -1;
  for (const d of [";", ",", "\t", "|"]) {
    const counts = lines.map(l => l.split(d).length - 1).filter(n => n > 0);
    if (!counts.length) continue;
    const common = counts.sort((a, b) => counts.filter(x => x === b).length - counts.filter(x => x === a).length)[0];
    const s = counts.filter(n => n === common).length * 10 + common;
    if (s > score) { score = s; best = d; }
  }
  return best;
}

// Nomes de coluna conhecidos (sem acento, minúsculos).
const COLS = {
  date: /^(data|date|dt|data (do )?lancamento|data da (compra|transacao)|data mov(imento)?)\b/,
  description: /^(descricao|historico|lancamento|title|titulo|estabelecimento|memo|detalhes?|descricao do lancamento|identificacao)\b/,
  amount: /^(valor|amount|quantia|valor \(?r\$\)?|valor em r\$|valor da transacao|valor do lancamento)\b/,
  debit: /^(debito|saida|saidas|valor debito)\b/,
  credit: /^(credito|entrada|entradas|valor credito)\b/
};

/** Acha as colunas pelo cabeçalho; sem cabeçalho, pelo conteúdo das linhas. */
function findColumns(table) {
  for (let h = 0; h < Math.min(table.length, 12); h++) {
    const names = table[h].map(plain);
    const idx = key => names.findIndex(n => COLS[key].test(n));
    const cols = { date: idx("date"), description: idx("description"), amount: idx("amount"), debit: idx("debit"), credit: idx("credit") };
    if (cols.date >= 0 && (cols.amount >= 0 || cols.debit >= 0 || cols.credit >= 0)) return { header: h, ...cols };
  }
  // Sem cabeçalho: a coluna que é sempre data, a que é sempre valor e o texto mais longo.
  const body = table.filter(r => r.length > 1).slice(0, 30);
  const width = Math.max(...body.map(r => r.length));
  const share = test => Array.from({ length: width }, (_, c) => body.filter(r => test(r[c] ?? "")).length / body.length);
  const dates = share(v => parseDate(v)), amounts = share(v => /\d/.test(v) && Number.isFinite(parseAmount(v)));
  const date = dates.findIndex(s => s >= 0.8);
  const amount = amounts.findIndex((s, c) => s >= 0.8 && c !== date);
  if (date < 0 || amount < 0) return null;
  const lengths = Array.from({ length: width }, (_, c) => (c === date || c === amount) ? -1
    : body.reduce((s, r) => s + (r[c] || "").length, 0));
  return { header: -1, date, amount, description: lengths.indexOf(Math.max(...lengths)), debit: -1, credit: -1 };
}

/** CSV do banco ou do cartão. `fitid` não existe: cada linha é identificada pelo conteúdo. */
export function parseCSV(text) {
  const table = splitCSV(text, guessDelimiter(text));
  const cols = findColumns(table);
  if (!cols) return { rows: [], skipped: [], card: false, error: "Não achei as colunas de data e valor nesse arquivo." };
  const rows = [];
  const skipped = [];
  for (const r of table.slice(cols.header + 1)) {
    const date = parseDate(r[cols.date]);
    let amount;
    if (cols.amount >= 0) amount = parseAmount(r[cols.amount]);
    else {
      const out = cols.debit >= 0 ? Math.abs(parseAmount(r[cols.debit]) || 0) : 0;
      const inn = cols.credit >= 0 ? Math.abs(parseAmount(r[cols.credit]) || 0) : 0;
      amount = Math.round((inn - out) * 100) / 100;
    }
    const raw = cols.description >= 0 ? r[cols.description] || "" : "";
    if (!date || !Number.isFinite(amount) || amount === 0) {
      if (r.some(Boolean) && !/saldo/i.test(r.join(" "))) skipped.push(r.join(" ").slice(0, 80));
      continue;
    }
    rows.push({ date, amount, raw, fitid: "" });
  }
  // Fatura de cartão em CSV (ex.: Nubank) traz as compras positivas e o pagamento
  // negativo; extrato de conta traz as saídas negativas. Vale o sinal da maioria.
  const positives = rows.filter(r => r.amount > 0).length;
  return { rows, skipped, card: positives > rows.length / 2 };
}

/* ==================== Juntando ==================== */

// Saídas que normalmente não são gasto novo: pagar a fatura (as compras já estão no
// cartão), guardar dinheiro e mexer entre as próprias contas. Vêm desmarcadas.
const NOT_SPENDING = /pagamento (de )?fatura|fatura (do )?cartao|pgto fatura|pagamento recebido|aplicacao|resgate|poupanca|cdb|tesouro|transferencia entre contas|mesma titularidade|estorno/;

/**
 * Lê o arquivo (texto) e devolve as linhas prontas para a prévia:
 *   { date, amount (positivo), description, kind: "gasto" | "recebi", checked, key }
 * No extrato de conta, saída é gasto; na fatura do cartão, compra (positiva no CSV,
 * negativa no OFX) é gasto. `key` identifica a linha para não importar duas vezes.
 */
export function readStatement(text, fileName = "") {
  const isOFX = /<OFX>|OFXHEADER/i.test(text) || /\.ofx$/i.test(fileName);
  const parsed = isOFX ? parseOFX(text) : parseCSV(text);
  // OFX: sempre negativo = saída. CSV de cartão: positivo = compra.
  const spendSign = !isOFX && parsed.card ? 1 : -1;
  const rows = parsed.rows.map(r => {
    const spending = Math.sign(r.amount) === spendSign;
    const description = cleanDescription(r.raw) || (spending ? "Gasto" : "Entrada");
    return {
      date: r.date,
      amount: Math.abs(r.amount),
      description,
      kind: spending ? "gasto" : "recebi",
      checked: spending && !NOT_SPENDING.test(plain(r.raw)),
      key: importKey(r)
    };
  });
  // Duas linhas iguais no mesmo arquivo (dois cafés no mesmo dia) são dois lançamentos.
  const seen = new Map();
  for (const r of rows) {
    const n = (seen.get(r.key) || 0) + 1;
    seen.set(r.key, n);
    if (n > 1) r.key += `-${n}`;
  }
  return { rows, skipped: parsed.skipped, card: parsed.card, error: parsed.error || (rows.length ? null : "Não achei lançamentos nesse arquivo.") };
}

/** Id estável da linha: o FITID do banco, ou data + valor + descrição. */
export function importKey(r) {
  const base = r.fitid ? `f|${r.fitid}` : `${r.date}|${r.amount}|${plain(r.raw)}`;
  let h = 5381;
  for (const c of base) h = ((h * 33) ^ c.codePointAt(0)) >>> 0;
  return `imp-${h.toString(36)}-${r.date.replace(/-/g, "")}`;
}
