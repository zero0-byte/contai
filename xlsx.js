// Gera um arquivo .xlsx (Excel) de verdade, sem biblioteca: um zip com os XML do formato.
// Diferente do CSV, abre igual no Excel, no Numbers do iPhone e no Google Planilhas, em
// qualquer idioma: datas são datas, valores são números (dá para somar) e em reais.
//
// Uma planilha: { name, columns: [{ title, width, type }], rows: [[...]], totals? }.
// type: "text" (padrão), "date" (chave AAAA-MM-DD), "money" (reais com sinal: entrada em
// verde com +, saída em vermelho com -) ou "amount" (reais sem cor).
// Opcional: uma tabela dinâmica de verdade (ver buildXlsx).

const enc = new TextEncoder();

/* ==================== Zip (sem compressão) ==================== */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** files: [{ name, data: string }] → Uint8Array do zip. */
export function zip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = enc.encode(f.data);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);          // versão necessária
    local.setUint16(6, 0x0800, true);      // nomes em UTF-8
    local.setUint16(8, 0, true);           // sem compressão
    local.setUint16(10, 0, true);          // hora
    local.setUint16(12, 0x21, true);       // data: 01/01/1980
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, data);

    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, 0, true);
    dir.setUint16(12, 0, true);
    dir.setUint16(14, 0x21, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, data.length, true);
    dir.setUint32(24, data.length, true);
    dir.setUint16(28, name.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const dirSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, dirSize, true);
  end.setUint32(16, offset, true);

  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

/* ==================== Planilha ==================== */

const esc = s => String(s)
  // Caracteres de controle quebram o XML (e o Excel se recusa a abrir).
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** "AAAA-MM-DD" → número de série do Excel (dias desde 30/12/1899). */
export function dateSerial(key) {
  const [y, m, d] = key.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

/** Coluna 0 → "A", 26 → "AA". */
const colName = i => (i >= 26 ? colName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));

const round2 = n => Math.round(n * 100) / 100;

// Índices do cellXfs abaixo.
const STYLE = { text: 0, header: 1, date: 2, plus: 3, minus: 4, amount: 5, total: 6, note: 7 };
// Entrada em verde com +, saída em vermelho com -. A cor vai no formato (vale também dentro
// da tabela dinâmica) e na fonte (o Numbers e o Google Planilhas ignoram cor no formato).
const SIGNED_FMT = 165;

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="[Color10]+&quot;R$&quot; #,##0.00;[Red]-&quot;R$&quot; #,##0.00;&quot;R$&quot; 0.00"/><numFmt numFmtId="166" formatCode="&quot;R$&quot; #,##0.00;-&quot;R$&quot; #,##0.00"/></numFmts>
<fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FF008000"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FFFF0000"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF666666"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8F0FE"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="8">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="165" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;
const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;

/** Monta células, guardando os textos na tabela compartilhada (sharedStrings). */
function cellMaker(strings) {
  const str = s => {
    if (!strings.index.has(s)) { strings.index.set(s, strings.list.length); strings.list.push(s); }
    return strings.index.get(s);
  };
  return (value, type, ref, style) => {
    if (value === null || value === undefined || value === "") return "";
    if (type === "date") return `<c r="${ref}" s="${STYLE.date}"><v>${dateSerial(value)}</v></c>`;
    if (type === "money" || type === "amount") {
      const n = round2(Number(value));
      if (!Number.isFinite(n)) return "";
      const s = style ?? (type === "amount" ? STYLE.amount : n < 0 ? STYLE.minus : STYLE.plus);
      return `<c r="${ref}" s="${s}"><v>${n}</v></c>`;
    }
    return `<c r="${ref}" t="s"${style ? ` s="${style}"` : ""}><v>${str(String(value))}</v></c>`;
  };
}

const colsXml = widths => `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w || 14}" customWidth="1"/>`).join("")}</cols>`;

function sheetXml(sheet, cell) {
  const { columns, rows, totals } = sheet;
  const header = `<row r="1">${columns.map((c, i) => cell(c.title, "text", `${colName(i)}1`, STYLE.header)).join("")}</row>`;
  const body = rows.map((row, r) =>
    `<row r="${r + 2}">${columns.map((c, i) => cell(row[i], c.type, `${colName(i)}${r + 2}`)).join("")}</row>`
  ).join("");

  // Linha de total com fórmula SOMA, que continua certa se a pessoa apagar linhas.
  let total = "";
  const last = rows.length + 1;
  if (totals && rows.length) {
    const r = last + 1;
    total = `<row r="${r}">${columns.map((c, i) => {
      const ref = `${colName(i)}${r}`;
      if (i === 0) return cell("Total", "text", ref, STYLE.header);
      if (c.type !== "money" && c.type !== "amount") return "";
      const sum = round2(rows.reduce((s, row) => s + (Number(row[i]) || 0), 0));
      return `<c r="${ref}" s="${STYLE.total}"><f>SUM(${colName(i)}2:${colName(i)}${last})</f><v>${sum}</v></c>`;
    }).join("")}</row>`;
  }

  return `${XML}<worksheet ${NS}>
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
${colsXml(columns.map(c => c.width))}
<sheetData>${header}${body}${total}</sheetData>
${rows.length ? `<autoFilter ref="A1:${colName(columns.length - 1)}${last}"/>` : ""}
</worksheet>`;
}

/* ==================== Tabela dinâmica ==================== */

// Uma tabela dinâmica do Excel são três partes: o cache (os campos e os valores distintos
// de cada um), os registros (cada linha da origem apontando para esses valores) e a
// definição (o que vai nas linhas, nas colunas e na soma). Com refreshOnLoad o Excel
// recalcula tudo ao abrir; as células já vêm preenchidas com o mesmo resultado para quem
// abre no Modo de Exibição Protegida ou num app que não recalcula.

const isoDate = key => `${key}T00:00:00`;

/** Valores distintos de cada coluna de texto, na ordem em que aparecem (ou na pedida). */
function pivotCache(source, order = {}) {
  return source.columns.map((c, i) => {
    if (c.type === "date" || c.type === "money" || c.type === "amount") return null;
    const values = [...new Set(source.rows.map(r => r[i] ?? ""))];
    if (order[i]) values.sort(order[i]);
    // O vazio fica por último, como o Excel faz.
    const items = values.filter(v => v !== "");
    return { items, blank: values.includes(""), index: new Map(items.map((v, k) => [v, k])) };
  });
}

function pivotParts(pivot, source, cell) {
  const { rows: rowFields, cols: colFields, value, caption } = pivot;
  const cache = pivotCache(source, pivot.order);
  const xOf = (field, v) => (v === "" || v === null || v === undefined ? cache[field].items.length : cache[field].index.get(v));

  const cacheFields = source.columns.map((c, i) => {
    const vals = source.rows.map(r => r[i]);
    if (c.type === "date") {
      const sorted = vals.filter(Boolean).sort();
      return `<cacheField name="${esc(c.title)}" numFmtId="14"><sharedItems containsSemiMixedTypes="0" containsNonDate="0" containsDate="1" containsString="0" minDate="${isoDate(sorted[0])}" maxDate="${isoDate(sorted[sorted.length - 1])}"/></cacheField>`;
    }
    if (c.type === "money" || c.type === "amount") {
      const nums = vals.map(v => round2(Number(v) || 0));
      const ints = nums.every(Number.isInteger) ? ` containsInteger="1"` : "";
      return `<cacheField name="${esc(c.title)}" numFmtId="0"><sharedItems containsSemiMixedTypes="0" containsString="0" containsNumber="1"${ints} minValue="${Math.min(...nums)}" maxValue="${Math.max(...nums)}"/></cacheField>`;
    }
    const f = cache[i];
    const count = f.items.length + (f.blank ? 1 : 0);
    return `<cacheField name="${esc(c.title)}" numFmtId="0"><sharedItems${f.blank ? ` containsBlank="1"` : ""} count="${count}">${
      f.items.map(v => `<s v="${esc(v)}"/>`).join("")}${f.blank ? "<m/>" : ""}</sharedItems></cacheField>`;
  });

  const records = source.rows.map(r => `<r>${source.columns.map((c, i) => {
    if (c.type === "date") return `<d v="${isoDate(r[i])}"/>`;
    if (c.type === "money" || c.type === "amount") return `<n v="${round2(Number(r[i]) || 0)}"/>`;
    return `<x v="${xOf(i, r[i])}"/>`;
  }).join("")}</r>`).join("");

  const axisOf = i => (rowFields.includes(i) ? "axisRow" : colFields.includes(i) ? "axisCol" : null);
  const pivotFields = source.columns.map((c, i) => {
    const axis = axisOf(i);
    if (axis) {
      const n = cache[i].items.length + (cache[i].blank ? 1 : 0);
      return `<pivotField axis="${axis}" compact="0" outline="0" showAll="0" defaultSubtotal="0"><items count="${n}">${
        Array.from({ length: n }, (_, k) => `<item x="${k}"/>`).join("")}</items></pivotField>`;
    }
    return `<pivotField${i === value ? ` dataField="1"` : ""} compact="0" outline="0" showAll="0" defaultSubtotal="0"/>`;
  });

  // O resultado, igual ao que o Excel desenha: Tipo e Categoria nas linhas, Mês nas colunas.
  const label = (field, v) => (v === "" || v === undefined ? "(vazio)" : v);
  const colKeys = cache[colFields[0]].items.concat(cache[colFields[0]].blank ? [""] : []);
  const groups = new Map();
  for (const r of source.rows) {
    const key = rowFields.map(f => xOf(f, r[f])).join("|");
    if (!groups.has(key)) groups.set(key, { keys: rowFields.map(f => r[f] ?? ""), sums: new Map(), total: 0 });
    const g = groups.get(key);
    const col = r[colFields[0]] ?? "";
    const v = Number(r[value]) || 0;
    g.sums.set(col, (g.sums.get(col) || 0) + v);
    g.total += v;
  }
  const ordered = [...groups.entries()]
    .sort(([a], [b]) => { const x = a.split("|").map(Number), y = b.split("|").map(Number); return x[0] - y[0] || x[1] - y[1]; })
    .map(([, g]) => g);

  const top = 3;
  const firstData = rowFields.length;
  const lastColIdx = firstData + colKeys.length;          // coluna do Total geral
  const lastRow = top + 1 + ordered.length + 1;
  const ref = `A${top}:${colName(lastColIdx)}${lastRow}`;
  const rowsXml = [];
  rowsXml.push(`<row r="1">${cell(pivot.note || "", "text", "A1", STYLE.note)}</row>`);
  rowsXml.push(`<row r="${top}">${cell(caption, "text", `A${top}`, STYLE.header)}${cell(source.columns[colFields[0]].title, "text", `${colName(firstData)}${top}`, STYLE.header)}</row>`);
  rowsXml.push(`<row r="${top + 1}">${[
    ...rowFields.map((f, k) => cell(source.columns[f].title, "text", `${colName(k)}${top + 1}`, STYLE.header)),
    ...colKeys.map((k, j) => cell(label(colFields[0], k), "text", `${colName(firstData + j)}${top + 1}`, STYLE.header)),
    cell("Total geral", "text", `${colName(lastColIdx)}${top + 1}`, STYLE.header)
  ].join("")}</row>`);
  ordered.forEach((g, n) => {
    const r = top + 2 + n;
    rowsXml.push(`<row r="${r}">${[
      ...g.keys.map((k, j) => cell(label(rowFields[j], k), "text", `${colName(j)}${r}`)),
      ...colKeys.map((k, j) => (g.sums.has(k) ? cell(g.sums.get(k), "money", `${colName(firstData + j)}${r}`) : "")),
      cell(g.total, "money", `${colName(lastColIdx)}${r}`)
    ].join("")}</row>`);
  });
  const colTotals = colKeys.map(k => ordered.reduce((s, g) => s + (g.sums.get(k) || 0), 0));
  rowsXml.push(`<row r="${lastRow}">${[
    cell("Total geral", "text", `A${lastRow}`, STYLE.header),
    ...colTotals.map((t, j) => cell(t, "money", `${colName(firstData + j)}${lastRow}`)),
    cell(colTotals.reduce((a, b) => a + b, 0), "money", `${colName(lastColIdx)}${lastRow}`)
  ].join("")}</row>`);

  const sheet = `${XML}<worksheet ${NS}>
<sheetViews><sheetView workbookViewId="0"/></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
${colsXml([...rowFields.map(f => source.columns[f].width), ...colKeys.map(() => 14), 15])}
<sheetData>${rowsXml.join("")}</sheetData>
</worksheet>`;

  const definition = `${XML}<pivotCacheDefinition ${NS} r:id="rId1" refreshOnLoad="1" createdVersion="6" refreshedVersion="6" minRefreshableVersion="3" recordCount="${source.rows.length}">
<cacheSource type="worksheet"><worksheetSource ref="A1:${colName(source.columns.length - 1)}${source.rows.length + 1}" sheet="${esc(source.name)}"/></cacheSource>
<cacheFields count="${cacheFields.length}">${cacheFields.join("")}</cacheFields>
</pivotCacheDefinition>`;

  const recordsXml = `${XML}<pivotCacheRecords ${NS} count="${source.rows.length}">${records}</pivotCacheRecords>`;

  const table = `${XML}<pivotTableDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" name="TabelaDinamica1" cacheId="1" applyNumberFormats="0" applyBorderFormats="0" applyFontFormats="0" applyPatternFormats="0" applyAlignmentFormats="0" applyWidthHeightFormats="1" dataCaption="Valores" grandTotalCaption="Total geral" updatedVersion="6" minRefreshableVersion="3" useAutoFormatting="1" itemPrintTitles="1" createdVersion="6" indent="0" compact="0" compactData="0" multipleFieldFilters="0">
<location ref="${ref}" firstHeaderRow="1" firstDataRow="2" firstDataCol="${firstData}"/>
<pivotFields count="${pivotFields.length}">${pivotFields.join("")}</pivotFields>
<rowFields count="${rowFields.length}">${rowFields.map(f => `<field x="${f}"/>`).join("")}</rowFields>
<rowItems count="1"><i t="grand"><x/></i></rowItems>
<colFields count="${colFields.length}">${colFields.map(f => `<field x="${f}"/>`).join("")}</colFields>
<colItems count="1"><i t="grand"><x/></i></colItems>
<dataFields count="1"><dataField name="${esc(caption)}" fld="${value}" baseField="0" baseItem="0" numFmtId="${SIGNED_FMT}"/></dataFields>
<pivotTableStyleInfo name="PivotStyleLight16" showRowHeaders="1" showColHeaders="1" showRowStripes="0" showColStripes="0" showLastColumn="1"/>
</pivotTableDefinition>`;

  return { sheet, definition, records: recordsXml, table };
}

/* ==================== Arquivo ==================== */

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const CT = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const rels = list => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${
  list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join("")}</Relationships>`;

/**
 * sheets: [{ name, columns, rows, totals? }] → Uint8Array do .xlsx.
 * pivot (opcional): { name, source (índice da aba de origem), at (posição da aba nova),
 * rows: [colunas nas linhas], cols: [uma coluna], value (coluna somada), caption, note?,
 * order?: { [coluna]: comparador } }. Sem linhas na origem, a tabela dinâmica fica de fora.
 */
export function buildXlsx(sheets, pivot = null) {
  const strings = { list: [], index: new Map() };
  const cell = cellMaker(strings);
  // Nome de aba: até 31 caracteres, sem : \ / ? * [ ]
  const clean = s => String(s).replace(/[:\\/?*[\]]/g, " ").slice(0, 31);
  sheets = sheets.map(s => ({ ...s, name: clean(s.name) }));

  const tabs = sheets.map(s => ({ name: s.name, xml: sheetXml(s, cell), filter: s.rows.length ? s : null }));
  let pv = null;
  if (pivot && sheets[pivot.source]?.rows.length) {
    pv = pivotParts(pivot, sheets[pivot.source], cell);
    tabs.splice(pivot.at ?? tabs.length, 0, { name: clean(pivot.name), xml: pv.sheet, pivot: true });
  }

  const files = [];
  const n = tabs.length;
  const pivotTab = tabs.findIndex(t => t.pivot);
  const wbRels = tabs.map((_, i) => [`rId${i + 1}`, "worksheet", `worksheets/sheet${i + 1}.xml`]);
  wbRels.push([`rId${n + 1}`, "styles", "styles.xml"], [`rId${n + 2}`, "sharedStrings", "sharedStrings.xml"]);
  if (pv) wbRels.push([`rId${n + 3}`, "pivotCacheDefinition", "pivotCache/pivotCacheDefinition1.xml"]);

  const filters = tabs.map((t, i) => (t.filter
    ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(t.name).replace(/'/g, "''")}'!$A$1:$${colName(t.filter.columns.length - 1)}$${t.filter.rows.length + 1}</definedName>`
    : "")).join("");

  files.push(
    { name: "[Content_Types].xml", data: `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="${CT}.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="${CT}.styles+xml"/>
<Override PartName="/xl/sharedStrings.xml" ContentType="${CT}.sharedStrings+xml"/>
${tabs.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${CT}.worksheet+xml"/>`).join("\n")}
${pv ? `<Override PartName="/xl/pivotTables/pivotTable1.xml" ContentType="${CT}.pivotTable+xml"/>
<Override PartName="/xl/pivotCache/pivotCacheDefinition1.xml" ContentType="${CT}.pivotCacheDefinition+xml"/>
<Override PartName="/xl/pivotCache/pivotCacheRecords1.xml" ContentType="${CT}.pivotCacheRecords+xml"/>` : ""}
</Types>` },
    { name: "_rels/.rels", data: rels([["rId1", "officeDocument", "xl/workbook.xml"]]) },
    { name: "xl/workbook.xml", data: `${XML}<workbook ${NS}>
<sheets>${tabs.map((t, i) => `<sheet name="${esc(t.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>
${filters ? `<definedNames>${filters}</definedNames>` : ""}
${pv ? `<pivotCaches><pivotCache cacheId="1" r:id="rId${n + 3}"/></pivotCaches>` : ""}
</workbook>` },
    { name: "xl/_rels/workbook.xml.rels", data: rels(wbRels) },
    { name: "xl/styles.xml", data: STYLES_XML },
    ...tabs.map((t, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: t.xml }))
  );
  if (pv) {
    files.push(
      { name: `xl/worksheets/_rels/sheet${pivotTab + 1}.xml.rels`, data: rels([["rId1", "pivotTable", "../pivotTables/pivotTable1.xml"]]) },
      { name: "xl/pivotTables/pivotTable1.xml", data: pv.table },
      { name: "xl/pivotTables/_rels/pivotTable1.xml.rels", data: rels([["rId1", "pivotCacheDefinition", "../pivotCache/pivotCacheDefinition1.xml"]]) },
      { name: "xl/pivotCache/pivotCacheDefinition1.xml", data: pv.definition },
      { name: "xl/pivotCache/_rels/pivotCacheDefinition1.xml.rels", data: rels([["rId1", "pivotCacheRecords", "pivotCacheRecords1.xml"]]) },
      { name: "xl/pivotCache/pivotCacheRecords1.xml", data: pv.records }
    );
  }
  // Os textos são coletados ao montar as abas, então esta parte vem por último.
  files.push({ name: "xl/sharedStrings.xml", data: `${XML}<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.list.length}" uniqueCount="${strings.list.length}">${
    strings.list.map(s => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join("")}</sst>` });
  return zip(files);
}
