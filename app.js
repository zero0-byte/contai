// Tela de gastos: autenticação, ciclo, resumo e lançamentos.
// As regras e o acesso ao Firebase ficam em core.js; o chat, em chat.js.

import {
  onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, sendPasswordResetEmail, sendEmailVerification, browserLocalPersistence, setPersistence,
  applyActionCode, verifyPasswordResetCode, confirmPasswordReset
} from "https://www.gstatic.com/firebasejs/12.3.0/firebase-auth.js";
import { onSnapshot } from "https://www.gstatic.com/firebasejs/12.3.0/firebase-firestore.js";

import {
  auth, session, $, money, hoursLabel, escapeHtml, toast, wipeLocalData,
  settings, budget, loadSettings, saveSettings, DEFAULT_SETTINGS, sanitizeSettings, restoreCategories,
  categories, catOf, ensureCategory, slugify,
  cycleOf, shiftCycle, cycleTitle, dayTitle, daysLeftIn, todayKey, fromKey, toKey, shortDate, total, planFor, rateFromSalary,
  cycleQuery, incomesRef, createExpense, saveExpense, removeExpense,
  createIncome, saveIncome, removeIncome,
  savingsQuery, signedSaving, createSaving, saveSaving, removeSaving,
  goalsQuery, createInstallments, removeInstallments, runRecurring,
  fetchRecentExpenses, categoryHistory, frequentExpenses, hasUnsyncedWrites, allSynced,
  incomingSharesQuery, EMAIL_RE, cardsQuery
} from "./core.js";
import { invoiceFor } from "./billing.js";
import { compareCutoff, totalsByCategory, categoryDiff } from "./compare.js";

import { initChat, resetChat, setExpenseChangeHandler, setPlanChangeHandler } from "./chat.js";
import { initInstall, maybeShowInstallTip, openInstall, isInstallOpen, closeInstall } from "./install.js";
import { initSheetDrag } from "./sheets.js";
import { el, openPanel, closePanel, isPanelOpen } from "./panel.js";
import { savingsInCycle } from "./savings.js";
import { openPasteList } from "./bulk.js";
import { openRecurring } from "./recurring.js";
import { openCategories } from "./catmanager.js";
import { openGoals, goalRow } from "./goals.js";
import { openHistory } from "./history.js";
import { exportSpreadsheet } from "./export.js";
import { openSearch } from "./search.js";
import { openSplits, openInvites } from "./splits.js";
import { openCards } from "./cards.js";
import { openImport } from "./import.js";
import { openReminders, remindOnOpen } from "./reminders.js";
import { initTheme, cycleTheme, currentTheme, THEME_LABELS } from "./theme.js";
import { initLock, lockEnabled, enableLock, disableLock } from "./lock.js";
import { startTour, maybeStartTour, cancelTour } from "./tour.js";
import { openReset } from "./reset.js";

/* ==================== Estado ==================== */

const state = {
  cycle: cycleOf(new Date()),
  expenses: [],
  prevExpenses: [],       // gastos do período anterior (comparação no card "Por categoria")
  incomes: [],
  savings: [],            // todas as movimentações do guardado, de qualquer período
  goals: [],              // metas do guardado
  cards: [],              // cartões de crédito
  stopCards: null,
  week: [],               // gastos desta semana e da anterior (card "Esta semana")
  stopWeek: null,
  recent: [],             // últimos gastos de qualquer período: atalhos e sugestões de categoria
  filterCat: null,        // categoria tocada no card "Por categoria": a lista mostra só ela
  unsubscribers: [],
  stopSavings: null,
  stopGoals: null,
  invites: [],            // convites de gasto dividido para o meu e-mail, esperando resposta
  stopInvites: null,
  sheetKind: "gasto",   // o que a sheet de lançamento registra: "gasto", "recebi", "guardei" ou "tirei"
  planType: "fixo",       // opção marcada no formulário do plano, antes de salvar
  rateMode: "auto"        // idem: valor da hora calculado pelo salário ou digitado
};

/** Erro de validação nosso (mensagem legível) ou falha do Firebase (tem .code). */
function saveErrorMessage(err) {
  if (err?.code === "permission-denied") {
    // Chegou aqui depois de withAuthRetry: e-mail confirmado e token novo, e mesmo assim recusou.
    return "O Firebase recusou a gravação. As regras do Firestore publicadas estão desatualizadas.";
  }
  return err?.code ? "Não foi possível salvar. Verifique a conexão." : err?.message;
}

/**
 * Faz uma gravação e, se o Firebase recusar, descobre por quê antes de desistir:
 * - e-mail não confirmado (as regras exigem): leva à tela "Confirme seu e-mail";
 * - token velho, sem a confirmação que já aconteceu: renova e tenta de novo, uma vez.
 * A gravação recusada não aconteceu, então repetir não duplica nada.
 */
async function withAuthRetry(write) {
  // A tela pode ter aberto pela cópia guardada antes de o login ser conferido.
  await auth.authStateReady();
  if (!auth.currentUser) throw new Error("Sua sessão expirou. Entre de novo na sua conta.");
  try {
    return await write();
  } catch (err) {
    const user = auth.currentUser;
    if (err?.code !== "permission-denied" || !user) throw err;
    await user.reload();
    if (!user.emailVerified) {
      closeSheet();
      closePlan();
      await enter(user);
      throw new Error("Confirme seu e-mail para poder salvar.");
    }
    await user.getIdToken(true);
    return await write();
  }
}

/* ==================== Autenticação ==================== */

let authMode = "login";

const AUTH_ERRORS = {
  "auth/invalid-email": "E-mail inválido.",
  "auth/missing-password": "Informe a senha.",
  "auth/weak-password": "A senha precisa ter pelo menos 8 caracteres.",
  "auth/email-already-in-use": "Este e-mail já tem conta. Tente entrar.",
  "auth/invalid-credential": "E-mail ou senha incorretos.",
  "auth/wrong-password": "E-mail ou senha incorretos.",
  "auth/user-not-found": "Não encontramos uma conta com esse e-mail.",
  "auth/too-many-requests": "Muitas tentativas. Aguarde um pouco.",
  "auth/network-request-failed": "Sem conexão com a internet.",

  // Erros de configuração do projeto, não do que foi digitado.
  "auth/operation-not-allowed":
    "Login por e-mail/senha está desligado no Firebase. Ative em Authentication → Sign-in method.",
  "auth/configuration-not-found":
    "O Authentication ainda não foi iniciado neste projeto do Firebase. Abra Authentication no console e clique em Começar.",
  "auth/admin-restricted-operation":
    "O Firebase está bloqueando novos cadastros. Verifique Authentication → Settings → User actions.",
  "auth/unauthorized-domain":
    "Este domínio não está autorizado. Adicione-o em Authentication → Settings → Domínios autorizados.",
  "auth/invalid-api-key": "A apiKey do firebaseConfig em core.js está errada.",
  "auth/api-key-not-valid": "A apiKey do firebaseConfig em core.js está errada.",
  "auth/project-not-found": "O projectId do firebaseConfig em core.js não existe."
};

/**
 * Mensagem para o usuário. Um código desconhecido aparece junto: esconder o
 * código transforma qualquer erro de configuração em "tente de novo" sem saída.
 */
function authMessage(err) {
  const code = err?.code || "sem código";
  console.error("[auth]", code, err);
  return AUTH_ERRORS[code] || `Falha no login (${code}). Veja o console para o detalhe.`;
}

function showAuthError(msg) {
  const el = $("auth-error");
  if (!msg) return el.classList.add("hidden");
  el.textContent = msg;
  el.classList.remove("hidden");
}

function setAuthMode(mode) {
  authMode = mode;
  const isLogin = mode === "login";
  $("auth-submit").textContent = isLogin ? "Entrar" : "Criar conta";
  $("auth-toggle").textContent = isLogin ? "Não tem conta? Criar agora" : "Já tenho conta. Entrar";
  $("auth-password").autocomplete = isLogin ? "current-password" : "new-password";
  // Contas novas pedem 8 caracteres; quem já tem senha de 6 continua entrando.
  $("auth-password").minLength = isLogin ? 6 : 8;
  $("auth-password").placeholder = isLogin ? "sua senha" : "mínimo 8 caracteres";
  $("auth-reset").classList.toggle("hidden", !isLogin);
  showAuthError("");
}

$("auth-toggle").addEventListener("click", () => setAuthMode(authMode === "login" ? "signup" : "login"));

$("auth-form").addEventListener("submit", async e => {
  e.preventDefault();
  const email = $("auth-email").value.trim();
  const password = $("auth-password").value;
  if (authMode === "signup" && password.length < 8) {
    return showAuthError("Use uma senha com pelo menos 8 caracteres.");
  }
  const btn = $("auth-submit");
  btn.disabled = true;
  showAuthError("");
  try {
    await setPersistence(auth, browserLocalPersistence);
    if (authMode === "login") {
      await signInWithEmailAndPassword(auth, email, password);
    } else {
      // Marcado antes: a tela de confirmação abre assim que a conta é criada e não deve mandar outro e-mail.
      verificationSent = true;
      const { user } = await createUserWithEmailAndPassword(auth, email, password);
      await sendEmailVerification(user, emailLinkSettings());
    }
  } catch (err) {
    showAuthError(authMessage(err));
  } finally {
    btn.disabled = false;
  }
});

$("auth-reset").addEventListener("click", async () => {
  const email = $("auth-email").value.trim();
  if (!email) return showAuthError("Escreva seu e-mail para receber o link de redefinição.");
  try {
    await sendPasswordResetEmail(auth, email, emailLinkSettings());
    showAuthError("");
    toast("Mandamos um link para criar uma nova senha. Veja seu e-mail.");
  } catch (err) {
    showAuthError(authMessage(err));
  }
});

/**
 * Sair apaga também a cópia offline dos dados deste navegador; como isso desliga o
 * Firestore, a página recarrega em seguida, já na tela de login.
 */
async function logout() {
  forgetSnapshot();
  disableLock();   // a trava é deste aparelho e desta conta
  await signOut(auth);
  try { await wipeLocalData(); } catch (err) { console.warn("limpeza local:", err); }
  location.reload();
}

/* ---- Abrir rápido: a última tela vista, enquanto o login é conferido ---- */

// O Firebase confere o login no servidor antes de dizer quem está logado, o que
// demora com sinal fraco. Para não mostrar só um spinner, a última tela fica guardada
// no aparelho e aparece na hora; os dados de verdade a substituem assim que chegam.
// Sair da conta apaga esta cópia junto com o resto.
const SNAPSHOT_KEY = "contai.snapshot";
let snapshotTimer = null;

function saveSnapshot() {
  clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(() => {
    if (!session.uid || $("app-screen").classList.contains("hidden")) return;
    try {
      localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({
        uid: session.uid, cycleStart: state.cycle.startKey,
        settings: { ...settings }, categories,
        expenses: state.expenses, prevExpenses: state.prevExpenses, incomes: state.incomes, savings: state.savings, goals: state.goals,
        week: state.week
      }));
    } catch {}
  }, 800);
}

function forgetSnapshot() {
  try { localStorage.removeItem(SNAPSHOT_KEY); } catch {}
}

/** Mostra a última tela guardada, se houver. Devolve true quando mostrou. */
function showSnapshot() {
  let snap;
  try { snap = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) || "null"); } catch { return false; }
  if (!snap?.uid) return false;
  Object.assign(settings, sanitizeSettings(snap.settings));
  restoreCategories(snap.categories);
  state.cycle = cycleOf(new Date());
  // Gastos e recebimentos só servem se ainda for o mesmo período.
  const samePeriod = snap.cycleStart === state.cycle.startKey;
  state.expenses = samePeriod ? snap.expenses || [] : [];
  state.incomes = samePeriod ? snap.incomes || [] : [];
  state.prevExpenses = samePeriod ? snap.prevExpenses || [] : [];
  state.savings = snap.savings || [];
  state.goals = snap.goals || [];
  state.week = snap.week || [];
  session.uid = snap.uid;
  showOnly("app-screen");
  updateNetBanner();
  render();
  return true;
}

async function confirmLogout() {
  // Sair apaga a cópia do aparelho, e com ela o que foi lançado sem internet e ainda não subiu.
  if (await hasUnsyncedWrites()) {
    alert("Há lançamentos feitos sem internet que ainda não foram enviados. Se sair agora, eles se perdem.\n\n" +
      "Conecte-se à internet e espere o aviso \"Tudo sincronizado\" antes de sair.");
    return;
  }
  if (!confirm("Sair da conta? Os dados deste aparelho serão apagados (continuam salvos na sua conta).")) return;
  await logout();
}

/* ---- Sem internet ---- */

/** Marca de um lançamento que ainda está só no aparelho. */
const pendingTag = e => (e.pending && !navigator.onLine ? " · ⏳ aguardando internet" : "");

function updateNetBanner() {
  $("net-banner").classList.toggle("hidden", navigator.onLine);
}

window.addEventListener("offline", () => {
  updateNetBanner();
  render();
});

window.addEventListener("online", async () => {
  updateNetBanner();
  render();
  if (!session.uid || !(await hasUnsyncedWrites(300))) return;
  toast("Conexão de volta. Enviando o que você lançou sem internet…");
  try {
    await allSynced();
    toast("Tudo sincronizado ✓");
  } catch (err) {
    console.warn("sincronização:", err);
  }
});

/** Complemento do aviso de "salvo" quando não há internet. */
const offlineNote = () => (navigator.onLine ? "" : " · salvo no aparelho, sobe quando a internet voltar");

/* ---- Menu ☰: as telas extras ---- */

function openMenu() {
  // As telas do menu leem do banco: esperam o login ser conferido (a tela pode ter
  // aberto pela cópia guardada).
  const item = (icon, label, hint, run) => el("button", {
    type: "button", class: "menu-item",
    onclick: async () => { closePanel(); await auth.authStateReady(); run(); }
  }, el("span", { class: "menu-ico" }, icon), el("span", {}, el("b", {}, label), el("small", {}, hint)));
  // Tema e trava não leem o banco e rodam direto no toque: o Face ID só pode ser
  // pedido logo em seguida a um toque (o Safari recusa depois de uma espera).
  const direct = (icon, label, hint, run) => el("button", {
    type: "button", class: "menu-item",
    onclick: () => { closePanel(); run(); }
  }, el("span", { class: "menu-ico" }, icon), el("span", {}, el("b", {}, label), el("small", {}, hint)));

  openPanel("Menu", body => body.append(
    item("🔍", "Buscar lançamentos", "Em todos os meses, pela descrição, categoria ou pessoa",
      () => openSearch(pickEntry)),
    item("🤝", "Contas divididas", "Quem te deve e quanto você deve, e acertar",
      () => openSplits(pickEntry)),
    item("📋", "Colar lista de gastos", "Vários gastos de uma vez, a partir de um texto",
      () => openPasteList(categoryHistory(state.recent))),
    item("🏦", "Importar extrato", "Arquivo OFX ou CSV do banco ou da fatura do cartão",
      () => openImport(categoryHistory(state.recent), state.cards)),
    item("💳", "Cartões e faturas", "Quanto já tem na fatura, quando fecha e quando vence",
      () => openCards(() => state.cards, pickEntry)),
    item("🔔", "Lembretes", "Contas e faturas vencendo e o limite do mês, com notificação",
      () => openReminders(state.cards)),
    item("🔁", "Gastos fixos", "Aluguel, internet, assinaturas: lançados todo mês", () => openRecurring(state.cards)),
    item("🏷️", "Categorias", "Nome, ícone, limite por mês, juntar e apagar", openCategories),
    item("🎯", "Metas do guardado", "Para o que você está juntando dinheiro", () => openGoals(state.goals, state.savings)),
    item("📊", "Comparar meses", "Gasto dos últimos 6 meses e o que mais subiu", () => openHistory(state.savings)),
    item("📤", "Exportar planilha", "Arquivo do Excel com tudo e tabela dinâmica; abre no Numbers e no Google Planilhas",
      () => exportSpreadsheet({ cards: state.cards, goals: state.goals })),
    direct("🌓", `Tema: ${THEME_LABELS[currentTheme()]}`, "Toque para trocar: automático, claro ou escuro",
      () => toast(`Tema: ${cycleTheme()}`)),
    direct("🔒", `Trava com Face ID ou digital: ${lockEnabled() ? "ligada" : "desligada"}`,
      "Pede o Face ID ou a digital para abrir o app neste aparelho", toggleLock),
    direct("🧭", "Ver o passo a passo", "O que cada parte da tela faz, para quem está começando",
      () => startTour(session.uid)),
    item("📲", "Instalar no celular", "Como colocar o Cont.Ai na tela inicial", openInstall),
    item("🗑️", "Apagar todos os dados", "Começar do zero: apaga tudo o que foi lançado nesta conta",
      () => openReset({ cards: state.cards, goals: state.goals }, afterReset)),
    item("⏻", "Sair da conta", "Apaga os dados deste aparelho", confirmLogout)
  ));
}

$("btn-menu").addEventListener("click", openMenu);

/** Depois de apagar tudo: esquece a última tela guardada e abre o app de novo, vazio. */
function afterReset() {
  forgetSnapshot();
  setTimeout(() => location.reload(), 1200);
}

/** Liga ou desliga a trava com Face ID/digital neste aparelho. */
async function toggleLock() {
  if (lockEnabled()) {
    if (!confirm("Desligar a trava? O app vai abrir sem pedir Face ID ou digital neste aparelho.")) return;
    disableLock();
    return toast("Trava desligada.");
  }
  try {
    await enableLock(auth.currentUser?.email);
    toast("Trava ligada. Ao abrir o app, ele vai pedir o Face ID ou a digital.");
  } catch (err) {
    console.warn("trava:", err);
    toast(err?.name === "NotAllowedError"
      ? "Cancelado. A trava continua desligada."
      : "Este aparelho não tem Face ID ou digital disponível para o app.");
  }
}

/* ---- Botão do chat: só aparece se o chat estiver configurado no servidor ---- */

function syncChatButton() {
  const show = on => $("btn-chat").classList.toggle("hidden", !on);
  try { show(localStorage.getItem("contai.chat_on") === "1"); } catch { show(false); }
  fetch("/api/chat", { cache: "no-store" })
    .then(r => (r.ok ? r.json() : { enabled: false }))
    .then(({ enabled }) => {
      show(Boolean(enabled));
      try { localStorage.setItem("contai.chat_on", enabled ? "1" : "0"); } catch {}
    })
    .catch(() => {});   // sem rede: fica como estava
}

/** Abre para editar um lançamento achado na busca ou nas contas divididas. */
function pickEntry(entry) {
  closePanel();
  jumpToCycleOf(entry.date);
  openSheet(entry);
}

/* ---- Portão: só entra quem confirmou o e-mail ---- */

// O Firebase bloqueia ("too-many-requests") quem pede o e-mail de confirmação várias
// vezes seguidas. O momento do último envio fica no aparelho, e não se pede outro:
// sozinho, se já houve envio na última hora; pelo botão, antes de 60 segundos.
const RESEND_WAIT_MS = 60_000;
const AUTO_SEND_GAP_MS = 60 * 60_000;
let verificationSent = false;   // envio feito no cadastro, antes de a tela abrir
let resendTimer = null;

const sentKey = uid => `contai.verify_sent.${uid}`;
const lastSent = uid => { try { return Number(localStorage.getItem(sentKey(uid))) || 0; } catch { return 0; } };
function markSent(uid) {
  try { localStorage.setItem(sentKey(uid), String(Date.now())); } catch {}
  updateResendButton(uid);
}

/** "Mandar o e-mail de novo" fica bloqueado, com contagem, até dar 60s do último envio. */
function updateResendButton(uid) {
  clearTimeout(resendTimer);
  const btn = $("gate-resend");
  const wait = Math.ceil((lastSent(uid) + RESEND_WAIT_MS - Date.now()) / 1000);
  btn.disabled = wait > 0;
  btn.textContent = wait > 0 ? `Mandar de novo em ${wait}s` : "Mandar o e-mail de novo";
  if (wait > 0) resendTimer = setTimeout(() => updateResendButton(uid), 1000);
}

/** Depois de usar o link do e-mail, a pessoa volta para este mesmo endereço do app. */
function emailLinkSettings() {
  return { url: `${location.origin}/` };
}

async function sendVerification(user) {
  try {
    await sendEmailVerification(user, emailLinkSettings());
    markSent(user.uid);
    return true;
  } catch (err) {
    // Bloqueado: quase sempre porque um e-mail já foi mandado há pouco.
    if (err.code === "auth/too-many-requests") {
      markSent(user.uid);
      toast("O e-mail já foi enviado há pouco. Confira a caixa de entrada e o spam.");
    } else {
      toast(authMessage(err));
    }
    return false;
  }
}

// Enquanto a tela de um link de e-mail (confirmação, nova senha) estiver aberta,
// o login que acontece por trás não troca de tela.
let holdActionScreen = false;

function showOnly(screenId) {
  if (holdActionScreen && screenId !== "action-screen") return;
  for (const id of ["boot", "auth-screen", "gate-screen", "action-screen", "app-screen"]) {
    $(id).classList.toggle("hidden", id !== screenId);
  }
  if (screenId !== "gate-screen") stopGateWatch();
}

/** Tela entre o login e o app enquanto o e-mail não foi confirmado. */
async function showGate(user) {
  $("gate-email").textContent = user.email;
  showOnly("gate-screen");
  startGateWatch();

  if (verificationSent) {
    verificationSent = false;
    markSent(user.uid);
  } else if (Date.now() - lastSent(user.uid) > AUTO_SEND_GAP_MS) {
    await sendVerification(user);
  }
  updateResendButton(user.uid);
}

/**
 * Confere se o e-mail já foi confirmado (o link pode ter sido aberto em outro aparelho
 * ou aba) e, se foi, abre o app. Devolve true quando entrou.
 */
async function checkVerified() {
  const user = auth.currentUser;
  if (!user) return false;
  await user.reload();
  if (!user.emailVerified) return false;
  // Token novo: é ele que leva o "e-mail confirmado" para as regras do Firestore.
  await user.getIdToken(true);
  await enter(user);
  return true;
}

// Com a tela aberta e visível, confere sozinho a cada 4s e sempre que a pessoa volta para a aba.
let gateWatch = null;
const GATE_CHECK_MS = 4000;

function startGateWatch() {
  if (gateWatch) return;
  gateWatch = setInterval(() => {
    if (document.visibilityState === "visible") checkVerified().catch(err => console.warn("confirmação:", err));
  }, GATE_CHECK_MS);
}

function stopGateWatch() {
  clearInterval(gateWatch);
  gateWatch = null;
}

document.addEventListener("visibilitychange", () => {
  if (gateWatch && document.visibilityState === "visible") checkVerified().catch(() => {});
});

$("gate-check").addEventListener("click", async () => {
  const btn = $("gate-check");
  btn.disabled = true;
  try {
    if (!(await checkVerified())) toast("Ainda não confirmado. Toque no botão do e-mail.");
  } catch (err) {
    toast(authMessage(err));
  } finally {
    btn.disabled = false;
  }
});

$("gate-resend").addEventListener("click", async () => {
  if (await sendVerification(auth.currentUser)) toast("E-mail enviado de novo.");
});

$("gate-logout").addEventListener("click", logout);

/* ---- Links dos e-mails: o Firebase manda para /?mode=...&oobCode=... ---- */

const ACTION_ERRORS = {
  "auth/expired-action-code": "Este link expirou.",
  "auth/invalid-action-code": "Este link já foi usado ou não vale mais.",
  "auth/user-disabled": "Esta conta está desativada.",
  "auth/user-not-found": "Esta conta não existe mais."
};

function showAction({ icon, title, text, button = null, form = false }) {
  $("action-icon").textContent = icon;
  $("action-title").textContent = title;
  $("action-text").textContent = text;
  $("reset-form").classList.toggle("hidden", !form);
  $("action-continue").classList.toggle("hidden", !button);
  if (button) $("action-continue").textContent = button;
  showOnly("action-screen");
}

/** Sai da tela do link: limpa o endereço e segue para o login ou para o app. */
async function leaveAction(prefillEmail = "") {
  holdActionScreen = false;
  history.replaceState(null, "", location.pathname);
  const user = auth.currentUser;
  if (user) {
    try { await user.reload(); await user.getIdToken(true); } catch {}
    await enter(user);
  } else {
    showOnly("auth-screen");
    setAuthMode("login");
    if (prefillEmail) $("auth-email").value = prefillEmail;
  }
}

async function handleEmailAction(mode, code) {
  holdActionScreen = true;
  showAction({ icon: "⏳", title: "Um momento…", text: "" });

  if (mode === "verifyEmail") {
    try {
      await applyActionCode(auth, code);
      showAction({
        icon: "✅", title: "E-mail confirmado!",
        text: "Tudo certo. Agora é só abrir o app e começar a usar.", button: "Abrir o Cont.Ai"
      });
    } catch (err) {
      showAction({
        icon: "⚠️", title: "Não deu para confirmar",
        text: `${ACTION_ERRORS[err.code] || "Algo deu errado com este link."} ` +
          "Se o app já abriu normalmente, está tudo certo. Senão, peça um novo e-mail na tela de confirmação.",
        button: "Abrir o Cont.Ai"
      });
    }
    $("action-continue").onclick = () => leaveAction();
    return;
  }

  if (mode === "resetPassword") {
    let email;
    try {
      email = await verifyPasswordResetCode(auth, code);
    } catch (err) {
      showAction({
        icon: "⚠️", title: "Link de senha inválido",
        text: `${ACTION_ERRORS[err.code] || "Algo deu errado com este link."} Peça outro em "Esqueci minha senha".`,
        button: "Voltar para o login"
      });
      $("action-continue").onclick = () => leaveAction();
      return;
    }
    showAction({ icon: "🔑", title: "Crie uma nova senha", text: `Para a conta ${email}.`, form: true });
    $("reset-form").onsubmit = async e => {
      e.preventDefault();
      const password = $("reset-password").value;
      const err = $("reset-error");
      if (password.length < 8) {
        err.textContent = "Use uma senha com pelo menos 8 caracteres.";
        return err.classList.remove("hidden");
      }
      $("reset-submit").disabled = true;
      try {
        await confirmPasswordReset(auth, code, password);
        showAction({
          icon: "✅", title: "Senha trocada!", text: "Agora entre com a nova senha.", button: "Ir para o login"
        });
        $("action-continue").onclick = () => leaveAction(email);
      } catch (e2) {
        err.textContent = ACTION_ERRORS[e2.code] || authMessage(e2);
        err.classList.remove("hidden");
      } finally {
        $("reset-submit").disabled = false;
      }
    };
    return;
  }

  // Outros tipos de link (desfazer troca de e-mail etc.) não são usados pelo app.
  showAction({ icon: "🤔", title: "Link não reconhecido", text: "Este link não é usado pelo Cont.Ai.", button: "Abrir o Cont.Ai" });
  $("action-continue").onclick = () => leaveAction();
}

{
  const params = new URLSearchParams(location.search);
  if (params.get("mode") && params.get("oobCode")) handleEmailAction(params.get("mode"), params.get("oobCode"));
}

/** Abre o app para um usuário logado, passando antes pelo portão do e-mail confirmado. */
async function enter(user) {
  session.uid = user.uid;
  // A tela do link do e-mail está aberta: quem segue daqui é leaveAction().
  if (holdActionScreen) return;
  if (!user.emailVerified) return showGate(user);

  // O plano define o dia de virada do ciclo, então vem antes de montar a tela. Ele vem
  // da cópia do aparelho; se o servidor trouxer outro depois, a tela acompanha.
  let day = null;
  await loadSettings(() => {
    // Mudou o dia de início (em outro aparelho): os períodos são outros.
    if (settings.cycleStartDay !== day) { day = settings.cycleStartDay; goToCycle(cycleOf(new Date())); }
    else render();
  });
  day = settings.cycleStartDay;
  state.cycle = cycleOf(new Date());
  showOnly("app-screen");
  updateNetBanner();
  $("auth-form").reset();
  watchCycle();
  watchSavings();
  watchGoals();
  watchCards();
  watchWeek();
  watchInvites();
  afterEnter();
  maybeStartTour(user.uid);
}

/** Tarefas que não seguram a abertura do app: gastos fixos vencidos e atalhos. */
async function afterEnter() {
  try {
    const launched = await runRecurring();
    if (launched) toast(`${launched} gasto${launched > 1 ? "s" : ""} fixo${launched > 1 ? "s" : ""} lançado${launched > 1 ? "s" : ""}.`);
  } catch (err) {
    console.warn("gastos fixos:", err);
  }
  await refreshRecent();
}

async function refreshRecent() {
  try {
    state.recent = await fetchRecentExpenses();
  } catch (err) {
    console.warn("atalhos:", err);
  }
}

/* ---- Resumo da semana ---- */

const WEEKDAYS = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];

/** Segunda a domingo da semana de hoje, e a segunda da semana anterior. */
function weekDays(today = new Date()) {
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const offset = (base.getDay() + 6) % 7;   // segunda = 0
  const day = n => new Date(base.getFullYear(), base.getMonth(), base.getDate() - offset + n);
  return { days: Array.from({ length: 7 }, (_, i) => day(i)), prevMonday: day(-7), todayIndex: offset };
}

/** Escuta os gastos desta semana e da anterior (podem cruzar a virada do período). */
function watchWeek() {
  state.stopWeek?.();
  const { days, prevMonday } = weekDays();
  state.stopWeek = onSnapshot(cycleQuery({ startKey: toKey(prevMonday), endKey: toKey(days[6]) }),
    snap => {
      state.week = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      renderWeek();
      saveSnapshot();
    },
    err => console.warn("semana:", err)
  );
}

/**
 * Card "Esta semana": o total, a comparação com a semana passada até o mesmo dia (a
 * semana atual ainda não acabou), um mini-gráfico por dia e a categoria que mais pesou.
 */
function renderWeek() {
  const card = $("week-card");
  card.classList.toggle("hidden", !session.uid);
  const { days, prevMonday, todayIndex } = weekDays();
  const keys = days.map(toKey);
  const sumOn = key => total(state.week.filter(e => e.date === key));
  const perDay = keys.map(sumOn);
  const week = perDay.reduce((s, v) => s + v, 0);
  const prevKeys = Array.from({ length: todayIndex + 1 }, (_, i) =>
    toKey(new Date(prevMonday.getFullYear(), prevMonday.getMonth(), prevMonday.getDate() + i)));
  const prev = prevKeys.reduce((s, k) => s + sumOn(k), 0);
  const diff = week - prev;

  $("wk-total").textContent = money(week);
  $("wk-range").textContent = `${shortDate(days[0])} a ${shortDate(days[6])}`;
  $("wk-prev-label").textContent = todayIndex === 6 ? "Semana passada" : `Semana passada, até ${WEEKDAYS[todayIndex]}`;
  $("wk-prev").textContent = money(prev);
  const diffEl = $("wk-diff");
  diffEl.textContent = Math.abs(diff) < 0.01 ? "igual" : `${diff > 0 ? "▲" : "▼"} ${money(Math.abs(diff))} ${diff > 0 ? "a mais" : "a menos"}`;
  diffEl.className = `hours ${diff > 0.005 ? "wk-up" : diff < -0.005 ? "wk-down" : ""}`;

  // Categoria que mais pesou na semana.
  const byCat = new Map();
  for (const e of state.week.filter(e => keys.includes(e.date))) {
    const cat = catOf(e.category);
    byCat.set(cat.id, { cat, value: (byCat.get(cat.id)?.value || 0) + e.amount });
  }
  const top = [...byCat.values()].sort((a, b) => b.value - a.value)[0];
  const defaultNote = top
    ? `Mais gasto: ${top.cat.icon} ${top.cat.label}, ${money(top.value)} (${Math.round((top.value / week) * 100)}% da semana).`
    : "Nenhum gasto nesta semana ainda.";
  $("wk-note").textContent = defaultNote;

  // Mini-gráfico: uma barra por dia; o toque mostra o valor do dia.
  const max = Math.max(...perDay, 1);
  $("wk-bars").replaceChildren(...perDay.map((value, i) => {
    const bar = el("button", {
      type: "button",
      class: `wk-col${i === todayIndex ? " today" : ""}${i > todayIndex ? " future" : ""}`,
      "aria-label": `${WEEKDAYS[i]}: ${money(value)}`,
      onclick: () => {
        $("wk-note").textContent = i > todayIndex ? `${WEEKDAYS[i]} ainda não chegou.`
          : `${WEEKDAYS[i].charAt(0).toUpperCase() + WEEKDAYS[i].slice(1)}, ${shortDate(days[i])}: ${money(value)}.`;
      }
    },
      el("span", { class: "wk-track" }, el("span", { class: "wk-bar", style: `height:${(value / max) * 100}%` })),
      el("span", { class: "wk-day" }, WEEKDAYS[i].charAt(0).toUpperCase()));
    return bar;
  }));
}

/** Convites de gasto dividido que chegaram: um card no topo leva a aceitar ou recusar. */
function watchInvites() {
  state.stopInvites?.();
  state.stopInvites = onSnapshot(incomingSharesQuery(),
    snap => {
      state.invites = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      renderInvites();
    },
    err => console.warn("convites:", err)
  );
}

function renderInvites() {
  const n = state.invites.length;
  $("invites-card").classList.toggle("hidden", !n || !session.uid);
  $("invites-text").textContent = n === 1
    ? `🤝 ${state.invites[0].fromEmail} dividiu um gasto com você`
    : `🤝 ${n} gastos divididos com você esperando resposta`;
}

$("invites-card").addEventListener("click", () => openInvites(() => state.invites, () => { refreshRecent(); }));

/** Metas do guardado: poucas, então ficam escutadas o tempo todo. */
function watchGoals() {
  state.stopGoals?.();
  state.stopGoals = onSnapshot(goalsQuery(),
    snap => {
      state.goals = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      renderSavings();
    },
    err => console.warn("metas:", err)
  );
}

function watchCards() {
  state.stopCards?.();
  let first = true;
  state.stopCards = onSnapshot(cardsQuery(),
    snap => {
      state.cards = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      renderList();
      // Com os cartões em mãos, o aviso do que vence hoje e amanhã (depois dos avisos da abertura).
      if (first) { first = false; setTimeout(() => remindOnOpen(state.cards), 3500); }
    },
    err => console.warn("cartões:", err)
  );
}

onAuthStateChanged(auth, async user => {
  stopWatching();

  if (user) {
    await enter(user);
  } else {
    state.stopSavings?.();
    state.stopSavings = null;
    state.stopGoals?.();
    state.stopGoals = null;
    state.stopCards?.();
    state.stopCards = null;
    state.cards = [];
    state.stopWeek?.();
    state.stopWeek = null;
    state.stopInvites?.();
    state.stopInvites = null;
    state.invites = [];
    renderInvites();
    state.week = [];
    session.uid = null;
    state.expenses = [];
    state.prevExpenses = [];
    state.incomes = [];
    state.savings = [];
    state.goals = [];
    state.recent = [];
    forgetSnapshot();
    resetChat();
    cancelTour();
    showOnly("auth-screen");
    setAuthMode("login");
  }
  // Primeira visita pelo navegador do celular: ensina a instalar. Só abre uma vez,
  // e não por cima da tela de um link de e-mail.
  if (!holdActionScreen) maybeShowInstallTip();
});

/* ==================== Leitura do ciclo ==================== */

function stopWatching() {
  state.unsubscribers.forEach(stop => stop());
  state.unsubscribers = [];
}

/** Escuta gastos e recebimentos do ciclo aberto; qualquer mudança redesenha a tela. */
function watchCycle() {
  stopWatching();
  // Com os metadados, cada item sabe se ainda está só no aparelho (gravado sem internet).
  const listen = (query, key, label) => onSnapshot(query, { includeMetadataChanges: true },
    snap => {
      state[key] = snap.docs.map(d => ({ id: d.id, ...d.data(), pending: d.metadata.hasPendingWrites }));
      render();
    },
    err => {
      console.error(err);
      toast(`Erro ao carregar os ${label}.`);
    }
  );
  state.unsubscribers = [
    listen(cycleQuery(state.cycle), "expenses", "gastos"),
    listen(cycleQuery(state.cycle, incomesRef()), "incomes", "recebimentos"),
    listen(cycleQuery(shiftCycle(state.cycle, -1)), "prevExpenses", "gastos do mês anterior")
  ];
}

/** O guardado é um saldo de todos os tempos, então não depende do período aberto. */
function watchSavings() {
  state.stopSavings?.();
  state.stopSavings = onSnapshot(savingsQuery(), { includeMetadataChanges: true },
    snap => {
      state.savings = snap.docs.map(d => ({ id: d.id, ...d.data(), pending: d.metadata.hasPendingWrites }));
      renderSavings();
    },
    err => {
      console.error(err);
      toast("Erro ao carregar o guardado.");
    }
  );
}

function goToCycle(cycle) {
  state.cycle = cycle;
  state.expenses = [];
  state.prevExpenses = [];
  state.incomes = [];
  render();
  watchCycle();
}

$("cycle-prev").addEventListener("click", () => goToCycle(shiftCycle(state.cycle, -1)));
$("cycle-today").addEventListener("click", () => goToCycle(cycleOf(new Date())));
$("cycle-next").addEventListener("click", () => goToCycle(shiftCycle(state.cycle, 1)));

/* ==================== Renderização ==================== */

function render() {
  renderCycleHeader();
  renderSummary();
  renderSavings();
  renderWeek();
  renderCategories();
  renderList();
  // Só o período atual vira a tela de abertura; olhar meses antigos não troca a cópia.
  if (state.cycle.startKey === cycleOf(new Date()).startKey) saveSnapshot();
}

/**
 * Card "Guardado": saldo de todos os tempos, o que entrou nele no período aberto e
 * quanto ainda dá para guardar, comparando com o que o plano diz que sobra.
 */
function renderSavings() {
  const balance = state.savings.reduce((sum, e) => sum + signedSaving(e), 0);
  const { saved: periodIn, taken: periodOut, net: periodNet } = savingsInCycle(state.savings, state.cycle);

  $("sv-total").textContent = money(balance);
  $("sv-period").textContent = periodIn
    ? `+${money(periodIn)} guardado neste período`
    : "nada guardado neste período";
  // O que saiu do guardado fica à parte, para não sumir no meio do saldo do período.
  $("sv-out").classList.toggle("hidden", !periodOut);
  $("sv-out").innerHTML = periodOut
    ? `↩️ Neste período você tirou <strong>${money(periodOut)}</strong> do guardado.`
    : "";

  const { fixed, ended, saved } = planFor(state.cycle, total(state.expenses), total(state.incomes));
  const room = saved - periodNet;
  $("sv-hint").innerHTML =
    !state.savings.length
      ? "Toque em <strong>+ Guardar</strong> e lance quanto você já tem guardado hoje. Depois, registre cada vez que guardar ou tirar."
    : saved <= 0 ? "Neste período não está sobrando dinheiro para guardar."
    : room > 0.005
      ? `${ended ? "Sobrou" : fixed ? "Vai sobrar" : "Está sobrando"} <strong>${money(saved)}</strong> neste período. ` +
        `Dá para guardar mais <strong>${money(room)}</strong>.`
    : `Você já guardou tudo o que ${ended ? "sobrou" : "vai sobrar"} neste período. 👏`;

  const list = $("sv-list");
  list.innerHTML = "";
  for (const e of state.savings.slice(0, 5)) {
    const isIn = e.kind !== "tirei";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = isIn ? "tx save" : "tx out";
    btn.innerHTML = `
      <span class="tx-ico" style="background:${isIn ? "#60a5fa22" : "#fbbf2422"}">${isIn ? "🐷" : "↩️"}</span>
      <span class="tx-main">
        <b>${escapeHtml(e.description || (isIn ? "Guardado" : "Retirada"))}</b>
        <span>${escapeHtml(dayTitle(e.date))}${pendingTag(e)}</span>
      </span>
      <span class="tx-amt"><b>${isIn ? "+" : "−"}${money(e.amount)}</b></span>`;
    btn.addEventListener("click", () => openSheet(e));
    list.appendChild(btn);
  }

  // Metas: progresso de cada uma; tocar abre a tela de metas.
  const goals = $("sv-goals");
  goals.replaceChildren(...state.goals.map(g => goalRow(g, state.savings, () => openGoals(state.goals, state.savings))));
  $("sv-goals-link").textContent = state.goals.length ? "Ver metas" : "+ Criar uma meta";
}

function renderCycleHeader() {
  const current = cycleOf(new Date());
  const isCurrent = state.cycle.startKey === current.startKey;
  $("cycle-range").textContent = cycleTitle(state.cycle);
  $("cycle-next").disabled = state.cycle.start >= current.start;

  $("cycle-today").classList.toggle("hidden", isCurrent);
  $("cycle-track").classList.toggle("hidden", !isCurrent);

  if (isCurrent) {
    const left = daysLeftIn(state.cycle);
    const days = Math.round((state.cycle.end - state.cycle.start) / 86400000) + 1;
    // Hoje conta como dia já em andamento: no último dia a barra fica cheia.
    $("cycle-fill").style.width = `${Math.min(100, ((days - left + 1) / days) * 100)}%`;
    const room = budget() - total(state.expenses);
    const perDay = room > 0 ? ` · ${money(room / left)}/dia` : "";
    $("cycle-status").textContent = (left === 1 ? "último dia do período" : `faltam ${left} dias`) + perDay;
  } else {
    $("cycle-status").textContent = state.cycle.start > current.start ? "período futuro" : "período encerrado";
  }
}

function renderSummary() {
  const cap = budget();
  const spent = total(state.expenses);
  const left = cap - spent;
  const pct = cap > 0 ? Math.min(100, (spent / cap) * 100) : 100;

  $("sum-spent").textContent = money(spent);
  $("sum-spent-hours").textContent = hoursLabel(spent);
  $("sum-left").textContent = money(left);
  $("sum-left-hours").textContent = left >= 0
    ? (hoursLabel(left) && `${hoursLabel(left).replace(" de trabalho", "")} disponíveis`)
    : "acima do limite";

  const bar = $("sum-bar");
  bar.style.width = `${pct}%`;
  bar.classList.toggle("warn", pct >= 75 && spent <= cap);
  bar.classList.toggle("over", spent > cap);
  document.querySelector(".summary").classList.toggle("over", spent > cap);

  $("sum-pct").textContent = cap > 0
    ? `${Math.round((spent / cap) * 100)}% do limite de ${money(cap)}`
    : "Nenhum limite definido";

  renderPlan(spent);

  const days = daysLeftIn(state.cycle);
  $("sum-daily").textContent = days > 0 && left > 0
    ? `${money(left / days)}/dia por ${days} dia${days > 1 ? "s" : ""}`
    : left <= 0 ? "limite estourado" : "";
}

function renderCategories() {
  const spent = total(state.expenses);
  const list = $("cat-list");
  list.innerHTML = "";

  // Só as categorias que têm gasto no período, da maior para a menor.
  const groups = new Map();
  for (const e of state.expenses) {
    const cat = catOf(e.category);
    const g = groups.get(cat.id) || { cat, value: 0 };
    g.value += e.amount || 0;
    groups.set(cat.id, g);
  }
  const totals = [...groups.values()].sort((a, b) => b.value - a.value);

  renderCategoryChart(totals, spent);
  const before = compareWithPrevious();
  if (!totals.length) {
    list.innerHTML = `<li class="empty">Suas categorias aparecem aqui conforme você lança gastos.</li>`;
    return;
  }

  for (const { cat, value } of totals) {
    // Com limite próprio, a barra mede o limite da categoria; sem, a fatia do total gasto.
    const limit = cat.limit || 0;
    const share = limit ? Math.min(100, (value / limit) * 100) : spent > 0 ? (value / spent) * 100 : 0;
    const level = !limit ? "" : value > limit ? "over" : value >= limit * 0.8 ? "warn" : "";
    const note = !limit ? hoursLabel(value)
      : value > limit ? `⚠ ${money(value - limit)} acima do limite de ${money(limit)}`
      : `de ${money(limit)}${level ? " · perto do limite" : ""}`;
    const li = document.createElement("li");
    li.className = [state.filterCat === cat.id ? "active" : "", level].filter(Boolean).join(" ");
    li.innerHTML = `
      <button type="button" class="cat-btn" aria-pressed="${state.filterCat === cat.id}">
        <div class="cat-row">
          <span class="cat-dot" style="background:${cat.color}"></span>
          <span class="cat-name">${escapeHtml(cat.icon)} ${escapeHtml(cat.label)}</span>
          <span class="cat-vals"><b>${money(value)}</b><small>${escapeHtml(note)}</small>${before ? diffTag(value, before.get(cat.id)) : ""}</span>
        </div>
        <div class="cat-bar"><i style="width:${share}%;background:${level === "over" ? "var(--danger)" : level === "warn" ? "var(--warn)" : cat.color}"></i></div>
      </button>`;
    li.querySelector("button").addEventListener("click", () => toggleCatFilter(cat.id));
    list.appendChild(li);
  }
}

/**
 * Gastos do período anterior por categoria, até o mesmo ponto quando o período aberto
 * ainda está em andamento. Null quando não há nada para comparar (conta nova, por exemplo).
 * Também escreve a legenda do card dizendo com o que está comparando.
 */
function compareWithPrevious() {
  const hint = $("cat-compare");
  const show = state.prevExpenses.length > 0 && state.expenses.length > 0;
  hint.classList.toggle("hidden", !show);
  if (!show) return null;
  const cut = compareCutoff(state.cycle, shiftCycle(state.cycle, -1));
  hint.textContent = cut.partial
    ? `▲▼ comparado com o mês anterior até o dia ${cut.day}`
    : "▲▼ comparado com o mês anterior inteiro";
  return totalsByCategory(state.prevExpenses, e => catOf(e.category).id, cut.endKey);
}

/** "▲ R$ 40,00 (+25%)" em vermelho quando gastou mais; "▼ ..." em verde quando gastou menos. */
function diffTag(now, before = 0) {
  const d = categoryDiff(now, before);
  const text = d.dir === "same" ? "= igual ao mês anterior"
    : d.isNew ? "▲ não teve no mês anterior"
    : `${d.dir === "up" ? "▲" : "▼"} ${money(Math.abs(d.diff))} (${d.pct > 0 ? "+" : ""}${d.pct}%)`;
  return `<small class="cat-diff ${d.dir}">${escapeHtml(text)}</small>`;
}

/** Tocar numa categoria filtra a lista de lançamentos; tocar de novo tira o filtro. */
function toggleCatFilter(id) {
  state.filterCat = state.filterCat === id ? null : id;
  renderCategories();
  renderList();
  if (state.filterCat) $("tx-card").scrollIntoView({ behavior: "smooth", block: "start" });
}

const CHART_TOP = 5; // categorias com fatia própria; o resto vira "Outras"

/**
 * Rosca com a fatia de cada categoria no total gasto do período, com as cores das
 * categorias, e ao lado as maiores com a porcentagem. Tocar numa fatia filtra a lista.
 */
function renderCategoryChart(totals, spent) {
  const box = $("cat-chart");
  box.innerHTML = "";
  box.classList.toggle("hidden", !totals.length || spent <= 0);
  if (!totals.length || spent <= 0) return;

  const slices = totals.slice(0, CHART_TOP).map(({ cat, value }) => ({ id: cat.id, cat, value }));
  const rest = totals.slice(CHART_TOP).reduce((sum, t) => sum + t.value, 0);
  if (rest > 0) slices.push({ id: null, cat: { label: "Outras", icon: "➕", color: "#64748b" }, value: rest });

  const NS = "http://www.w3.org/2000/svg";
  const R = 15.915; // circunferência 100: a fatia em % vira o tamanho do traço
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 42 42");
  svg.setAttribute("class", "cat-donut");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Gastos por categoria: " +
    slices.map(s => `${s.cat.label} ${pct(s.value, spent)}`).join(", "));
  const ring = (color, cls) => {
    const c = document.createElementNS(NS, "circle");
    c.setAttribute("cx", "21"); c.setAttribute("cy", "21"); c.setAttribute("r", String(R));
    c.setAttribute("class", cls);
    if (color) c.style.stroke = color;
    return c;
  };
  svg.append(ring(null, "donut-track"));

  const gap = slices.length > 1 ? 0.8 : 0; // espacinho entre as fatias
  let offset = 0;
  for (const s of slices) {
    const size = (s.value / spent) * 100;
    const c = ring(s.cat.color, "donut-slice");
    const dim = state.filterCat && state.filterCat !== s.id;
    c.setAttribute("stroke-dasharray", `${Math.max(size - gap, 0.4)} ${100 - Math.max(size - gap, 0.4)}`);
    c.setAttribute("stroke-dashoffset", String(25 - offset)); // começa no topo, sentido horário
    if (dim) c.classList.add("dim");
    if (s.id) c.addEventListener("click", () => toggleCatFilter(s.id));
    svg.append(c);
    offset += size;
  }

  const center = el("div", { class: "donut-center" },
    el("b", {}, money(spent)),
    el("small", {}, `${totals.length} categoria${totals.length > 1 ? "s" : ""}`));
  const legend = el("ul", { class: "donut-legend" }, ...slices.map(s => {
    const dot = el("span", { class: "cat-dot" });
    dot.style.background = s.cat.color;
    const parts = [dot, el("span", { class: "donut-name" }, `${s.cat.icon} ${s.cat.label}`), el("b", {}, pct(s.value, spent))];
    const row = s.id
      ? el("button", {
          type: "button", class: `donut-item${state.filterCat === s.id ? " active" : ""}`,
          "aria-pressed": String(state.filterCat === s.id), onclick: () => toggleCatFilter(s.id)
        }, ...parts)
      : el("div", { class: "donut-item" }, ...parts);
    return el("li", {}, row);
  }));
  box.append(el("div", { class: "donut-wrap" }, svg, center), legend);
}

/** Porcentagem arredondada; "<1%" para fatias pequenas que não somem da conta. */
function pct(value, whole) {
  const p = (value / whole) * 100;
  return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`;
}

/** " · 💳 Nubank" quando o gasto foi no cartão (e o cartão ainda existe). */
function cardTag(e) {
  const card = e.card && state.cards.find(c => c.id === e.card);
  return card ? ` · 💳 ${escapeHtml(card.name)}` : "";
}

const INCOME_LOOK = { label: "Recebido", icon: "💰", color: "#4ade80" };

function renderList() {
  const container = $("tx-list");
  container.innerHTML = "";

  // Gastos e recebimentos na mesma lista, do dia mais recente para o mais antigo.
  // Com uma categoria escolhida no card "Por categoria", só os gastos dela.
  const filter = state.filterCat;
  if (filter && !state.expenses.some(e => catOf(e.category).id === filter)) state.filterCat = null;
  const entries = (state.filterCat
    ? state.expenses.filter(e => catOf(e.category).id === state.filterCat).map(e => ({ ...e, kind: "gasto" }))
    : [
      ...state.expenses.map(e => ({ ...e, kind: "gasto" })),
      ...state.incomes.map(e => ({ ...e, kind: "recebi" }))
    ]).sort((a, b) => b.date.localeCompare(a.date));

  $("tx-count").textContent = entries.length;
  $("tx-empty").classList.toggle("hidden", entries.length > 0);

  const chip = $("tx-filter");
  chip.classList.toggle("hidden", !state.filterCat);
  if (state.filterCat) {
    const cat = catOf(state.filterCat);
    chip.textContent = `${cat.icon} ${cat.label} · ${money(total(entries))}  ✕`;
  }

  const byDay = new Map();
  for (const e of entries) {
    if (!byDay.has(e.date)) byDay.set(e.date, []);
    byDay.get(e.date).push(e);
  }

  for (const [day, items] of byDay) {
    const spent = total(items.filter(e => e.kind === "gasto"));
    const received = total(items.filter(e => e.kind === "recebi"));
    const head = document.createElement("div");
    head.className = "tx-day";
    head.textContent = [dayTitle(day), spent ? money(spent) : null, received ? `+${money(received)}` : null]
      .filter(Boolean).join(" · ");
    container.appendChild(head);

    for (const e of items) {
      const isIncome = e.kind === "recebi";
      const look = isIncome ? INCOME_LOOK : catOf(e.category);
      const btn = document.createElement("button");
      btn.className = isIncome ? "tx in" : "tx";
      btn.type = "button";
      btn.innerHTML = `
        <span class="tx-ico" style="background:${look.color}22">${escapeHtml(look.icon)}</span>
        <span class="tx-main">
          <b>${escapeHtml(e.description || look.label)}</b>
          <span>${escapeHtml(look.label)}${e.split ? ` · com ${escapeHtml(e.split.with)}` : ""}${cardTag(e)}${pendingTag(e)}</span>
        </span>
        <span class="tx-amt"><b>${isIncome ? "+" : ""}${money(e.amount)}</b><small>${hoursLabel(e.amount)}</small></span>`;
      btn.addEventListener("click", () => openSheet(e));
      container.appendChild(btn);
    }
  }
}

/**
 * Linha de sobra: quanto o período deixa para guardar. Gastar acima do limite
 * come a sobra antes de virar dívida.
 */
function renderPlan(spent) {
  const extras = total(state.incomes);
  const { fixed, ended, received, tax, goal, saved } = planFor(state.cycle, spent, extras);
  const excess = spent - budget();

  $("save-label").textContent = ended ? "Sobrou" : fixed ? "Vai sobrar" : "Sobrando até agora";
  $("save-value").textContent = money(Math.max(0, saved));
  const pct = goal > 0 ? (Math.max(0, saved) / goal) * 100 : saved > 0 ? 100 : 0;
  $("plan-bar").style.width = `${Math.min(100, pct)}%`;
  $("plan-bar").classList.toggle("short", saved < goal);

  let text;
  if (saved < 0) text = `Você gastou ${money(-saved)} a mais do que recebeu.`;
  else if (!fixed && received === 0) text = "Quando entrar dinheiro, lance em + → Recebi.";
  else if (!fixed) text = `Entrou ${money(received)} neste período, menos o que você gastou.`;
  else if (ended) text = saved >= goal
    ? `Período fechado dentro do limite.`
    : `Período fechado com ${money(goal - saved)} a menos do que ia sobrar.`;
  else if (excess > 0) text = `Os ${money(excess)} acima do limite saíram do que ia sobrar.`;
  else if (goal <= 0) text = "Seu limite é igual ao que você recebe: não sobra nada para guardar.";
  else text = "Se você não passar do limite." + (extras ? ` Inclui ${money(extras)} de extras.` : "");
  $("plan-text").textContent = text;

  // Reserva para impostos (PJ, autônomo): já descontada da sobra acima.
  $("tax-row").classList.toggle("hidden", !settings.taxRate);
  $("tax-text").textContent = settings.taxRate
    ? `🧾 Separe ${money(tax)} para impostos (${String(settings.taxRate).replace(".", ",")}% do que entrou neste período).`
    : "";
}

/* ==================== Sheet de lançamento ==================== */

/**
 * Botões das categorias já criadas, mais as que aparecem nos gastos do período
 * (inclui as das primeiras versões do app). Escrever um nome novo cria a categoria ao salvar.
 */
function renderCategoryChips() {
  const typed = $("exp-cat").value.trim();
  const typedId = slugify(typed);
  const known = new Map(categories.map(c => [c.id, c]));
  for (const e of state.expenses) if (!known.has(e.category)) known.set(e.category, catOf(e.category));

  const box = $("cat-chips");
  box.innerHTML = "";
  for (const cat of known.values()) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.setAttribute("aria-pressed", String(cat.id === typedId));
    btn.innerHTML = `<i>${escapeHtml(cat.icon)}</i>${escapeHtml(cat.label)}`;
    btn.addEventListener("click", () => {
      $("exp-cat").value = cat.label;
      renderCategoryChips();
    });
    box.appendChild(btn);
  }

  $("cat-hint").textContent =
    typedId && !known.has(typedId) ? `"${typed}" vira uma categoria nova quando você salvar.` :
    known.size ? "Toque numa categoria ou escreva o nome de uma nova." :
    "Dê um nome, e a categoria fica salva para os próximos gastos.";
}

$("exp-cat").addEventListener("input", renderCategoryChips);

/** Entrada de valor no estilo calculadora: dígitos entram pelos centavos. */
const centsFrom = text => Number(String(text).replace(/\D/g, "")) || 0;
const reaisIn = el => centsFrom(el.value) / 100;

/** Formata o campo em reais enquanto se digita. */
function moneyMask(el, onChange) {
  el.addEventListener("input", () => {
    const cents = centsFrom(el.value);
    el.value = cents ? money(cents / 100) : "";
    onChange?.();
  });
}

moneyMask($("exp-amount"), () => {
  const v = reaisIn($("exp-amount"));
  $("exp-hours-hint").textContent = v ? hoursLabel(v) : "";
  updateParcelHint();
  updateSplitUI();
});

/** O que a sheet de lançamento faz para cada tipo. Cada tipo mora na sua coleção. */
const SHEET_KINDS = {
  gasto: {
    title: ["Novo gasto", "Editar gasto"], placeholder: "Ex.: almoço, uber, farmácia",
    create: createExpense, save: saveExpense, remove: removeExpense,
    created: a => [money(a), hoursLabel(a)].filter(Boolean).join(" · "),
    updated: "Gasto atualizado.", removed: "Gasto excluído.", confirm: "Excluir este gasto?"
  },
  recebi: {
    title: ["Novo recebimento", "Editar recebimento"], placeholder: "Ex.: salário, freela, pix",
    create: createIncome, save: saveIncome, remove: removeIncome,
    created: a => `+${money(a)} recebido`,
    updated: "Recebimento atualizado.", removed: "Recebimento excluído.", confirm: "Excluir este recebimento?"
  },
  guardei: {
    title: ["Guardar dinheiro", "Editar guardado"], placeholder: "Ex.: poupança, caixinha, reserva",
    create: d => createSaving({ ...d, kind: "guardei" }), save: (id, d) => saveSaving(id, { ...d, kind: "guardei" }),
    remove: removeSaving,
    created: a => `+${money(a)} guardado 🐷`,
    updated: "Guardado atualizado.", removed: "Movimentação excluída.", confirm: "Excluir esta movimentação?"
  },
  tirei: {
    title: ["Tirar do guardado", "Editar retirada"], placeholder: "Ex.: emergência, conserto do carro",
    create: d => createSaving({ ...d, kind: "tirei" }), save: (id, d) => saveSaving(id, { ...d, kind: "tirei" }),
    remove: removeSaving,
    created: a => `${money(a)} tirado do guardado`,
    updated: "Retirada atualizada.", removed: "Movimentação excluída.", confirm: "Excluir esta movimentação?"
  }
};

/** Troca a sheet entre gasto, recebimento, guardar e tirar do guardado. */
function setSheetKind(kind, editing = Boolean($("exp-id").value)) {
  state.sheetKind = kind;
  for (const btn of $("kind-seg").children) btn.setAttribute("aria-pressed", String(btn.dataset.kind === kind));
  $("sheet-title").textContent = SHEET_KINDS[kind].title[editing ? 1 : 0];
  $("cat-field").classList.toggle("hidden", kind !== "gasto");
  $("exp-desc").placeholder = SHEET_KINDS[kind].placeholder;
  // Parcelas e atalhos só em gasto novo; meta só ao guardar ou tirar, e se houver metas.
  $("parcel-field").classList.toggle("hidden", kind !== "gasto" || editing);
  $("goal-field").classList.toggle("hidden", !["guardei", "tirei"].includes(kind) || !state.goals.length);
  $("split-field").classList.toggle("hidden", kind !== "gasto");
  $("card-field").classList.toggle("hidden", kind !== "gasto" || !state.cards.length);
  renderQuick(kind === "gasto" && !editing);
  updateParcelHint();
  updateSplitUI();
}

/* ---- Repetir gasto com um toque ---- */

function renderQuick(show) {
  const items = show ? frequentExpenses(state.recent) : [];
  $("quick").classList.toggle("hidden", !items.length);
  $("quick-chips").replaceChildren(...items.map(e => {
    const cat = catOf(e.category);
    return el("button", { type: "button", class: "chip quick-chip", onclick: () => quickAdd(e) },
      el("i", {}, cat.icon), `${e.description || cat.label} `, el("b", {}, money(e.amount)));
  }));
}

/** Lança de novo um gasto frequente, na data escolhida na sheet (hoje, por padrão). */
async function quickAdd(model) {
  const data = {
    amount: model.amount, date: $("exp-date").value || todayKey(),
    category: model.category, description: model.description, card: state.cards.some(c => c.id === model.card) ? model.card : ""
  };
  try {
    const warning = limitWarning(data.category, data.amount, data.date);
    const created = await withAuthRetry(() => createExpense(data));
    state.recent.unshift(created);
    closeSheet();
    const name = data.description || catOf(data.category).label;
    toast((warning || `${name} · ${money(data.amount)} lançado`) + offlineNote(), undoAction(() => removeExpense(created.id), created.id));
    jumpToCycleOf(data.date);
  } catch (err) {
    console.error(err);
    toast(saveErrorMessage(err));
  }
}

/** Botão "Desfazer" do aviso: apaga o que acabou de ser lançado. */
function undoAction(remove, recentId = null) {
  return {
    label: "Desfazer",
    run: async () => {
      try {
        await remove();
        if (recentId) state.recent = state.recent.filter(r => r.id !== recentId);
        toast("Desfeito.");
      } catch (err) {
        console.error(err);
        toast("Não foi possível desfazer.");
      }
    }
  };
}

/* ---- Limite por categoria ---- */

/**
 * Aviso quando um gasto novo leva a categoria a 80% do limite dela ou além dele.
 * Calculado antes de salvar, com os gastos do período aberto.
 */
function limitWarning(categoryId, amount, date) {
  const cat = catOf(categoryId);
  if (!cat.limit || date < state.cycle.startKey || date > state.cycle.endKey) return null;
  const before = total(state.expenses.filter(e => catOf(e.category).id === cat.id));
  const after = before + amount;
  if (after > cat.limit && before <= cat.limit) return `⚠ ${cat.label} passou do limite de ${money(cat.limit)} no mês.`;
  if (after >= cat.limit * 0.8 && before < cat.limit * 0.8) {
    return `${cat.label}: ${Math.round((after / cat.limit) * 100)}% do limite do mês (${money(after)} de ${money(cat.limit)}).`;
  }
  return null;
}

/* ---- Cartão de crédito ---- */

/** Opções do "Como pagou?": à vista e cada cartão. `selected`: id do cartão do gasto. */
function fillCardPicker(selected = "") {
  $("exp-card").replaceChildren(
    el("option", { value: "" }, "Dinheiro, Pix ou débito"),
    ...state.cards.map(c => el("option", { value: c.id }, `Cartão ${c.name}`))
  );
  $("exp-card").value = state.cards.some(c => c.id === selected) ? selected : "";
  updateCardHint();
}

/** "Entra na fatura que vence 10/11." Com parcelas, a partir dessa fatura. */
function updateCardHint() {
  const card = state.cards.find(c => c.id === $("exp-card").value);
  const date = $("exp-date").value;
  if (!card || !date) return void ($("card-hint").textContent = "");
  const inv = invoiceFor(card, date);
  const parcels = Number($("exp-parcels").value) || 1;
  $("card-hint").textContent = `${parcels > 1 ? "A 1ª parcela entra" : "Entra"} na fatura que fecha ${shortDate(fromKey(inv.closeKey))} e vence ${shortDate(fromKey(inv.dueKey))}.`;
}

$("exp-card").addEventListener("change", updateCardHint);
$("exp-date").addEventListener("change", updateCardHint);
$("exp-parcels").addEventListener("change", updateCardHint);

/* ---- Parcelas ---- */

function buildParcelPicker() {
  $("exp-parcels").replaceChildren(
    el("option", { value: "1" }, "Não, à vista"),
    ...Array.from({ length: 23 }, (_, i) => el("option", { value: String(i + 2) }, `${i + 2}x`))
  );
}

/** "3x de R$ 200,00, de 28/09 a 28/11"; o valor digitado passa a ser o total da compra. */
function updateParcelHint() {
  const n = Number($("exp-parcels").value) || 1;
  const parcelled = n > 1 && !$("parcel-field").classList.contains("hidden");
  $("exp-date-label").textContent = parcelled ? "Data da 1ª parcela" : "Data";
  if (!parcelled) return void ($("parcel-hint").textContent = "");
  const amount = centsFrom($("exp-amount").value) / 100;
  $("parcel-hint").textContent = amount
    ? `${n}x de ${money(Math.floor((amount * 100) / n) / 100)}, uma por mês. O valor digitado é o total da compra.`
    : "Digite o valor total da compra; o app divide nas parcelas.";
}

$("exp-parcels").addEventListener("change", updateParcelHint);

/* ---- Dividir o gasto com alguém ---- */

const split = { payer: "me", mode: "half" };

function pressSeg(segId, attr, value) {
  for (const btn of $(segId).children) btn.setAttribute("aria-pressed", String(btn.dataset[attr] === value));
}

/**
 * Valores da divisão a partir do que está na tela. O valor digitado é o total da conta;
 * na metade, os centavos que sobram ficam com quem registra.
 */
function splitValues() {
  const total = reaisIn($("exp-amount"));
  const other = split.mode === "half" ? Math.floor((total * 100) / 2) / 100 : reaisIn($("split-other"));
  return {
    total, other, mine: Math.round((total - other) * 100) / 100,
    name: $("split-with").value.trim(), email: $("split-email").value.trim().toLowerCase()
  };
}

function updateSplitUI() {
  const on = $("split-on").checked && state.sheetKind === "gasto";
  $("split-box").classList.toggle("hidden", !on);
  // Dividir e parcelar ao mesmo tempo não é suportado: com divisão, a compra é à vista.
  if (on) $("exp-parcels").value = "1";
  $("parcel-field").classList.toggle("hidden", on || state.sheetKind !== "gasto" || Boolean($("exp-id").value));
  $("exp-amount-label").textContent = on ? "Valor total da conta" : "Valor";
  if (!on) return;

  const { total, other, mine, name } = splitValues();
  const who = name || "a outra pessoa";
  $("split-payer").children[1].textContent = name ? `${name} pagou` : "A outra pessoa";
  $("split-other-field").classList.toggle("hidden", split.mode !== "custom");
  $("split-other-label").textContent = `Parte de ${who}`;
  $("split-preview").textContent = !total ? "Digite o valor total da conta."
    : mine <= 0 || other <= 0 ? "As duas partes precisam ser maiores que zero."
    : `Sua parte: ${money(mine)} (entra nos seus gastos). ` +
      (split.payer === "me" ? `${who.charAt(0).toUpperCase()}${who.slice(1)} te deve ${money(other)}.` : `Você deve ${money(mine)} para ${who}.`);
}

for (const btn of $("split-payer").children) {
  btn.addEventListener("click", () => { split.payer = btn.dataset.payer; pressSeg("split-payer", "payer", split.payer); updateSplitUI(); });
}
for (const btn of $("split-mode").children) {
  btn.addEventListener("click", () => { split.mode = btn.dataset.mode; pressSeg("split-mode", "mode", split.mode); updateSplitUI(); });
}
$("split-on").addEventListener("change", updateSplitUI);
$("split-with").addEventListener("input", updateSplitUI);
moneyMask($("split-other"), updateSplitUI);

/** Aviso depois de lançar um gasto dividido. */
const splitCreated = d => `${money(d.amount)} seus · ` +
  (d.split.paidBy === "me" ? `${d.split.with} te deve ${money(d.split.other)}` : `você deve ${money(d.amount)} para ${d.split.with}`) +
  (d.split.email ? ` · convite enviado` : "");

/** Preenche a divisão ao abrir a sheet: vazia num gasto novo, a salva ao editar. */
function fillSplit(entry) {
  const s = entry?.split;
  $("split-on").checked = Boolean(s);
  $("split-with").value = s?.with || "";
  $("split-email").value = s?.email || "";
  // Cópia de um convite aceito: quem manda o convite é a outra pessoa.
  $("split-email-field").classList.toggle("hidden", Boolean(s?.share));
  split.payer = s?.paidBy || "me";
  split.mode = s && s.other !== Math.floor((s.total * 100) / 2) / 100 ? "custom" : "half";
  $("split-other").value = s ? money(s.other) : "";
  pressSeg("split-payer", "payer", split.payer);
  pressSeg("split-mode", "mode", split.mode);
  // Nomes de quem já dividiu algum gasto, para completar ao digitar.
  const names = [...new Set(state.recent.map(e => e.split?.with).filter(Boolean))];
  $("split-names").replaceChildren(...names.map(n => el("option", { value: n })));
  updateSplitUI();
}

/* ---- Meta ao guardar ---- */

function fillGoalPicker(selected = "") {
  $("exp-goal").replaceChildren(
    el("option", { value: "" }, "Sem meta"),
    ...state.goals.map(g => el("option", { value: g.id }, g.name))
  );
  $("exp-goal").value = state.goals.some(g => g.id === selected) ? selected : "";
}

for (const btn of $("kind-seg").children) {
  btn.addEventListener("click", () => setSheetKind(btn.dataset.kind));
}

/** entry: lançamento a editar (com .kind), ou null para um novo do tipo `kind`. */
function openSheet(entry, kind = "gasto") {
  const editing = Boolean(entry);
  state.editing = entry;
  $("exp-parcels").value = "1";
  fillGoalPicker(editing ? entry.goal : "");
  $("exp-delete-group").classList.toggle("hidden", !(editing && entry.group));
  $("exp-id").value = editing ? entry.id : "";
  // Num gasto dividido, o campo mostra o total da conta; a parte da pessoa é calculada.
  $("exp-amount").value = editing ? money(entry.split?.total || entry.amount) : "";
  $("exp-hours-hint").textContent = editing ? hoursLabel(entry.amount) : "";
  fillSplit(editing && entry.kind === "gasto" ? entry : null);
  $("exp-desc").value = editing ? (entry.description || "") : "";
  $("exp-date").value = editing ? entry.date : defaultDateForCycle();
  fillCardPicker(editing && entry.kind === "gasto" ? entry.card : "");
  $("exp-delete").classList.toggle("hidden", !editing);
  $("exp-error").classList.add("hidden");
  // Um lançamento existente não muda de tipo (cada tipo mora numa coleção), e "tirar"
  // só se abre pelo card do guardado; nos dois casos o seletor de tipo some.
  $("kind-seg").classList.toggle("hidden", editing || kind === "tirei");
  setSheetKind(editing ? entry.kind : kind, editing);
  $("exp-cat").value = editing && entry.kind === "gasto" ? catOf(entry.category).label : "";
  renderCategoryChips();

  $("sheet-backdrop").classList.remove("hidden");
  $("sheet").classList.remove("hidden");
  if (!editing) setTimeout(() => $("exp-amount").focus(), 220);
}

/** Hoje, quando hoje pertence ao ciclo aberto; senão o primeiro dia do ciclo. */
function defaultDateForCycle() {
  const key = todayKey();
  return key >= state.cycle.startKey && key <= state.cycle.endKey ? key : state.cycle.startKey;
}

function closeSheet() {
  $("sheet").classList.add("hidden");
  $("sheet-backdrop").classList.add("hidden");
  $("expense-form").reset();
}

$("btn-add").addEventListener("click", () => openSheet(null));
$("sv-add").addEventListener("click", () => openSheet(null, "guardei"));
$("sv-take").addEventListener("click", () => openSheet(null, "tirei"));
$("exp-cancel").addEventListener("click", closeSheet);
$("sheet-backdrop").addEventListener("click", closeSheet);

$("expense-form").addEventListener("submit", async e => {
  e.preventDefault();
  const amount = centsFrom($("exp-amount").value) / 100;
  const date = $("exp-date").value;
  const err = $("exp-error");

  const kind = SHEET_KINDS[state.sheetKind];
  const isExpense = state.sheetKind === "gasto";
  const isSaving = state.sheetKind === "guardei" || state.sheetKind === "tirei";
  const parcels = isExpense ? Number($("exp-parcels").value) || 1 : 1;
  const categoryName = $("exp-cat").value.trim();
  const data = {
    amount,
    date,
    description: $("exp-desc").value.trim()
  };
  if (isSaving) data.goal = $("exp-goal").value;
  if (isExpense) data.card = $("exp-card").value;

  const fail = msg => { err.textContent = msg; err.classList.remove("hidden"); };
  // Conferido antes de criar a categoria, para não sobrar categoria de um gasto que não salvou.
  if (amount <= 0) return fail("Valor precisa ser maior que zero.");
  if (isExpense && !slugify(categoryName)) return fail("Escolha ou crie uma categoria.");

  // Gasto dividido: o valor digitado é o total; o gasto registra só a sua parte.
  const splitting = isExpense && $("split-on").checked;
  if (splitting) {
    const s = splitValues();
    if (!s.name) return fail("Com quem você dividiu?");
    if (s.other <= 0 || s.mine <= 0) return fail("As duas partes precisam ser maiores que zero.");
    data.amount = s.mine;
    // Ao editar, uma conta já acertada continua acertada.
    if (s.email && !EMAIL_RE.test(s.email)) return fail("E-mail da outra pessoa inválido.");
    data.split = {
      with: s.name, other: s.other, paidBy: split.payer, open: state.editing?.split?.open ?? true,
      email: s.email, share: state.editing?.split?.share
    };
  }

  const id = $("exp-id").value;
  const btn = $("exp-save");
  btn.disabled = true;
  try {
    await withAuthRetry(async () => {
      if (isExpense) data.category = await ensureCategory(categoryName);
      if (id) {
        await kind.save(id, data, state.editing);
        toast(kind.updated + offlineNote());
      } else if (parcels > 1) {
        const { group, part } = await createInstallments(data, parcels);
        const warning = limitWarning(data.category, part, date);
        toast((warning || `${parcels}x de ${money(part)} lançadas`) + offlineNote(), undoAction(() => removeInstallments(group)));
        refreshRecent();
      } else {
        const warning = isExpense ? limitWarning(data.category, data.amount, date) : null;
        const created = await kind.create(data);
        if (isExpense) state.recent.unshift(created);
        toast((warning || (splitting ? splitCreated(data) : kind.created(data.amount))) + offlineNote(), undoAction(() => kind.remove(created.id, created), created.id));
      }
    });
    closeSheet();
    // O guardado é de todos os períodos; só gasto e recebimento levam a tela ao período da data.
    if (state.sheetKind === "gasto" || state.sheetKind === "recebi") jumpToCycleOf(date);
  } catch (e2) {
    err.textContent = saveErrorMessage(e2);
    err.classList.remove("hidden");
    if (e2?.code) console.error(e2);
  } finally {
    btn.disabled = false;
  }
});

$("exp-delete").addEventListener("click", async () => {
  const id = $("exp-id").value;
  const kind = SHEET_KINDS[state.sheetKind];
  if (!id || !confirm(kind.confirm)) return;
  try {
    await kind.remove(id, state.editing);
    closeSheet();
    toast(kind.removed + offlineNote());
  } catch (e) {
    console.error(e);
    toast("Não foi possível excluir.");
  }
});

$("exp-delete-group").addEventListener("click", async () => {
  const entry = state.editing;
  if (!entry?.group) return;
  if (!confirm(`Excluir as ${entry.installments || "todas as"} parcelas desta compra, de todos os meses?`)) return;
  try {
    const removed = await removeInstallments(entry.group);
    closeSheet();
    refreshRecent();
    toast(`${removed} parcela${removed === 1 ? "" : "s"} excluída${removed === 1 ? "" : "s"}.`);
  } catch (e) {
    console.error(e);
    toast("Não foi possível excluir.");
  }
});

/** Se o lançamento caiu fora do ciclo aberto, muda a tela para o ciclo dele. */
function jumpToCycleOf(dateKey) {
  if (dateKey >= state.cycle.startKey && dateKey <= state.cycle.endKey) return;
  goToCycle(cycleOf(fromKey(dateKey)));
}

document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if (isInstallOpen()) closeInstall();
  else if (isPanelOpen()) closePanel();
  else if (!$("sheet").classList.contains("hidden")) closeSheet();
  else if (!$("plan-sheet").classList.contains("hidden")) closePlan();
  else if (!$("chat-screen").classList.contains("hidden")) $("chat-close").click();
});

/* ==================== Plano: renda, meta e ciclo ==================== */

/** Dias 1 a 28: acima disso o ciclo sumiria em fevereiro. */
function buildDayPicker() {
  const select = $("plan-day");
  select.innerHTML = "";
  for (let d = 1; d <= 28; d++) {
    const opt = document.createElement("option");
    opt.value = String(d);
    opt.textContent = `dia ${d}`;
    select.appendChild(opt);
  }
}

function fillPlanForm(s) {
  $("plan-income").value = s.income ? money(s.income) : "";
  $("plan-limit").value = money(s.limit);
  $("plan-rate").value = s.hourlyRate ? money(s.hourlyRate) : "";
  $("plan-weekly").value = String(s.weeklyHours);
  $("plan-show-hours").checked = s.showHours;
  $("plan-tax").value = s.taxRate ? String(s.taxRate).replace(".", ",") : "";
  $("plan-day").value = String(s.cycleStartDay);
  state.rateMode = s.rateMode;
  setPlanType(s.incomeType);
}

/** Percentual digitado ("6", "6,5"); vazio = 0; fora de 0 a 50 = NaN. */
function taxIn() {
  const text = $("plan-tax").value.trim().replace(",", ".");
  if (!text) return 0;
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 && n <= 50 ? n : NaN;
}

$("plan-tax").addEventListener("input", () => previewPlan());

function openPlan() {
  fillPlanForm(settings);
  $("plan-error").classList.add("hidden");
  $("plan-backdrop").classList.remove("hidden");
  $("plan-sheet").classList.remove("hidden");
}

function closePlan() {
  $("plan-sheet").classList.add("hidden");
  $("plan-backdrop").classList.add("hidden");
}

/** Salário fixo pede o valor e o dia do pagamento; renda variável só o dia em que o mês começa. */
function setPlanType(type) {
  state.planType = type;
  const fixed = type === "fixo";
  for (const btn of $("plan-type").children) btn.setAttribute("aria-pressed", String(btn.dataset.type === type));
  $("plan-income-field").classList.toggle("hidden", !fixed);
  $("plan-day-label").textContent = fixed ? "Que dia o salário cai?" : "Que dia seu mês começa?";
  $("plan-day-hint").textContent = fixed
    ? "Seu mês no app começa nesse dia e vai até a véspera do próximo pagamento."
    : "Cada valor que entrar você lança em + → Recebi.";
  updateRateArea();
}

for (const btn of $("plan-type").children) {
  btn.addEventListener("click", () => setPlanType(btn.dataset.type));
}

/* ---- Valor da hora: calculado pelo salário (CLT), digitado (PJ) ou opcional (renda variável) ---- */

const weeklyIn = () => Number($("plan-weekly").value) || 0;
/** O valor da hora é digitado? No salário fixo só se a pessoa pediu; na renda variável, sempre. */
const rateTyped = () => state.planType !== "fixo" || state.rateMode === "manual";

/** Valor da hora que o formulário produz agora (0 = sem valor, as horas não aparecem). */
function formRate() {
  if (!$("plan-show-hours").checked) return 0;
  return rateTyped() ? reaisIn($("plan-rate")) : rateFromSalary(reaisIn($("plan-income")), weeklyIn());
}

/** Mostra só os campos de hora que valem para o tipo de renda e o modo escolhidos. */
function updateRateArea() {
  const fixed = state.planType === "fixo";
  const typed = rateTyped();
  const show = $("plan-show-hours").checked;
  const rate = formRate();

  $("plan-rate-area").classList.toggle("hidden", !show);
  $("plan-weekly-field").classList.toggle("hidden", typed);
  $("plan-rate-field").classList.toggle("hidden", !typed);
  $("plan-rate-label").textContent = fixed ? "Quanto você ganha por hora?" : "Quanto você cobra por hora? (se souber)";
  $("plan-rate-toggle").classList.toggle("hidden", !fixed);
  $("plan-rate-toggle").textContent = typed ? "Calcular pelo meu salário" : "Eu sei quanto ganho por hora";

  const per100 = h => h < 1 ? `${Math.round(h * 60)}min` : `${(Math.round(h * 10) / 10).toLocaleString("pt-BR")}h`;
  $("plan-rate-hint").innerHTML =
    typed && rate > 0 ? `Gastar R$ 100 = ${per100(100 / rate)} do seu trabalho.` :
    typed && !fixed ? "Sem valor, o app só não mostra os gastos em horas." :
    typed ? "Digite o valor da sua hora." :
    rate > 0 ? `Sua hora vale <strong>${money(rate)}</strong> (salário ÷ ${weeklyIn() * 5}h no mês).` :
    "Preencha o salário e as horas por semana.";
  previewPlan();
}

$("plan-show-hours").addEventListener("change", updateRateArea);
$("plan-rate-toggle").addEventListener("click", () => {
  state.rateMode = state.rateMode === "manual" ? "auto" : "manual";
  updateRateArea();
});
$("plan-weekly").addEventListener("input", () => {
  $("plan-weekly").value = $("plan-weekly").value.replace(/\D/g, "").slice(0, 3);
  updateRateArea();
});

/** Traduz os números do formulário em frases: quanto sobra e o que o limite significa. */
function previewPlan() {
  const fixed = state.planType === "fixo";
  const income = reaisIn($("plan-income"));
  const limit = reaisIn($("plan-limit"));
  const rate = formRate();
  const day = Number($("plan-day").value);
  const tax = taxIn() || 0;
  const taxLabel = `${String(tax).replace(".", ",")}%`;
  // Mesma conta do resumo (planFor): o imposto sai do que entra antes da sobra.
  const taxValue = fixed ? Math.round(income * tax) / 100 : 0;
  const lines = [];

  if (fixed && limit > income) {
    lines.push("O limite não pode passar do que você recebe.");
  } else if (fixed && income > 0) {
    const left = income - taxValue - limit;
    lines.push(left >= 0
      ? `Sobra para guardar: <strong>${money(left)}</strong> por mês (${Math.round((left / income) * 100)}% do salário).`
      : `Com os impostos, o limite passa em ${money(-left)} do que você recebe: não sobra nada para guardar.`);
  } else if (!fixed && limit > 0) {
    lines.push(`Tudo o que entrar acima de <strong>${money(limit)}</strong> no mês${tax ? ", tirando os impostos," : ""} sobra para guardar.`);
  }
  if (rate > 0 && limit > 0) lines.push(`Gastar o limite todo custa ${Math.round(limit / rate)}h do seu trabalho.`);
  if (tax > 0) {
    lines.push(fixed && income > 0
      ? `Para impostos: ${money(taxValue)} por mês (${taxLabel}), já tirados da sobra.`
      : `${taxLabel} de cada recebimento fica separado para impostos.`);
  }
  lines.push(day === 1
    ? "Seu mês no app: do dia 1 ao último dia do mês."
    : `Seu mês no app: do dia ${day} ao dia ${day - 1} do mês seguinte.`);

  $("plan-preview").innerHTML = lines.join("<br>");
}

// O valor da hora automático depende do salário, então mudar o salário também atualiza a área de horas.
moneyMask($("plan-income"), updateRateArea);
moneyMask($("plan-rate"), updateRateArea);
moneyMask($("plan-limit"), previewPlan);
$("plan-day").addEventListener("change", previewPlan);

$("btn-plan").addEventListener("click", openPlan);
$("plan-cancel").addEventListener("click", closePlan);
$("plan-backdrop").addEventListener("click", closePlan);

$("plan-reset").addEventListener("click", () => fillPlanForm(DEFAULT_SETTINGS));

$("plan-form").addEventListener("submit", async e => {
  e.preventDefault();
  const err = $("plan-error");
  const fixed = state.planType === "fixo";
  const income = reaisIn($("plan-income"));
  const showHours = $("plan-show-hours").checked;
  const patch = {
    incomeType: state.planType,
    // Na renda variável o salário não conta, mas fica guardado para quem voltar ao fixo.
    income: fixed ? income : settings.income,
    limit: reaisIn($("plan-limit")),
    rateMode: state.rateMode,
    weeklyHours: weeklyIn() || settings.weeklyHours,
    hourlyRate: reaisIn($("plan-rate")),
    showHours,
    taxRate: taxIn(),
    cycleStartDay: Number($("plan-day").value)
  };

  const problem =
    Number.isNaN(patch.taxRate) ? "O percentual de impostos precisa ficar entre 0 e 50." :
    fixed && income <= 0 ? "Informe quanto você recebe por mês." :
    patch.limit <= 0 ? "Informe quanto quer gastar, no máximo, por mês." :
    fixed && patch.limit > income ? "O limite não pode passar do que você recebe." :
    showHours && fixed && !rateTyped() && (weeklyIn() < 1 || weeklyIn() > 100)
      ? "Informe quantas horas você trabalha por semana (de 1 a 100)." :
    showHours && fixed && rateTyped() && patch.hourlyRate <= 0 ? "Informe quanto você ganha por hora." :
    null;
  if (problem) {
    err.textContent = problem;
    return err.classList.remove("hidden");
  }
  err.classList.add("hidden");

  const btn = $("plan-save");
  btn.disabled = true;
  try {
    const dayChanged = patch.cycleStartDay !== settings.cycleStartDay;
    await withAuthRetry(() => saveSettings(patch));
    closePlan();
    toast("Pronto, salvo.");
    // Mudar o dia de início redesenha todos os períodos.
    if (dayChanged) goToCycle(cycleOf(new Date()));
    else render();
  } catch (e2) {
    console.error(e2);
    err.textContent = saveErrorMessage(e2);
    err.classList.remove("hidden");
  } finally {
    btn.disabled = false;
  }
});

/* ==================== Início ==================== */

initTheme();
// A trava vem antes de tudo aparecer (a última tela guardada inclusive). "Entrar com
// e-mail e senha" sai da conta, o que apaga os dados deste aparelho.
initLock(confirmLogout);
syncChatButton();
buildDayPicker();
buildParcelPicker();
initChat();
initInstall();
initSheetDrag();
$("plan-install").addEventListener("click", () => { closePlan(); openInstall(); });
$("sv-goals-link").addEventListener("click", () => openGoals(state.goals, state.savings));
$("tx-filter").addEventListener("click", () => {
  state.filterCat = null;
  renderCategories();
  renderList();
});

// O chat lança e edita gastos: se mexer em outro ciclo, a tela acompanha.
setExpenseChangeHandler(dateKey => {
  if (dateKey < state.cycle.startKey || dateKey > state.cycle.endKey) {
    goToCycle(cycleOf(fromKey(dateKey)));
  }
});

// O chat também pode mudar o plano; aí os ciclos são redesenhados.
setPlanChangeHandler(() => goToCycle(cycleOf(new Date())));

// Abrir rápido: a última tela aparece já, antes de o login ser conferido. Fica no fim
// do arquivo porque desenhar a tela usa constantes definidas ao longo dele; o login
// (onAuthStateChanged) só responde depois que este módulo termina de rodar.
if (!holdActionScreen) showSnapshot();

/* ---- Atualização do app ---- */

// Quando uma versão nova do service worker assume, a página ainda roda os arquivos
// velhos. Recarrega na hora para a versão nova valer já nesta abertura. Com uma aba
// aberta (algo sendo digitado), oferece o botão em vez de recarregar sozinho.
if ("serviceWorker" in navigator) {
  const hadVersion = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  const reload = () => { if (!reloading) { reloading = true; location.reload(); } };
  const busy = () => [...document.querySelectorAll(".sheet")].some(s => !s.classList.contains("hidden"));

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadVersion) return;   // primeira instalação: a página já é a versão atual
    if (busy()) toast("Versão nova do app disponível.", { label: "Atualizar", run: reload });
    else reload();
  });

  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").then(reg => {
      // O app instalado pode ficar aberto por dias: confere se há versão nova ao voltar para ele.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") reg.update().catch(() => {});
      });
    }).catch(err => console.warn("SW:", err));
  });
}
