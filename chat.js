// Chat com o Claude dentro do app.
//
// O navegador não fala com a Anthropic nem conhece chave nenhuma: a conversa vai
// para /api/chat (netlify/edge-functions/claude.js) junto com o token de login do
// Firebase, e é a função no servidor que usa a chave e escolhe o modelo.

import {
  auth, db, session, $, money, hoursLabel, escapeHtml, toast,
  settings, budget, isFixedIncome, hourlyRate, saveSettings, categories, catOf, ensureCategory,
  cycleOf, cycleTitle, daysLeftIn, todayKey, fromKey, isDateKey, total, planFor,
  fetchCycle, incomesRef, createExpense, saveExpense, removeExpense, findExpense, createIncome
} from "./core.js";

import {
  collection, query, orderBy, limit, getDocs,
  addDoc, doc, writeBatch
} from "https://www.gstatic.com/firebasejs/12.3.0/firebase-firestore.js";

/* ==================== Constantes ==================== */

const API_URL = "/api/chat";
const HISTORY_LIMIT = 40;   // mensagens carregadas/enviadas por vez

// Versões antigas guardavam a chave da Anthropic no aparelho; ela não é mais usada.
try { localStorage.removeItem("contai.anthropic_key"); } catch {}

/* ==================== Estado ==================== */

const chat = {
  messages: [],     // formato da API: {role, content: bloco[]}
  busy: false,
  onChange: null,     // callback avisando a tela de gastos que um gasto mudou
  onPlanChange: null  // callback para quando o plano (renda, limite, dia de início) mudar
};

export function setExpenseChangeHandler(fn) { chat.onChange = fn; }
export function setPlanChangeHandler(fn) { chat.onPlanChange = fn; }

/* ==================== Ferramentas ==================== */

const CATEGORY_FIELD = {
  type: "string",
  description:
    "Nome da categoria, ex.: Mercado, Uber, Aluguel. Reaproveite uma das categorias do usuário " +
    "quando servir; senão escreva um nome curto e comum, que ela é criada."
};

const TOOLS = [
  {
    name: "lancar_gasto",
    description:
      "Registra um novo gasto. Use sempre que o usuário disser que gastou algo. " +
      "Se ele citar vários gastos na mesma frase, chame a ferramenta uma vez para cada.",
    strict: true,
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["amount", "category", "date", "description"],
      properties: {
        amount: { type: "number", description: "Valor em reais, ex.: 32.5" },
        category: CATEGORY_FIELD,
        date: { type: "string", description: 'Data no formato "AAAA-MM-DD". Use hoje se o usuário não disser outra.' },
        description: { type: "string", description: "Descrição curta, até 60 caracteres. Pode ser vazia." }
      }
    }
  },
  {
    name: "lancar_recebimento",
    description:
      "Registra dinheiro que entrou: freela, bico, pix recebido, bônus, venda. Use quando o usuário " +
      "disser que recebeu algo. No modo salário fixo o salário já é contado sozinho: não lance o " +
      "salário do mês, só entradas extras.",
    strict: true,
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["amount", "date", "description"],
      properties: {
        amount: { type: "number", description: "Valor em reais, ex.: 400" },
        date: { type: "string", description: 'Data no formato "AAAA-MM-DD". Use hoje se o usuário não disser outra.' },
        description: { type: "string", description: "De onde veio, até 60 caracteres. Pode ser vazia." }
      }
    }
  },
  {
    name: "editar_gasto",
    description:
      "Altera um gasto existente. Informe todos os campos: repita os valores atuais " +
      "naquilo que não deve mudar. O id vem da lista de gastos do ciclo.",
    strict: true,
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["id", "amount", "category", "date", "description"],
      properties: {
        id: { type: "string" },
        amount: { type: "number" },
        category: CATEGORY_FIELD,
        date: { type: "string" },
        description: { type: "string" }
      }
    }
  },
  {
    name: "excluir_gasto",
    description: "Exclui um gasto. Confirme com o usuário antes se houver qualquer dúvida sobre qual é.",
    strict: true,
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: { id: { type: "string" } }
    }
  },
  {
    name: "ajustar_plano",
    description:
      "Muda o plano do usuário: se recebe salário fixo ou renda variável, quanto é o salário, " +
      "o limite de gastos por mês, o valor da hora de trabalho e em que dia o mês dele começa. " +
      "Informe todos os campos, repetindo os valores atuais naquilo que não deve mudar. " +
      "Confirme com o usuário antes de chamar.",
    strict: true,
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["incomeType", "income", "limit", "hourlyRate", "weeklyHours", "cycleStartDay"],
      properties: {
        incomeType: { type: "string", enum: ["fixo", "variavel"], description: "fixo = salário; variavel = bicos, freelas" },
        income: { type: "number", description: "Salário por mês, em reais. Na renda variável, repita o valor atual." },
        limit: { type: "number", description: "Quanto pode gastar por mês, em reais" },
        hourlyRate: {
          type: "number",
          description: "Valor da hora que o usuário informou, em reais. Use 0 se ele não sabe: no salário fixo " +
            "a hora passa a ser calculada pelo salário e pelas horas por semana; na renda variável, as horas somem."
        },
        weeklyHours: { type: "integer", description: "Horas trabalhadas por semana, de 1 a 100 (padrão CLT: 44)" },
        cycleStartDay: { type: "integer", description: "Dia do pagamento (fixo) ou dia em que o mês começa (variável), de 1 a 28" }
      }
    }
  },
  {
    name: "consultar_ciclo",
    description:
      "Lê gastos e recebimentos de outro mês (o mês atual já vem no contexto). " +
      "Use para comparar meses ou responder sobre o passado.",
    strict: true,
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["referencia"],
      properties: {
        referencia: {
          type: "string",
          description: 'Qualquer data "AAAA-MM-DD" dentro do mês desejado.'
        }
      }
    }
  }
];

/** Executa uma ferramenta. Devolve texto para o bloco tool_result. */
async function runTool(name, input) {
  switch (name) {
    case "lancar_gasto": {
      if (!(input.amount > 0)) throw new Error("Valor precisa ser maior que zero.");
      const e = await createExpense({ ...input, category: await ensureCategory(input.category) });
      chat.onChange?.(e.date);
      return `Lançado: ${money(e.amount)} em ${catOf(e.category).label}${e.description ? ` (${e.description})` : ""} no dia ${e.date}. Id: ${e.id}.`;
    }
    case "lancar_recebimento": {
      const e = await createIncome(input);
      chat.onChange?.(e.date);
      return `Recebido: +${money(e.amount)}${e.description ? ` (${e.description})` : ""} no dia ${e.date}.`;
    }
    case "editar_gasto": {
      const before = await findExpense(input.id);
      if (!before) throw new Error("Gasto não encontrado. Confira o id na lista do mês.");
      const e = await saveExpense(input.id, { ...input, category: await ensureCategory(input.category) });
      chat.onChange?.(e.date);
      return `Atualizado de ${money(before.amount)}/${catOf(before.category).label}/${before.date} ` +
        `para ${money(e.amount)}/${catOf(e.category).label}/${e.date}.`;
    }
    case "excluir_gasto": {
      const before = await findExpense(input.id);
      if (!before) throw new Error("Gasto não encontrado.");
      await removeExpense(input.id);
      chat.onChange?.(before.date);
      return `Excluído: ${money(before.amount)} em ${catOf(before.category).label} no dia ${before.date}.`;
    }
    case "ajustar_plano": {
      const { incomeType, income, limit, hourlyRate: typedRate, weeklyHours, cycleStartDay } = input;
      const fixed = incomeType === "fixo";
      if (fixed && income <= 0) throw new Error("O salário precisa ser maior que zero.");
      if (typedRate < 0) throw new Error("O valor da hora não pode ser negativo.");
      if (weeklyHours < 1 || weeklyHours > 100) throw new Error("As horas por semana precisam estar entre 1 e 100.");
      if (limit <= 0 || (fixed && limit > income)) {
        throw new Error("O limite precisa ser maior que zero e, no salário fixo, no máximo igual ao salário.");
      }
      if (cycleStartDay < 1 || cycleStartDay > 28) throw new Error("O dia precisa estar entre 1 e 28.");
      const next = await saveSettings({
        incomeType, income, limit, hourlyRate: typedRate, weeklyHours, cycleStartDay,
        rateMode: typedRate > 0 ? "manual" : "auto"
      });
      chat.onPlanChange?.();
      const rate = hourlyRate();
      const rateText = !next.showHours ? "Horas de trabalho desligadas."
        : rate ? `Hora a ${money(rate)}.` : "Sem valor da hora: os gastos não aparecem em horas.";
      return fixed
        ? `Plano salvo: salário de ${money(next.income)} no dia ${next.cycleStartDay}, limite de ${money(next.limit)}, ` +
          `sobrando ${money(next.income - next.limit)} por mês. ${rateText}`
        : `Plano salvo: renda variável, mês começando no dia ${next.cycleStartDay}, limite de ${money(next.limit)}. ${rateText}`;
    }
    case "consultar_ciclo": {
      if (!isDateKey(input.referencia)) throw new Error('Use uma data no formato "AAAA-MM-DD".');
      const cycle = cycleOf(fromKey(input.referencia));
      const [expenses, incomes] = await Promise.all([fetchCycle(cycle), fetchCycle(cycle, incomesRef())]);
      return describeCycle(cycle, expenses, incomes);
    }
    default:
      throw new Error(`Ferramenta desconhecida: ${name}`);
  }
}

/* ==================== Contexto enviado ao modelo ==================== */

function describeCycle(cycle, expenses, incomes) {
  const spent = total(expenses);
  const extras = total(incomes);
  const { fixed, ended, received, saved } = planFor(cycle, spent, extras);
  const lines = [
    `Mês ${cycleTitle(cycle)} (${cycle.startKey} a ${cycle.endKey})`,
    `Recebido: ${money(received)}` +
      (fixed ? ` (salário ${money(settings.income)} + extras ${money(extras)})` : " (soma dos recebimentos lançados)"),
    `Gasto: ${money(spent)} de ${money(budget())} — ainda pode gastar ${money(budget() - spent)}`,
    `${ended ? "Sobrou" : fixed ? "Vai sobrar se não passar do limite" : "Sobrando até agora"}: ${money(saved)}`,
    "Por categoria:",
    ...[...expenses.reduce((acc, e) => {
      const label = catOf(e.category).label;
      return acc.set(label, (acc.get(label) || 0) + (e.amount || 0));
    }, new Map())].map(([label, value]) => `  ${label}: ${money(value)}`)
  ];
  if (!expenses.length) {
    lines.push("Sem gastos neste mês.");
  } else {
    lines.push("Gastos (id | data | categoria | valor | descrição):");
    for (const e of expenses) {
      lines.push(`  ${e.id} | ${e.date} | ${catOf(e.category).label} | ${Number(e.amount).toFixed(2)} | ${e.description || "-"}`);
    }
  }
  if (incomes.length) {
    lines.push("Recebimentos (data | valor | descrição):");
    for (const e of incomes) lines.push(`  ${e.date} | ${Number(e.amount).toFixed(2)} | ${e.description || "-"}`);
  }
  return lines.join("\n");
}

async function buildSystemPrompt() {
  const cycle = cycleOf(new Date());
  const [expenses, incomes] = await Promise.all([fetchCycle(cycle), fetchCycle(cycle, incomesRef())]);
  const spent = total(expenses);
  const left = budget() - spent;
  const days = daysLeftIn(cycle);
  const day = settings.cycleStartDay;

  return [
    "Você é o assistente financeiro dentro do Cont.Ai, um app pessoal de controle de gastos.",
    "Fale português do Brasil, de forma direta, curta e simples, como um amigo que entende de dinheiro.",
    "Sem formalidade, sem jargão financeiro e sem repetir o que o usuário disse.",
    "Com o usuário, diga \"mês\" ou \"período\", nunca \"ciclo\".",
    "",
    "COMO FUNCIONA O DINHEIRO DO USUÁRIO",
    isFixedIncome()
      ? `- Recebe salário fixo de ${money(settings.income)}, que cai no dia ${day}. O mês dele vai do dia ${day} até a véspera do próximo pagamento.`
      : `- A renda varia (bicos, freelas). Cada valor que entra é lançado com lancar_recebimento. O mês dele começa no dia ${day}.`,
    `- Pode gastar até ${money(budget())} por mês. O que sobra do que entrou é o que ele guarda; gastar além do limite come essa sobra.`,
    hourlyRate()
      ? `- ${money(hourlyRate())} equivale a 1 hora de trabalho. Sempre que citar um valor relevante, diga também quanto é em horas.`
      : "- O usuário não usa a conversão em horas de trabalho: não fale em horas.",
    !settings.showHours ? null
      : isFixedIncome() && settings.rateMode === "auto"
        ? `- O valor da hora vem do salário: ${settings.weeklyHours}h por semana (${settings.weeklyHours * 5}h no mês).`
        : settings.hourlyRate ? "- O valor da hora foi informado pelo usuário." : null,
    `- Categorias que o usuário já criou: ${categories.map(c => c.label).join(", ") || "nenhuma ainda"}.`,
    "",
    "COMO AGIR",
    "- Quando o usuário disser que gastou algo, lance na hora com lancar_gasto, sem pedir confirmação. Um gasto = uma chamada.",
    "- Quando disser que recebeu dinheiro, lance com lancar_recebimento. No salário fixo, não lance o salário do mês: ele já conta sozinho.",
    "- Se ele não disser a categoria, use a mais provável entre as que ele já tem; se nenhuma servir, crie uma com nome curto e comum (Mercado, Uber, Farmácia). Não crie variações de uma que já existe. Se não disser a data, use hoje.",
    "- Depois de lançar, confirme em uma linha: valor, categoria e quanto ainda pode gastar no mês.",
    "- Só exclua algo se o pedido for claro.",
    "- Para perguntas sobre outro mês, use consultar_ciclo. Nunca invente números: eles vêm dos dados abaixo ou das ferramentas.",
    "- Para mudar salário, tipo de renda, limite, valor da hora ou o dia em que o mês começa, use ajustar_plano. Confirme com o usuário antes.",
    "- Respostas de 1 a 4 frases. Listas só quando forem realmente ajudar.",
    "",
    "SITUAÇÃO AGORA",
    `Hoje é ${todayKey()}.`,
    days > 0
      ? `Faltam ${days} dia(s) para o mês fechar. Dá para gastar ${money(Math.max(0, left) / days)} por dia.`
      : "O mês atual já fechou.",
    left < 0
      ? `Passou do limite em ${money(-left)}${hoursLabel(-left) ? ` (${hoursLabel(-left)})` : ""}, o que come a sobra.`
      : null,
    "",
    describeCycle(cycle, expenses, incomes)
  ].filter(v => v !== null).join("\n");
}

/* ==================== Chamada à API ==================== */

/**
 * Faz uma rodada de streaming e devolve {blocks, stopReason}.
 * onText recebe cada pedaço de texto conforme ele chega.
 */
async function streamTurn(system, messages, onText, signal) {
  // Token do login atual; o Firebase renova sozinho quando está perto de vencer.
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error("Entre na sua conta para usar o chat.");

  // Modelo, limite de tokens e demais opções da API são definidos na função do servidor.
  const res = await fetch(API_URL, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ system, messages, tools: TOOLS })
  });

  if (!res.ok) throw new Error(await describeHttpError(res));

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const blocks = [];
  let stopReason = null;
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split("\n\n");
    buffer = chunks.pop();                       // resto incompleto fica para a próxima volta

    for (const chunk of chunks) {
      const line = chunk.split("\n").find(l => l.startsWith("data:"));
      if (!line) continue;

      let ev;
      try { ev = JSON.parse(line.slice(5).trim()); } catch { continue; }

      if (ev.type === "content_block_start") {
        blocks[ev.index] = { ...ev.content_block, _json: "" };
      } else if (ev.type === "content_block_delta") {
        const b = blocks[ev.index];
        if (!b) continue;
        if (ev.delta.type === "text_delta") { b.text = (b.text || "") + ev.delta.text; onText(ev.delta.text); }
        else if (ev.delta.type === "input_json_delta") { b._json += ev.delta.partial_json; }
      } else if (ev.type === "content_block_stop") {
        const b = blocks[ev.index];
        if (b?.type === "tool_use") {
          try { b.input = JSON.parse(b._json || "{}"); }
          catch { b.input = null; }             // JSON truncado: tratado como erro de ferramenta
        }
      } else if (ev.type === "message_delta") {
        stopReason = ev.delta?.stop_reason ?? stopReason;
      } else if (ev.type === "error") {
        throw new Error(ev.error?.message || "Erro no streaming.");
      }
    }
  }

  // Blocos "thinking" voltam vazios (display padrão) e não vão de volta ao modelo.
  // Blocos de texto vazios também saem: a API recusa a mensagem se um deles voltar.
  const clean = blocks
    .filter(b => b && (b.type === "tool_use" || (b.type === "text" && b.text?.trim())))
    .map(({ _json, ...b }) => b);

  return { blocks: clean, stopReason };
}

/**
 * Corta o histórico sem partir um par tool_use/tool_result: a API recusa um
 * tool_result cujo tool_use ficou de fora da janela.
 */
function trimHistory(messages) {
  const window = messages.slice(-HISTORY_LIMIT);
  let start = 0;
  while (start < window.length) {
    const m = window[start];
    const orphanResult = m.role === "user" && m.content.some(b => b.type === "tool_result");
    if (m.role === "user" && !orphanResult) break;
    start++;
  }
  // Se tudo foi descartado, manda só a última mensagem do usuário.
  return start < window.length ? window.slice(start) : messages.slice(-1);
}

async function describeHttpError(res) {
  // Erros da própria função do servidor já vêm com a mensagem pronta para mostrar.
  const ours = res.headers.get("x-contai-error") === "1";
  let detail = "";
  try { detail = (await res.json())?.error?.message || ""; } catch {}
  if (ours && detail) return detail;

  // Daqui para baixo, o erro veio da API da Anthropic (ou a função não existe no endereço).
  if (res.status === 404) return "O chat não está disponível neste endereço. Use o app publicado no Netlify.";
  if (res.status === 401) return "A chave da Anthropic configurada no Netlify é inválida. Troque em Environment variables.";
  if (res.status === 429) return "Muitas mensagens em pouco tempo. Tente daqui a pouco.";
  if (res.status === 400 && /credit|balance/i.test(detail)) return "Acabaram os créditos da conta da Anthropic.";
  if (res.status >= 500) return "A API da Anthropic está instável agora. Tente de novo.";
  return detail || `Erro ${res.status} no chat.`;
}

/* ==================== Loop de conversa ==================== */

async function send(text) {
  if (chat.busy) return;

  chat.busy = true;
  setComposerEnabled(false);

  const userMsg = { role: "user", content: [{ type: "text", text }] };
  chat.messages.push(userMsg);
  appendBubble("user", text);
  persist(userMsg);

  let dots = appendThinking();
  let bubble = null;

  try {
    const system = await buildSystemPrompt();

    // Cada rodada pode gerar texto e chamadas de ferramenta; o loop só termina
    // quando o modelo para de pedir ferramentas.
    for (let round = 0; round < 6; round++) {
      if (!dots) dots = appendThinking();
      bubble = null;
      let live = "";

      const onText = piece => {
        if (!bubble) { dots?.remove(); dots = null; bubble = appendBubble("assistant", ""); }
        live += piece;
        bubble.innerHTML = renderMarkdown(live);
        scrollToEnd();
      };

      const { blocks, stopReason } = await streamTurn(
        system, trimHistory(chat.messages), onText
      );

      dots?.remove();
      dots = null;

      if (stopReason === "refusal") {
        appendBubble("assistant", "Não consegui responder a isso.");
        break;
      }
      if (!blocks.length) break;   // nada aproveitável nesta rodada

      const assistantMsg = { role: "assistant", content: blocks };
      chat.messages.push(assistantMsg);
      persist(assistantMsg);

      const calls = blocks.filter(b => b.type === "tool_use");
      if (stopReason !== "tool_use" || !calls.length) break;

      const results = [];
      for (const call of calls) {
        try {
          if (call.input === null) throw new Error("Não entendi os dados da ação. Repita o pedido.");
          const out = await runTool(call.name, call.input);
          results.push({ type: "tool_result", tool_use_id: call.id, content: out });
          appendAction(out);
        } catch (err) {
          results.push({
            type: "tool_result", tool_use_id: call.id, is_error: true,
            content: err?.message || "Falha ao executar a ação."
          });
          appendAction(`Falhou: ${err?.message || "erro na ação"}`, true);
        }
      }

      const resultMsg = { role: "user", content: results };
      chat.messages.push(resultMsg);
      persist(resultMsg);
    }
  } catch (err) {
    console.error(err);
    const target = bubble || appendBubble("assistant", "");
    target.classList.add("err");
    target.textContent = err?.message || "Não consegui falar com a API.";
  } finally {
    dots?.remove();
    chat.busy = false;
    setComposerEnabled(true);
    scrollToEnd();
  }
}

/* ==================== Histórico no Firestore ==================== */

// O Firestore não aceita array dentro de array, então o conteúdo vai como JSON.
const chatRef = () => collection(db, "users", session.uid, "chat");

function persist(msg) {
  addDoc(chatRef(), {
    role: msg.role,
    blocks: JSON.stringify(msg.content),
    seq: Date.now()
  }).catch(err => console.warn("histórico:", err));
}

async function loadHistory() {
  chat.messages = [];
  clearLog();
  try {
    const snap = await getDocs(query(chatRef(), orderBy("seq", "desc"), limit(HISTORY_LIMIT)));
    const docs = snap.docs.reverse();
    for (const d of docs) {
      const { role, blocks } = d.data();
      let content;
      try { content = JSON.parse(blocks); } catch { continue; }
      chat.messages.push({ role, content });
      replayBubble(role, content);
    }
  } catch (err) {
    console.warn("histórico:", err);
  }
  $("chat-empty")?.classList.toggle("hidden", chat.messages.length > 0);
  scrollToEnd();
}

function replayBubble(role, content) {
  for (const b of content) {
    if (b.type === "text" && b.text?.trim()) appendBubble(role, b.text);
    else if (b.type === "tool_result" && !b.is_error) appendAction(b.content);
  }
}

async function clearHistory() {
  if (!confirm("Apagar toda a conversa? Os gastos não são afetados.")) return;
  try {
    const snap = await getDocs(query(chatRef(), orderBy("seq", "desc"), limit(400)));
    const batch = writeBatch(db);
    snap.docs.forEach(d => batch.delete(doc(chatRef(), d.id)));
    await batch.commit();
  } catch (err) {
    console.warn(err);
  }
  chat.messages = [];
  clearLog();
  toast("Conversa apagada.");
}

/* ==================== Interface ==================== */

/** Limpa as mensagens sem remover o aviso de conversa vazia, que mora no mesmo container. */
function clearLog() {
  for (const child of [...$("chat-log").children]) {
    if (child.id !== "chat-empty") child.remove();
  }
  $("chat-empty")?.classList.remove("hidden");
}

function appendBubble(role, text) {
  $("chat-empty")?.classList.add("hidden");
  const el = document.createElement("div");
  el.className = `bubble ${role}`;
  el.innerHTML = renderMarkdown(text);
  $("chat-log").appendChild(el);
  scrollToEnd();
  return el;
}

function appendAction(text, failed = false) {
  const el = document.createElement("div");
  el.className = failed ? "action fail" : "action";
  el.textContent = String(text).split("\n")[0];
  $("chat-log").appendChild(el);
  scrollToEnd();
  return el;
}

function appendThinking() {
  const el = document.createElement("div");
  el.className = "bubble assistant typing";
  el.innerHTML = "<i></i><i></i><i></i>";
  $("chat-log").appendChild(el);
  scrollToEnd();
  return el;
}

function scrollToEnd() {
  const log = $("chat-log");
  log.scrollTop = log.scrollHeight;
}

function setComposerEnabled(on) {
  $("chat-input").disabled = !on;
  $("chat-send").disabled = !on;
}

/** Markdown mínimo: negrito, itálico, código e quebras de linha. */
function renderMarkdown(text) {
  return escapeHtml(text)
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|\s)\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/^[-–]\s+/gm, "• ")
    .replace(/\n/g, "<br>");
}

/* ==================== Ligações ==================== */

export function initChat() {
  $("btn-chat").addEventListener("click", async () => {
    $("chat-screen").classList.remove("hidden");
    if (!chat.messages.length) await loadHistory();
    setTimeout(() => $("chat-input").focus(), 200);
  });

  $("chat-close").addEventListener("click", () => $("chat-screen").classList.add("hidden"));
  $("chat-clear").addEventListener("click", clearHistory);

  $("chat-form").addEventListener("submit", e => {
    e.preventDefault();
    const input = $("chat-input");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    input.style.height = "auto";
    send(text);
  });

  // Textarea que cresce até 5 linhas; Enter envia, Shift+Enter quebra linha.
  const input = $("chat-input");
  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
  });
  input.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $("chat-form").requestSubmit();
    }
  });
}

export function resetChat() {
  chat.messages = [];
  if ($("chat-log")) clearLog();
  $("chat-screen")?.classList.add("hidden");
}
