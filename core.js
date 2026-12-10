// Núcleo compartilhado: configuração, Firebase, datas, formatação e CRUD.
// Usado tanto pela tela de gastos (app.js) quanto pelo chat (chat.js).

import { initializeApp } from "https://www.gstatic.com/firebasejs/12.3.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/12.3.0/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentSingleTabManager,
  collection, query, where, orderBy, limit as queryLimit, getDocs, getDoc, getDocsFromCache, getDocFromCache, setDoc,
  updateDoc, deleteDoc, deleteField, doc, serverTimestamp, writeBatch, waitForPendingWrites,
  terminate, clearIndexedDbPersistence
} from "https://www.gstatic.com/firebasejs/12.3.0/firebase-firestore.js";
import { normalizeCard } from "./billing.js";
import { sanitizePrefs } from "./alerts.js";

/* ==================== Configuração ==================== */

const firebaseConfig = {
  apiKey: "AIzaSyB2gxg2c5SfPJTIfF-PsI1m1AUvGdtMUXQ",
  authDomain: "contaiapp-96e46.firebaseapp.com",
  projectId: "contaiapp-96e46",
  storageBucket: "contaiapp-96e46.firebasestorage.app",
  messagingSenderId: "664922407610",
  appId: "1:664922407610:web:ee3a302e889ff4b6093883",
  measurementId: "G-17NDEEW3C0"
};

/* ==================== Plano do usuário ==================== */

// Valores iniciais; ficam salvos em users/{uid}.settings e são editáveis no app.
// O "ciclo" é o mês do usuário: do dia do pagamento (ou do dia escolhido) até a véspera.
export const DEFAULT_SETTINGS = {
  incomeType: "fixo",  // "fixo" = salário; "variavel" = cada recebimento é lançado
  income: 1800,        // salário por mês, em R$ (só vale no modo fixo)
  limit: 1800,         // quanto se pode gastar por mês, em R$
  rateMode: "auto",    // "auto" = hora calculada pelo salário; "manual" = valor digitado
  weeklyHours: 44,     // jornada semanal, usada no modo "auto" (44h é a padrão da CLT)
  hourlyRate: 0,       // valor da hora digitado (modo "manual" ou renda variável); 0 = não sabe
  showHours: true,     // mostrar os valores também em horas de trabalho
  taxRate: 0,          // % de tudo o que entra reservado para impostos (PJ, autônomo); 0 = não reserva
  cycleStartDay: 15    // dia em que o mês do usuário começa
};

export const settings = { ...DEFAULT_SETTINGS };

export const budget = () => settings.limit;
export const isFixedIncome = () => settings.incomeType === "fixo";
export const cycleStartDay = () => settings.cycleStartDay;

/** Hora a partir do salário: semana × 5 dá as horas do mês (44h -> 220h, o divisor da CLT). */
export const rateFromSalary = (income, weeklyHours) => weeklyHours > 0 ? income / (weeklyHours * 5) : 0;

/** Quanto vale 1 hora de trabalho. Zero quando a pessoa não sabe ou desligou as horas. */
export function hourlyRate() {
  if (!settings.showHours) return 0;
  if (isFixedIncome() && settings.rateMode === "auto") return rateFromSalary(settings.income, settings.weeklyHours);
  return settings.hourlyRate;
}

/** Saneia o que veio do Firestore ou do formulário. Valor inválido volta ao padrão. */
export function sanitizeSettings(raw = {}) {
  const num = (v, fallback, min, max) => {
    const n = Number(v);
    return v != null && Number.isFinite(n) && n >= min && n <= max ? n : fallback;
  };
  const incomeType = raw.incomeType === "variavel" ? "variavel" : "fixo";
  const income = num(raw.income, DEFAULT_SETTINGS.income, 0, 10_000_000);
  // Planos antigos guardavam a meta de poupança; o limite era renda − meta.
  const legacyLimit = raw.savings != null ? income - Number(raw.savings) : null;
  return {
    incomeType,
    income,
    limit: num(raw.limit ?? legacyLimit, income || DEFAULT_SETTINGS.limit, 0.01, 10_000_000),
    // Quem já tinha digitado um valor por hora continua no modo manual.
    rateMode: ["auto", "manual"].includes(raw.rateMode) ? raw.rateMode
      : Number(raw.hourlyRate) > 0 ? "manual" : DEFAULT_SETTINGS.rateMode,
    weeklyHours: Math.round(num(raw.weeklyHours, DEFAULT_SETTINGS.weeklyHours, 1, 100)),
    hourlyRate: num(raw.hourlyRate, DEFAULT_SETTINGS.hourlyRate, 0, 100_000),
    showHours: raw.showHours !== false,
    taxRate: Math.round(num(raw.taxRate, DEFAULT_SETTINGS.taxRate, 0, 50) * 10) / 10,
    cycleStartDay: Math.round(num(raw.cycleStartDay, DEFAULT_SETTINGS.cycleStartDay, 1, 28))
  };
}

const settingsDoc = () => doc(db, "users", session.uid);

/**
 * Carrega o plano e as categorias. Primeiro a cópia do aparelho, que é instantânea;
 * o servidor é consultado em segundo plano (pode ter mudado em outro aparelho) e, se
 * trouxer algo, `onRefresh` é chamado para redesenhar. Sem cópia, espera o servidor.
 */
export async function loadSettings(onRefresh = null) {
  const apply = data => {
    Object.assign(settings, sanitizeSettings(data.settings));
    restoreCategories(data.categories);
  };

  try {
    const cached = await getDocFromCache(settingsDoc());
    if (cached.exists()) {
      apply(cached.data());
      if (navigator.onLine) {
        getDoc(settingsDoc())
          .then(fresh => { if (fresh.exists()) { apply(fresh.data()); onRefresh?.(); } })
          .catch(err => console.warn("ajustes (servidor):", err));
      }
      return settings;
    }
  } catch {
    // Nada no cache deste aparelho: segue para o servidor.
  }

  try {
    const snap = await readDoc(settingsDoc());
    apply(snap.exists() ? snap.data() : {});
  } catch (err) {
    console.warn("ajustes:", err);
    Object.assign(settings, DEFAULT_SETTINGS);
    categories.length = 0;
  }
  return settings;
}

/** Troca a lista de categorias pela recebida (do banco ou da cópia da última tela). */
export function restoreCategories(list) {
  categories.splice(0, categories.length, ...sanitizeCategories(list));
}

export async function saveSettings(patch) {
  const next = sanitizeSettings({ ...settings, ...patch });
  await settle(setDoc(settingsDoc(), { settings: next, updatedAt: serverTimestamp() }, { merge: true }));
  Object.assign(settings, next);
  return next;
}

/* ==================== Categorias ==================== */

// Não há categorias prontas: cada pessoa cria as suas ao lançar gastos. Ficam em
// users/{uid}.categories, e o id é o nome sem acento ("Farmácia" -> "farmacia").
export const categories = [];

const PALETTE = ["#fb923c", "#60a5fa", "#f472b6", "#a78bfa", "#34d399",
                 "#f87171", "#facc15", "#22d3ee", "#c084fc", "#94a3b8"];

// Ícone escolhido pelas palavras do nome; sem palavra conhecida, vale a inicial.
const ICON_WORDS = [
  ["🛒", "mercado supermercado feira hortifruti acougue padaria"],
  ["🍽️", "comida almoco janta jantar lanche restaurante ifood delivery refeicao"],
  ["☕", "cafe cafeteria"],
  ["🍫", "doce doces chocolate sorvete donuts donut bolo sobremesa"],
  ["🚌", "transporte onibus metro trem uber 99 taxi passagem"],
  ["⛽", "gasolina combustivel posto etanol"],
  ["🚗", "carro mecanico estacionamento ipva seguro pedagio"],
  ["💊", "farmacia remedio saude medico dentista exame consulta"],
  ["🏋️", "academia esporte"],
  ["🏠", "aluguel casa condominio moradia iptu"],
  ["🧾", "conta contas luz energia agua gas internet celular telefone boleto"],
  ["💳", "cartao fatura divida emprestimo parcela juros"],
  ["🎉", "lazer festa bar balada show cinema role"],
  ["🛍️", "roupa roupas compras shopping loja"],
  ["💈", "barbearia cabelo salao beleza"],
  ["🐾", "pet cachorro gato racao veterinario"],
  ["📚", "escola curso faculdade livro livros educacao"],
  ["📺", "assinatura assinaturas netflix spotify streaming"],
  ["🎁", "presente presentes"],
  ["✈️", "viagem hotel"],
  ["📦", "outros outro diversos"]
].map(([icon, words]) => [icon, words.split(" ")]);

// Categorias das primeiras versões do app: servem só para exibir gastos antigos.
const LEGACY = {
  comida: { label: "Comida", icon: "🍽️", color: "#fb923c" },
  transporte: { label: "Transporte", icon: "🚌", color: "#60a5fa" },
  gasolina: { label: "Gasolina", icon: "⛽", color: "#f472b6" },
  contas: { label: "Contas fixas", icon: "🧾", color: "#a78bfa" },
  lazer: { label: "Lazer/Compras", icon: "🛍️", color: "#34d399" },
  saude: { label: "Saúde", icon: "💊", color: "#f87171" },
  outros: { label: "Outros", icon: "📦", color: "#94a3b8" }
};

export const slugify = text => String(text || "")
  .normalize("NFD").replace(/[̀-ͯ]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);

function guessIcon(id, label) {
  const words = id.split("-");
  const hit = ICON_WORDS.find(([, keys]) => words.some(w => keys.includes(w)));
  return hit ? hit[0] : (label.trim().charAt(0).toUpperCase() || "•");
}

function sanitizeCategories(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(c => c && typeof c.id === "string" && c.id && typeof c.label === "string" && c.label)
    .slice(0, 60)
    .map(c => ({
      id: c.id.slice(0, 30),
      label: c.label.slice(0, 24),
      icon: String(c.icon || "").slice(0, 8) || guessIcon(c.id, c.label),
      color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : "#94a3b8",
      // Limite de gasto do mês só para esta categoria; 0 = sem limite.
      limit: Number(c.limit) > 0 ? Math.round(Number(c.limit) * 100) / 100 : 0
    }));
}

/** Grava a lista de categorias. O plano vai junto: as regras exigem settings válido. */
function persistCategories() {
  return settle(setDoc(settingsDoc(), { settings: { ...settings }, categories, updatedAt: serverTimestamp() }, { merge: true }));
}

/** Nome, ícone e cor de uma categoria: as da pessoa, depois as antigas, depois uma genérica. */
export function catOf(id) {
  const own = categories.find(c => c.id === id);
  if (own) return own;
  if (LEGACY[id]) return { id, ...LEGACY[id] };
  const label = id ? id.replace(/-/g, " ").replace(/^\w/, c => c.toUpperCase()) : "Sem categoria";
  return { id, label, icon: guessIcon(id || "", label), color: "#94a3b8" };
}

/** Devolve o id da categoria com esse nome, criando e salvando se ainda não existir. */
export async function ensureCategory(name) {
  const label = String(name || "").trim().replace(/\s+/g, " ").slice(0, 24);
  const id = slugify(label);
  if (!id) throw new Error("Escolha ou crie uma categoria.");
  // Uma categoria renomeada mantém o id antigo; o nome novo também a encontra.
  const existing = categories.find(c => c.id === id || slugify(c.label) === id);
  if (existing) return existing.id;

  const old = LEGACY[id];
  categories.push({
    id,
    label: label.charAt(0).toUpperCase() + label.slice(1),
    icon: old?.icon || guessIcon(id, label),
    color: old?.color || PALETTE[categories.length % PALETTE.length],
    limit: 0
  });
  try {
    await persistCategories();
  } catch (err) {
    categories.pop();
    throw err;
  }
  return id;
}

/** Muda nome, ícone ou limite de uma categoria. O id não muda, então os gastos continuam nela. */
export async function updateCategory(id, { label, icon, limit }) {
  const cat = categories.find(c => c.id === id);
  if (!cat) throw new Error("Categoria não encontrada.");
  const before = { ...cat };
  const name = String(label ?? cat.label).trim().replace(/\s+/g, " ").slice(0, 24);
  if (!slugify(name)) throw new Error("A categoria precisa de um nome.");
  const clash = categories.find(c => c.id !== id && (c.id === slugify(name) || slugify(c.label) === slugify(name)));
  if (clash) throw new Error(`Já existe a categoria "${clash.label}". Para unir as duas, use Juntar.`);
  Object.assign(cat, {
    label: name,
    icon: String(icon ?? cat.icon).trim().slice(0, 8) || guessIcon(id, name),
    limit: Number(limit) > 0 ? Math.round(Number(limit) * 100) / 100 : 0
  });
  try {
    await persistCategories();
  } catch (err) {
    Object.assign(cat, before);
    throw err;
  }
}

/**
 * Move todos os gastos (de todos os meses) e os gastos fixos da categoria `fromId` para
 * `toId`, e tira `fromId` da lista. Devolve quantos gastos mudaram.
 */
export async function mergeCategory(fromId, toId) {
  if (fromId === toId) return 0;
  const moved = [];
  for (const ref of [expensesRef(), recurringRef()]) {
    const snap = await readDocs(query(ref, where("category", "==", fromId)));
    if (ref.id === "expenses") moved.push(...snap.docs);
    // Lotes de até 400 gravações (o limite do Firestore é 500 por lote).
    for (let i = 0; i < snap.docs.length; i += 400) {
      const batch = writeBatch(db);
      for (const d of snap.docs.slice(i, i + 400)) batch.update(d.ref, { category: toId, updatedAt: serverTimestamp() });
      await settle(batch.commit());
    }
  }
  const index = categories.findIndex(c => c.id === fromId);
  if (index >= 0) {
    categories.splice(index, 1);
    await persistCategories();
  }
  return moved.length;
}

/** Apaga uma categoria; os gastos dela passam para "Outros". */
export async function deleteCategory(id) {
  const target = await ensureCategory("Outros");
  if (target === id) throw new Error('"Outros" recebe os gastos das categorias apagadas e não pode ser apagada.');
  return mergeCategory(id, target);
}

// Palavras que sugerem uma categoria quando o gasto não diz qual é (lista colada, gasto novo).
const CATEGORY_WORDS = [
  ["Transporte", "trem onibus metro uber 99 taxi passagem bilhete brt vlt"],
  ["Comida", "almoco janta jantar lanche lanches restaurante ifood refeicao marmita pizza hamburguer cafe salgado"],
  ["Doces", "chocolate sorvete doce doces donuts donut bolo sobremesa acai"],
  ["Mercado", "mercado supermercado feira padaria acougue hortifruti atacadao assai carrefour"],
  ["Gasolina", "gasolina combustivel posto etanol"],
  ["Farmácia", "farmacia remedio remedios drogaria drogasil raia pacheco panvel"],
  ["Saúde", "medico dentista exame consulta academia"],
  ["Contas", "luz energia agua internet celular telefone boleto conta"],
  ["Moradia", "aluguel condominio iptu"],
  ["Compras", "roupa roupas loja shopping fone tenis sapato"],
  ["Lazer", "cinema bar festa show balada jogo"],
  ["Viagem", "viagem hotel pousada"],
  ["Assinaturas", "assinatura netflix spotify streaming"],
  ["Pet", "pet racao veterinario"],
  ["Impostos", "das imposto impostos inss"]
].map(([label, words]) => [label, words.split(" ")]);

/**
 * Nome de categoria provável para um gasto: primeiro o que a pessoa já usou para a
 * mesma descrição (`history`: descrição sem acento -> id), depois uma categoria dela
 * com palavra em comum, depois as palavras conhecidas; senão "Outros".
 */
export function guessCategory(description, history = new Map()) {
  const key = slugify(description);
  if (history.has(key)) return catOf(history.get(key)).label;
  const words = key.split("-");
  const own = categories.find(c => slugify(c.label).split("-").some(w => w.length > 2 && words.includes(w)));
  if (own) return own.label;
  const known = CATEGORY_WORDS.find(([, keys]) => words.some(w => keys.includes(w)));
  return known ? known[0] : "Outros";
}

/**
 * Os gastos que mais se repetem (mesma categoria, descrição e valor, pelo menos 2
 * vezes), para o "repetir com um toque". Parcelas e gastos fixos ficam de fora.
 * `list` vem do mais recente para o mais antigo; empate fica com o mais recente.
 */
export function frequentExpenses(list, max = 6) {
  const counts = new Map();
  for (const e of list) {
    if (e.group || e.recurring) continue;
    const key = `${e.category}|${slugify(e.description)}|${e.amount}`;
    const c = counts.get(key) || { e, n: 0 };
    c.n++;
    counts.set(key, c);
  }
  return [...counts.values()]
    .filter(c => c.n >= 2)
    .sort((a, b) => b.n - a.n || b.e.date.localeCompare(a.e.date))
    .slice(0, max)
    .map(c => c.e);
}

/** Mapa descrição (sem acento) -> categoria mais usada, a partir de gastos já lançados. */
export function categoryHistory(expenses) {
  const counts = new Map();
  for (const e of expenses) {
    const key = slugify(e.description);
    if (!key) continue;
    const byCat = counts.get(key) || new Map();
    byCat.set(e.category, (byCat.get(e.category) || 0) + 1);
    counts.set(key, byCat);
  }
  const best = new Map();
  for (const [key, byCat] of counts) best.set(key, [...byCat].sort((a, b) => b[1] - a[1])[0][0]);
  return best;
}

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
auth.languageCode = "pt-BR";   // e-mails de confirmação e de nova senha em português

// Cache offline em IndexedDB: o app abre e soma mesmo sem rede.
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentSingleTabManager({}) })
});

/* ==================== Sem internet ==================== */

// O Firestore grava primeiro no aparelho (IndexedDB) e envia ao servidor quando dá; a
// promessa de uma gravação só termina quando o servidor confirma. Sem internet, esperar
// por ela trava a tela. settle() espera só quando faz sentido.
const ONLINE_WAIT_MS = 6000;

/**
 * Leituras: sem rede, direto da cópia do aparelho. Senão o Firestore tenta o servidor
 * por até ~10s antes de cair no cache, e o app abre travado. Um documento que nunca
 * foi lido neste aparelho não está no cache: aí a leitura sem rede falha.
 */
export const readDocs = q => (navigator.onLine ? getDocs(q) : getDocsFromCache(q));
export const readDoc = ref => (navigator.onLine ? getDoc(ref) : getDocFromCache(ref));

/** Termina quando tudo o que foi gravado no aparelho chegou ao servidor. */
export const allSynced = () => waitForPendingWrites(db);

/**
 * Há gravações no aparelho que ainda não chegaram ao servidor? Sem nada pendente,
 * waitForPendingWrites termina na hora; se não terminar em `ms`, há pendências.
 */
export async function hasUnsyncedWrites(ms = 800) {
  const timer = new Promise(resolve => setTimeout(resolve, ms, true));
  return Promise.race([allSynced().then(() => false), timer]);
}

/** Gravações que ficaram para depois e ainda não foram confirmadas pelo servidor. */
let queued = 0;
export const queuedWrites = () => queued;

/**
 * Com internet: espera a confirmação (até 6s), para erros como "sem permissão" aparecerem
 * na hora. Sem internet, ou se demorar: a gravação já está no aparelho, a tela segue, e o
 * Firestore envia sozinho quando a conexão voltar, mesmo com o app fechado e aberto de novo.
 */
export async function settle(write) {
  const later = () => {
    queued++;
    write
      .catch(err => {
        console.error("gravação pendente recusada:", err);
        toast("Um lançamento feito sem internet foi recusado pelo servidor. Confira a lista.");
      })
      .finally(() => { queued--; });
  };
  if (!navigator.onLine) return later();
  const timer = new Promise(resolve => setTimeout(resolve, ONLINE_WAIT_MS, "timeout"));
  if ((await Promise.race([write, timer])) === "timeout") later();
}

/**
 * Apaga a cópia offline dos dados deste navegador (usado ao sair da conta).
 * Depois disso o Firestore fica desligado: a página precisa ser recarregada.
 */
export async function wipeLocalData() {
  await terminate(db);
  await clearIndexedDbPersistence(db);
}

/* ==================== Formatação ==================== */

export const $ = id => document.getElementById(id);

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const money = v => brl.format(v || 0);

/** "2,5h de trabalho". Texto vazio quando não há valor da hora: quem chama só mostra se vier algo. */
export function hoursLabel(value) {
  const rate = hourlyRate();
  if (!rate) return "";
  const h = (value || 0) / rate;
  if (Math.abs(h) < 1) return `${Math.round(h * 60)}min de trabalho`;
  const rounded = Math.round(h * 10) / 10;
  return `${rounded.toLocaleString("pt-BR")}h de trabalho`;
}

export function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* ==================== Datas e ciclo ==================== */

// Datas são guardadas como "AAAA-MM-DD" (hora local, sem fuso).
export const pad = n => String(n).padStart(2, "0");
export const toKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromKey = k => {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d);
};
export const todayKey = () => toKey(new Date());
export const isDateKey = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Ciclo que contém a data informada, conforme o dia de virada configurado. */
export function cycleOf(date) {
  const day = cycleStartDay();
  const start = date.getDate() >= day
    ? new Date(date.getFullYear(), date.getMonth(), day)
    : new Date(date.getFullYear(), date.getMonth() - 1, day);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, day - 1);
  return { start, end, startKey: toKey(start), endKey: toKey(end) };
}
export const shiftCycle = (cycle, months) =>
  cycleOf(new Date(cycle.start.getFullYear(), cycle.start.getMonth() + months, cycleStartDay()));

export const shortDate = d => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;

export function cycleTitle(cycle) {
  // O ano só aparece quando não é o corrente — a barra de cima é apertada.
  const year = cycle.end.getFullYear();
  const suffix = year === new Date().getFullYear() ? "" : `/${String(year).slice(-2)}`;
  return `${shortDate(cycle.start)} – ${shortDate(cycle.end)}${suffix}`;
}

const dayFormatter = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "2-digit", month: "long" });
export function dayTitle(key) {
  if (key === todayKey()) return "Hoje";
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (key === toKey(yesterday)) return "Ontem";
  return dayFormatter.format(fromKey(key)).replace(/^\w/, c => c.toUpperCase());
}

/** Dias restantes do ciclo, contando hoje. Zero se o ciclo já terminou. */
export function daysLeftIn(cycle) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (today > cycle.end) return 0;
  const from = today < cycle.start ? cycle.start : today;
  return Math.round((cycle.end - from) / 86400000) + 1;
}

export const total = list => list.reduce((sum, e) => sum + (e.amount || 0), 0);

/**
 * Quanto o período deixa de sobra.
 * - received: salário (modo fixo) + recebimentos lançados no período.
 * - goal: o que sobra se o gasto ficar exatamente no limite.
 * - saved: salário fixo em andamento supõe que o limite ainda será usado inteiro,
 *   então só o excesso reduz a sobra; nos outros casos conta o real (pode ser negativo).
 */
export function planFor(cycle, spent, extras) {
  const fixed = isFixedIncome();
  const ended = daysLeftIn(cycle) === 0;
  const received = (fixed ? settings.income : 0) + extras;
  // Reserva para impostos: sai de tudo o que entra antes de qualquer sobra.
  const tax = Math.round(received * settings.taxRate) / 100;
  const used = fixed && !ended ? Math.max(spent, settings.limit) : spent;
  return {
    fixed, ended, received, tax,
    goal: Math.max(0, received - tax - settings.limit),
    saved: received - tax - used
  };
}

/* ==================== Sessão ==================== */

export const session = { uid: null };

/* ==================== CRUD de gastos ==================== */

export const expensesRef = () => collection(db, "users", session.uid, "expenses");
export const incomesRef = () => collection(db, "users", session.uid, "incomes");

/** Lançamentos (gastos por padrão, ou recebimentos) cuja data cai no ciclo. */
export function cycleQuery(cycle, ref = expensesRef()) {
  return query(
    ref,
    where("date", ">=", cycle.startKey),
    where("date", "<=", cycle.endKey),
    orderBy("date", "desc")
  );
}

export async function fetchCycle(cycle, ref = expensesRef()) {
  const snap = await readDocs(cycleQuery(cycle, ref));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

/** Valida valor, data e descrição, comuns a gastos e recebimentos. Lança Error legível. */
function normalizeEntry({ amount, date, description }) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) throw new Error("Valor precisa ser maior que zero.");
  if (value >= 1_000_000) throw new Error("Valor precisa ser menor que R$ 1.000.000.");
  if (!isDateKey(date)) throw new Error("Data precisa estar no formato AAAA-MM-DD.");
  return {
    amount: Math.round(value * 100) / 100,
    date,
    description: String(description || "").trim().slice(0, 60)
  };
}

/** Normaliza e valida os campos de um gasto. A categoria chega como id (ver ensureCategory). */
export function normalizeExpense(data) {
  const category = String(data.category || "");
  if (!/^[a-z0-9-]{1,30}$/.test(category)) throw new Error("Escolha ou crie uma categoria.");
  // card: id do cartão de crédito em que a compra foi feita; sem ele, foi à vista.
  const card = typeof data.card === "string" ? data.card.slice(0, 40) : "";
  return { ...normalizeEntry(data), category, split: normalizeSplit(data.split, data.amount), ...(card ? { card } : {}) };
}

/* ==================== Gastos divididos ==================== */

// Um gasto dividido guarda em `amount` só a parte da pessoa (é o que conta no limite) e
// em `split` o resto: com quem, o total, a parte da outra pessoa, quem pagou e se a
// conta ainda está em aberto. Quem pagou tudo tem a receber a parte do outro.
//   split: { with: "Ana", total: 100, other: 50, paidBy: "me" | "other", open: true }
// Com o e-mail da pessoa (`email`), o gasto vira um convite em shares/{uid}_{id}, que
// aparece na conta dela. Quem aceita ganha uma cópia própria, ligada pelo `share`.

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const myEmail = () => (auth.currentUser?.email || "").toLowerCase();

function normalizeSplit(split, mine) {
  if (!split) return null;
  const name = String(split.with || "").trim().replace(/\s+/g, " ").slice(0, 30);
  if (!name) throw new Error("Com quem você dividiu?");
  const other = Math.round(Number(split.other) * 100) / 100;
  if (!(other > 0)) throw new Error("A parte da outra pessoa precisa ser maior que zero.");
  const email = String(split.email || "").trim().toLowerCase();
  if (email && (email.length > 100 || !EMAIL_RE.test(email))) throw new Error("E-mail da outra pessoa inválido.");
  if (email && email === myEmail()) throw new Error("Esse é o seu e-mail. Use o da outra pessoa.");
  const share = typeof split.share === "string" ? split.share.slice(0, 200) : "";
  return {
    with: name,
    total: Math.round((Number(mine) + other) * 100) / 100,
    other,
    paidBy: split.paidBy === "other" ? "other" : "me",
    open: split.open !== false,
    ...(email && !share ? { email } : {}),
    ...(share ? { share } : {})
  };
}

const sharesRef = () => collection(db, "shares");
/** Convite ligado a um gasto: o que eu mandei (`email`) ou o que eu aceitei (`share`). */
const shareIdOf = e => e.split?.share || (e.split?.email ? `${session.uid}_${e.id}` : null);

/** O convite com o que a outra pessoa precisa ver. Editar volta o convite para "pendente". */
function sharePayload(expense) {
  const s = expense.split;
  return {
    fromUid: session.uid,
    fromEmail: myEmail(),
    toEmail: s.email,
    description: expense.description,
    date: expense.date,
    total: s.total,
    toPart: s.other,
    paidBy: s.paidBy,
    status: "pending",
    open: s.open,
    updatedAt: serverTimestamp()
  };
}

/** Grava, atualiza ou apaga o convite do gasto conforme o e-mail que ele tem agora. */
function syncShare(batch, id, payload, before) {
  const ref = doc(sharesRef(), `${session.uid}_${id}`);
  if (payload.split?.email) {
    // Mudar só a categoria (que é só minha) não manda o convite de novo.
    const seen = e => e?.split && [e.description, e.date, e.split.total, e.split.other, e.split.paidBy, e.split.email].join("|");
    if (seen(payload) !== seen(before)) batch.set(ref, sharePayload({ id, ...payload }), { merge: true });
  } else if (before?.split?.email) batch.delete(ref);
}

/** Gasto como está no banco, para saber se ele tinha convite (quando quem chama não sabe). */
async function currentExpense(id) {
  try {
    const snap = await readDoc(doc(expensesRef(), id));
    return snap.exists() ? snap.data() : null;
  } catch {
    return null;
  }
}

/**
 * Gastos divididos com conta em aberto, de todos os meses. Os que têm convite trazem o
 * estado dele (`share`); se a outra pessoa já acertou do lado dela, acerta aqui também.
 */
export async function fetchOpenSplits() {
  const snap = await readDocs(query(expensesRef(), where("split.open", "==", true)));
  const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  const closed = [];
  await Promise.all(list.map(async e => {
    const id = shareIdOf(e);
    if (!id || !navigator.onLine) return;
    try {
      const s = await getDoc(doc(sharesRef(), id));
      e.share = s.exists() ? s.data() : null;
      if (e.share?.open === false) closed.push(e);
    } catch (err) {
      console.warn("convite:", err);
    }
  }));
  if (closed.length) await settleSplits(closed, { remote: false });
  return list.filter(e => !closed.includes(e));
}

/**
 * Saldo por pessoa. `balance` > 0: a pessoa te deve; < 0: você deve a ela.
 * Quem pagou tudo tem a receber a parte do outro: se fui eu, a parte dela; se foi
 * ela, eu devo a minha parte (o `amount` do gasto).
 */
export function splitBalances(expenses) {
  const people = new Map();
  for (const e of expenses) {
    if (!e.split?.open) continue;
    const key = slugify(e.split.with);
    const p = people.get(key) || { name: e.split.with, balance: 0, items: [] };
    p.balance += e.split.paidBy === "me" ? e.split.other : -e.amount;
    p.items.push(e);
    people.set(key, p);
  }
  return [...people.values()]
    .map(p => ({ ...p, balance: Math.round(p.balance * 100) / 100 }))
    .sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));
}

/**
 * Marca os gastos como acertados: a conta com a pessoa volta a zero. Os que têm convite
 * avisam a outra pessoa (`remote`), que vê a conta acertada quando abrir a dela.
 */
export async function settleSplits(expenses, { remote = true } = {}) {
  for (let i = 0; i < expenses.length; i += 200) {
    const batch = writeBatch(db);
    for (const e of expenses.slice(i, i + 200)) {
      batch.update(doc(expensesRef(), e.id), { "split.open": false, updatedAt: serverTimestamp() });
    }
    await settle(batch.commit());
  }
  if (!remote) return;
  // Separado: um convite apagado por quem mandou não pode impedir o acerto daqui.
  for (const e of expenses) {
    const id = shareIdOf(e);
    if (!id) continue;
    settle(updateDoc(doc(sharesRef(), id), { open: false, updatedAt: serverTimestamp() })).catch(err => console.warn("convite:", err));
  }
}

/** Convites para o meu e-mail que ainda esperam resposta. */
export const incomingSharesQuery = () => query(sharesRef(), where("toEmail", "==", myEmail()), where("status", "==", "pending"));

/**
 * Aceita um convite: o gasto entra na minha conta com a minha parte (ou atualiza a cópia
 * que já entrou, se quem mandou mudou o gasto depois). `name`: como a pessoa aparece aqui.
 */
export async function acceptShare(share, { name, category }) {
  const mine = Math.round((share.total - share.toPart) * 100) / 100;
  const data = {
    amount: share.toPart,
    date: share.date,
    description: share.description,
    category,
    split: { with: name, other: mine, paidBy: share.paidBy === "me" ? "other" : "me", open: share.open !== false, share: share.id }
  };
  const payload = normalizeExpense(data);
  const existing = share.toExpense && share.toUid === session.uid ? await currentExpense(share.toExpense) : null;
  const ref = existing ? doc(expensesRef(), share.toExpense) : doc(expensesRef());
  const batch = writeBatch(db);
  if (existing) batch.update(ref, { ...payload, updatedAt: serverTimestamp() });
  else batch.set(ref, { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  batch.update(doc(sharesRef(), share.id), { status: "accepted", toUid: session.uid, toExpense: ref.id, updatedAt: serverTimestamp() });
  await settle(batch.commit());
  return { id: ref.id, ...payload };
}

export async function declineShare(share) {
  await settle(updateDoc(doc(sharesRef(), share.id), { status: "declined", updatedAt: serverTimestamp() }));
}

/** `id`: id fixo (a importação do extrato usa um por linha, para não duplicar). */
export async function createExpense(data, id = null) {
  const payload = normalizeExpense(data);
  const ref = id ? doc(expensesRef(), id) : doc(expensesRef());
  const batch = writeBatch(db);
  batch.set(ref, { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  syncShare(batch, ref.id, payload, null);
  await settle(batch.commit());
  return { id: ref.id, ...payload };
}

/** `before`: o gasto antes da edição, se quem chama já tem (evita uma leitura). */
export async function saveExpense(id, data, before) {
  const payload = normalizeExpense(data);
  before ??= await currentExpense(id);
  const batch = writeBatch(db);
  // Quem manda `card` vazio tirou o gasto do cartão; quem não manda (o chat) não mexe nele.
  const cardOff = "card" in data && !payload.card ? { card: deleteField() } : {};
  batch.update(doc(expensesRef(), id), { ...payload, ...cardOff, updatedAt: serverTimestamp() });
  syncShare(batch, id, payload, before);
  await settle(batch.commit());
  return { id, ...payload };
}

/** Apagar um gasto com convite apaga o convite; a cópia de quem aceitou continua dela. */
export async function removeExpense(id, before) {
  before ??= await currentExpense(id);
  const batch = writeBatch(db);
  batch.delete(doc(expensesRef(), id));
  syncShare(batch, id, {}, before);
  await settle(batch.commit());
}

/* ==================== CRUD de recebimentos ==================== */

export async function createIncome(data, id = null) {
  const payload = normalizeEntry(data);
  const ref = id ? doc(incomesRef(), id) : doc(incomesRef());
  await settle(setDoc(ref, {
    ...payload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  }));
  return { id: ref.id, ...payload };
}

export async function saveIncome(id, data) {
  const payload = normalizeEntry(data);
  await settle(updateDoc(doc(incomesRef(), id), { ...payload, updatedAt: serverTimestamp() }));
  return { id, ...payload };
}

export async function removeIncome(id) {
  await settle(deleteDoc(doc(incomesRef(), id)));
}

/* ==================== Guardado (poupança) ==================== */

// Cada movimentação é "guardei" (entrou na poupança) ou "tirei" (saiu dela).
// Não é gasto nem recebimento: o dinheiro continua sendo da pessoa.
export const SAVING_KINDS = ["guardei", "tirei"];
export const savingsRef = () => collection(db, "users", session.uid, "savings");
export const savingsQuery = () => query(savingsRef(), orderBy("date", "desc"));

/** Valor com sinal: guardar soma, tirar subtrai. */
export const signedSaving = s => (s.kind === "tirei" ? -1 : 1) * (s.amount || 0);

function normalizeSaving(data) {
  if (!SAVING_KINDS.includes(data.kind)) throw new Error("Tipo de movimentação inválido.");
  // goal: id da meta para a qual o dinheiro foi (ou de onde saiu); vazio = sem meta.
  return { ...normalizeEntry(data), kind: data.kind, goal: String(data.goal || "").slice(0, 40) };
}

export async function createSaving(data) {
  const payload = normalizeSaving(data);
  const ref = doc(savingsRef());
  await settle(setDoc(ref, {
    ...payload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  }));
  return { id: ref.id, ...payload };
}

export async function saveSaving(id, data) {
  const payload = normalizeSaving(data);
  await settle(updateDoc(doc(savingsRef(), id), { ...payload, updatedAt: serverTimestamp() }));
  return { id, ...payload };
}

export async function removeSaving(id) {
  await settle(deleteDoc(doc(savingsRef(), id)));
}

/* ==================== Metas do guardado ==================== */

// Cada meta: nome, valor alvo e mês limite ("AAAA-MM", opcional). O progresso é a soma
// das movimentações do guardado marcadas com o id dela.
export const goalsRef = () => collection(db, "users", session.uid, "goals");
export const goalsQuery = () => query(goalsRef(), orderBy("createdAt", "asc"));

function normalizeGoal({ name, target, deadline }) {
  const label = String(name || "").trim().slice(0, 40);
  if (!label) throw new Error("Dê um nome para a meta.");
  const value = Number(target);
  if (!Number.isFinite(value) || value <= 0) throw new Error("O valor da meta precisa ser maior que zero.");
  if (value >= 100_000_000) throw new Error("Valor da meta alto demais.");
  if (deadline && !/^\d{4}-\d{2}$/.test(deadline)) throw new Error("Mês limite inválido.");
  return { name: label, target: Math.round(value * 100) / 100, deadline: deadline || "" };
}

export async function createGoal(data) {
  const ref = doc(goalsRef());
  await settle(setDoc(ref, { ...normalizeGoal(data), createdAt: serverTimestamp() }));
  return ref.id;
}

export async function saveGoal(id, data) {
  await settle(updateDoc(doc(goalsRef(), id), normalizeGoal(data)));
}

export async function removeGoal(id) {
  await settle(deleteDoc(doc(goalsRef(), id)));
}

/** Meses inteiros até o fim do mês limite, contando o atual (mínimo 1). */
export function monthsUntil(deadline, from = new Date()) {
  if (!deadline) return 0;
  const [y, m] = deadline.split("-").map(Number);
  return Math.max(1, (y - from.getFullYear()) * 12 + (m - 1 - from.getMonth()) + 1);
}

/* ==================== Compras parceladas ==================== */

/** Mesma data n meses depois; dia 31 num mês de 30 dias vira dia 30. */
export function addMonthsKey(key, n) {
  const [y, m, d] = key.split("-").map(Number);
  const last = new Date(y, m - 1 + n + 1, 0).getDate();
  return toKey(new Date(y, m - 1 + n, Math.min(d, last)));
}

/**
 * Lança uma compra de `amount` (valor total) em `count` parcelas mensais, a partir de
 * `date`. Os centavos que sobram da divisão vão na primeira parcela. Todas levam o
 * mesmo `group`, para dar para apagar a compra inteira depois.
 */
export async function createInstallments(data, count) {
  const base = normalizeExpense(data);
  const n = Math.round(count);
  if (n < 2 || n > 48) throw new Error("Escolha de 2 a 48 parcelas.");
  const cents = Math.round(base.amount * 100);
  const part = Math.floor(cents / n);
  const group = doc(expensesRef()).id;
  const name = base.description || catOf(base.category).label;

  const batch = writeBatch(db);
  for (let i = 0; i < n; i++) {
    const suffix = ` (${i + 1}/${n})`;
    batch.set(doc(expensesRef()), {
      amount: (part + (i === 0 ? cents - part * n : 0)) / 100,
      date: addMonthsKey(base.date, i),
      category: base.category,
      description: name.slice(0, 60 - suffix.length) + suffix,
      group, installment: i + 1, installments: n,
      ...(base.card ? { card: base.card } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  }
  await settle(batch.commit());
  return { group, part: part / 100 };
}

/** Apaga todas as parcelas de uma compra parcelada. */
export async function removeInstallments(group) {
  const snap = await readDocs(query(expensesRef(), where("group", "==", group)));
  const batch = writeBatch(db);
  snap.docs.forEach(d => batch.delete(d.ref));
  await settle(batch.commit());
  return snap.size;
}

/* ==================== Gastos fixos (recorrentes) ==================== */

// Cada gasto fixo: descrição, valor, categoria e dia do mês. Ao abrir o app, os que já
// venceram no mês são lançados. `lastMonth` ("AAAA-MM") é o último mês lançado.
export const recurringRef = () => collection(db, "users", session.uid, "recurring");

const monthKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

function normalizeRecurring({ description, amount, category, day, active = true, card = "" }) {
  const text = String(description || "").trim().slice(0, 60);
  if (!text) throw new Error("Dê um nome para o gasto fixo.");
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0 || value >= 1_000_000) throw new Error("Valor inválido.");
  const d = Math.round(Number(day));
  if (!(d >= 1 && d <= 28)) throw new Error("O dia precisa estar entre 1 e 28.");
  if (!/^[a-z0-9-]{1,30}$/.test(category)) throw new Error("Escolha ou crie uma categoria.");
  return { description: text, amount: Math.round(value * 100) / 100, category, day: d, active: Boolean(active),
    card: String(card || "").slice(0, 40) };
}

export async function fetchRecurring() {
  const snap = await readDocs(query(recurringRef(), orderBy("day", "asc")));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

/**
 * Cadastra um gasto fixo. Se o dia dele já passou neste mês, o primeiro lançamento é
 * no mês que vem (a conta deste mês provavelmente já foi paga e lançada).
 */
export async function createRecurring(data) {
  const payload = normalizeRecurring(data);
  const today = new Date();
  const lastMonth = today.getDate() >= payload.day ? monthKey(today) : "";
  const ref = doc(recurringRef());
  await settle(setDoc(ref, { ...payload, lastMonth, createdAt: serverTimestamp() }));
  return ref.id;
}

/**
 * Salva o gasto fixo. Se o cartão mudou, os lançamentos que ele já fez desde o mês
 * passado passam para o cartão novo (ou saem do cartão), para a fatura bater.
 */
export async function saveRecurring(id, data) {
  const payload = normalizeRecurring(data);
  await settle(updateDoc(doc(recurringRef(), id), payload));
  const now = new Date();
  const since = toKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  const snap = await readDocs(query(expensesRef(), where("recurring", "==", id)));
  const stale = snap.docs.filter(d => d.data().date >= since && (d.data().card || "") !== payload.card);
  if (!stale.length) return;
  const batch = writeBatch(db);
  for (const d of stale) {
    batch.update(d.ref, { card: payload.card || deleteField(), updatedAt: serverTimestamp() });
  }
  await settle(batch.commit());
}

export async function removeRecurring(id) {
  await settle(deleteDoc(doc(recurringRef(), id)));
}

/**
 * Lança os gastos fixos vencidos: de cada um, os meses depois de `lastMonth` até o
 * atual (no atual, só se o dia já chegou), no máximo 3 meses para trás. O id do gasto
 * lançado é fixo (fixo-{id}-{mês}), então abrir o app em dois aparelhos não duplica.
 */
export async function runRecurring() {
  const today = new Date();
  const current = monthKey(today);
  let launched = 0;
  for (const r of await fetchRecurring()) {
    if (!r.active) continue;
    const months = [];
    for (let back = 2; back >= 0; back--) {
      const d = new Date(today.getFullYear(), today.getMonth() - back, 1);
      const ym = monthKey(d);
      if (r.lastMonth && ym <= r.lastMonth) continue;
      if (ym === current && today.getDate() < r.day) continue;
      months.push(ym);
    }
    if (!months.length) continue;
    const batch = writeBatch(db);
    for (const ym of months) {
      batch.set(doc(expensesRef(), `fixo-${r.id}-${ym}`), {
        amount: r.amount, date: `${ym}-${pad(r.day)}`, category: r.category,
        description: r.description, recurring: r.id, ...(r.card ? { card: r.card } : {}),
        createdAt: serverTimestamp(), updatedAt: serverTimestamp()
      });
    }
    batch.update(doc(recurringRef(), r.id), { lastMonth: months[months.length - 1] });
    await settle(batch.commit());
    launched += months.length;
  }
  return launched;
}

/* ==================== Cartões de crédito ==================== */

// Cada cartão: nome, dia de fechamento, dia de vencimento e limite (opcional). O gasto
// feito nele guarda o id em `card`; as contas da fatura ficam em billing.js.
export const cardsRef = () => collection(db, "users", session.uid, "cards");
export const cardsQuery = () => query(cardsRef(), orderBy("createdAt", "asc"));

export async function createCard(data) {
  const ref = doc(cardsRef());
  await settle(setDoc(ref, { ...normalizeCard(data), createdAt: serverTimestamp() }));
  return ref.id;
}

export async function saveCard(id, data) {
  await settle(updateDoc(doc(cardsRef(), id), normalizeCard(data)));
}

/**
 * Apaga o cartão. Os gastos feitos nele continuam, como à vista; os gastos fixos
 * que caíam nele também. Devolve quantos gastos saíram do cartão.
 */
export async function removeCard(id) {
  const changed = [];
  for (const ref of [expensesRef(), recurringRef()]) {
    const snap = await readDocs(query(ref, where("card", "==", id)));
    changed.push(...snap.docs.map(d => ({ d, expense: ref.id === "expenses" })));
  }
  for (let i = 0; i < changed.length; i += 400) {
    const batch = writeBatch(db);
    for (const { d, expense } of changed.slice(i, i + 400)) {
      batch.update(d.ref, expense ? { card: deleteField(), updatedAt: serverTimestamp() } : { card: "" });
    }
    await settle(batch.commit());
  }
  await settle(deleteDoc(doc(cardsRef(), id)));
  return changed.filter(c => c.expense).length;
}

/* ==================== Lembretes ==================== */

// Preferências (users/{uid}/reminders/prefs: o que avisar e com quantos dias de
// antecedência) e os aparelhos inscritos nas notificações (users/{uid}/devices/{id}).
// Quem manda as notificações é a função agendada netlify/functions/reminders.mjs.
const prefsDoc = () => doc(db, "users", session.uid, "reminders", "prefs");
const devicesRef = () => collection(db, "users", session.uid, "devices");

export async function loadReminderPrefs() {
  try {
    const snap = await readDoc(prefsDoc());
    return sanitizePrefs(snap.exists() ? snap.data() : {});
  } catch {
    return sanitizePrefs({});
  }
}

export async function saveReminderPrefs(prefs) {
  const clean = sanitizePrefs(prefs);
  await settle(setDoc(prefsDoc(), clean, { merge: true }));
  return clean;
}

/** Id do aparelho: o endereço de push, resumido (o mesmo aparelho não entra duas vezes). */
async function deviceId(endpoint) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return [...new Uint8Array(hash)].slice(0, 16).map(b => b.toString(16).padStart(2, "0")).join("");
}

/** Guarda a inscrição de push deste aparelho (o JSON de PushSubscription). */
export async function saveDevice(subscription) {
  const { endpoint, keys } = subscription.toJSON();
  await settle(setDoc(doc(devicesRef(), await deviceId(endpoint)), {
    endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth },
    createdAt: serverTimestamp()
  }));
}

export async function removeDevice(endpoint) {
  await settle(deleteDoc(doc(devicesRef(), await deviceId(endpoint))));
}

/* ==================== Apagar tudo ==================== */

// Coleções da conta (users/{uid}/...). O documento users/{uid} (plano e categorias) sai por último.
const USER_COLLECTIONS = ["expenses", "incomes", "savings", "goals", "recurring", "cards", "reminders", "devices", "chat"];

/**
 * Apaga todos os dados desta conta: lançamentos de todos os meses, guardado, metas,
 * cartões, gastos fixos, lembretes, conversa, plano e categorias, e os convites de gasto
 * dividido que eu mandei. O login continua. A cópia que a outra pessoa aceitou é dela e
 * fica. Precisa de internet: espera o servidor confirmar cada lote. Devolve quantos
 * documentos saíram.
 */
export async function resetAllData() {
  if (!navigator.onLine) throw new Error("Conecte-se à internet para apagar os dados.");
  const refs = [];
  for (const name of USER_COLLECTIONS) {
    const snap = await getDocs(collection(db, "users", session.uid, name));
    refs.push(...snap.docs.map(d => d.ref));
  }
  const sent = await getDocs(query(sharesRef(), where("fromUid", "==", session.uid)));
  refs.push(...sent.docs.map(d => d.ref));
  for (let i = 0; i < refs.length; i += 400) {
    const batch = writeBatch(db);
    for (const ref of refs.slice(i, i + 400)) batch.delete(ref);
    await batch.commit();
  }
  await deleteDoc(settingsDoc());
  return refs.length;
}

/* ==================== Leituras em lote ==================== */

/** Os últimos gastos lançados, de qualquer mês (para atalhos e sugestões de categoria). */
export async function fetchRecentExpenses(count = 300) {
  const snap = await readDocs(query(expensesRef(), orderBy("date", "desc"), queryLimit(count)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

/** Todos os documentos de uma coleção, do mais recente para o mais antigo. */
export async function fetchAll(ref) {
  const snap = await readDocs(query(ref, orderBy("date", "desc")));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

/** Busca um gasto pelo id (para o chat conferir antes de editar ou excluir). */
export async function findExpense(id) {
  const snap = await readDoc(doc(expensesRef(), id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

/* ==================== Toast ==================== */

let toastTimer;
/** Aviso rápido no pé da tela. `action` ({ label, run }) vira um botão, como "Desfazer". */
export function toast(msg, action = null) {
  const el = $("toast");
  el.textContent = msg;
  if (action) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "toast-action";
    btn.textContent = action.label;
    btn.addEventListener("click", () => {
      el.classList.add("hidden");
      action.run();
    });
    el.append(btn);
  }
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), action ? 5000 : 2600);
}
