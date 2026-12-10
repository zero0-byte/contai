// Passo a passo para quem está chegando: destaca cada parte da tela principal e explica
// para que serve. Abre sozinho uma vez por conta neste aparelho, logo depois do primeiro
// login; depois só pelo menu ☰ ("Ver o passo a passo").

import { $ } from "./core.js";
import { el } from "./panel.js";

const seenKey = uid => `contai.tour_seen.${uid}`;
const seen = {
  get: uid => { try { return localStorage.getItem(seenKey(uid)) === "1"; } catch { return true; } },
  set: uid => { try { if (uid) localStorage.setItem(seenKey(uid), "1"); } catch {} }
};

/**
 * Passos na ordem. `target`: seletor do que fica em destaque (sem ele, o cartão aparece
 * no meio da tela). `when`: o passo só entra se a condição valer na hora de abrir.
 */
const STEPS = [
  {
    icon: "👋",
    title: "Bem-vindo ao Cont.Ai!",
    text: "Em poucos passos você vê onde fica cada coisa. Dá para pular agora e rever quando quiser pelo menu ☰."
  },
  {
    target: "#btn-plan",
    title: "🎯 Comece pelo seu dinheiro",
    text: "Conte quanto recebe, que dia o salário cai e quanto quer gastar no máximo por mês. " +
      "O seu mês passa a ir de um pagamento até o outro. Renda que varia (bicos, freelas) também funciona."
  },
  {
    target: ".card.summary",
    title: "Como está o mês",
    text: "Quanto você já gastou, quanto ainda pode gastar e quanto dá por dia até o próximo pagamento. " +
      "A barra enche conforme você chega perto do limite, e embaixo aparece quanto vai sobrar."
  },
  {
    target: "#btn-add",
    title: "Lance um gasto",
    text: "Toque no + para lançar o que gastou, recebeu ou guardou. Ali você também marca compra parcelada " +
      "e conta dividida com alguém (só a sua parte entra no seu gasto)."
  },
  {
    target: ".cycle-nav",
    title: "Meses anteriores",
    text: "Use as setas ‹ e › para ver outros períodos. Tudo o que você lançou fica guardado. " +
      "A barrinha mostra quanto do período já passou, e o botão Hoje traz você de volta."
  },
  {
    target: ".card.savings",
    title: "🐷 Guardado e metas",
    text: "Registre o que você guarda e o que tira. Quando você tira dinheiro do guardado, o card mostra quanto saiu no período. " +
      "Crie metas (viagem, reserva) e veja quanto falta para cada uma."
  },
  {
    target: "#cat-card",
    title: "Por categoria",
    text: "O gráfico mostra para onde vai o dinheiro no período: cada fatia é uma categoria, com a porcentagem ao lado. " +
      "Ao lado de cada categoria, ▲ em vermelho quer dizer que você gastou mais que no mês anterior e ▼ em verde, que gastou menos " +
      "(no mês em andamento, comparando até o mesmo dia). " +
      "Toque numa fatia ou categoria para ver só os lançamentos dela. Pelo menu dá para dar um limite por mês a cada categoria."
  },
  {
    target: "#tx-card",
    title: "Seus lançamentos",
    text: "Toque em qualquer lançamento para corrigir o valor, trocar a categoria ou excluir."
  },
  {
    target: "#btn-chat",
    when: () => !$("btn-chat").classList.contains("hidden"),
    title: "💬 Fale com o Claude",
    text: "Escreva do seu jeito, como \"gastei 32 no almoço\" ou \"dá pra chegar no fim do mês assim?\", " +
      "e ele lança e responde por você."
  },
  {
    target: "#btn-menu",
    title: "☰ Mais coisas no menu",
    text: "Gastos fixos (aluguel, assinaturas), buscar lançamentos, contas divididas, colar uma lista de gastos, " +
      "cartões e faturas (se esqueceu de lançar algo, toque na fatura e em \"Ajustar o valor da fatura\" para pôr o valor certo), " +
      "comparar meses, exportar tudo numa planilha do Excel com tabela dinâmica (abre no Numbers e no Google Planilhas), tema claro ou escuro e trava com Face ID. Quer recomeçar do zero? \"Apagar todos os dados\" limpa a conta, pedindo para digitar APAGAR antes. Este passo a passo também fica lá."
  },
  {
    icon: "✅",
    title: "Pronto!",
    text: "Para começar, preencha o seu dinheiro: com o limite definido, o app já mostra quanto você pode gastar por dia.",
    finish: "Preencher meu dinheiro"
  }
];

let steps = [];
let index = 0;
let uid = null;
let nodes = null;
let waitTimer = null;

/** Algo por cima da tela principal (aba aberta, trava, login)? Aí o passo a passo espera. */
function screenBusy() {
  if ($("app-screen").classList.contains("hidden")) return true;
  if (!$("lock-screen").classList.contains("hidden")) return true;
  return [...document.querySelectorAll(".sheet, .screen.chat")].some(s => !s.classList.contains("hidden"));
}

function build() {
  const spot = el("div", { class: "tour-spot" });
  const icon = el("div", { class: "tour-icon" });
  const title = el("h2", { id: "tour-title" });
  const text = el("p", { class: "tour-text" });
  const dots = el("div", { class: "tour-dots", "aria-hidden": "true" });
  const back = el("button", { type: "button", class: "btn ghost small", onclick: () => go(index - 1) }, "Voltar");
  const next = el("button", { type: "button", class: "btn primary small", onclick: () => go(index + 1) }, "Próximo");
  const skip = el("button", { type: "button", class: "btn link small tour-skip", onclick: () => close() }, "Pular");
  const card = el("div", { class: "tour-card", role: "dialog", "aria-modal": "true", "aria-labelledby": "tour-title" },
    el("div", { class: "tour-head" }, dots, skip),
    icon, title, text,
    el("div", { class: "tour-actions" }, back, next));
  const dim = el("div", { class: "tour-dim", onclick: () => go(index + 1) });
  const root = el("div", { class: "tour" }, dim, spot, card);
  document.body.append(root);
  return { root, dim, spot, card, icon, title, text, dots, back, next };
}

function place() {
  if (!nodes) return;
  const step = steps[index];
  const target = step.target && document.querySelector(step.target);
  const { dim, spot, card } = nodes;
  const vw = window.innerWidth, vh = window.innerHeight;

  if (!target) {
    spot.classList.add("none");
    dim.style.clipPath = "";
    card.style.top = `${Math.max(16, (vh - card.offsetHeight) / 2)}px`;
    return;
  }

  const r = target.getBoundingClientRect();
  const pad = 6;
  const top = Math.max(4, r.top - pad), left = Math.max(4, r.left - pad);
  const bottom = Math.min(vh - 4, r.bottom + pad), right = Math.min(vw - 4, r.right + pad);
  spot.classList.remove("none");
  // Retângulo da tela inteira com um buraco no destaque (o caminho volta por dentro).
  dim.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ` +
    `${left}px ${top}px, ${left}px ${bottom}px, ${right}px ${bottom}px, ${right}px ${top}px, ${left}px ${top}px)`;
  Object.assign(spot.style, {
    top: `${top}px`, left: `${left}px`, width: `${right - left}px`, height: `${bottom - top}px`
  });

  // O cartão vai abaixo do destaque se couber; senão, acima; senão, no pé da tela.
  const h = card.offsetHeight, gap = 12;
  let y;
  if (bottom + gap + h <= vh - 12) y = bottom + gap;
  else if (top - gap - h >= 12) y = top - gap - h;
  else y = vh - h - 12;
  card.style.top = `${Math.max(12, y)}px`;
}

function go(to) {
  if (to < 0) return;
  if (to >= steps.length) return close(steps[steps.length - 1].finish);
  index = to;
  const step = steps[index];
  const { icon, title, text, dots, back, next } = nodes;

  icon.textContent = step.icon || "";
  icon.classList.toggle("hidden", !step.icon);
  title.textContent = step.title;
  text.textContent = step.text;
  back.classList.toggle("invisible", index === 0);
  next.textContent = step.finish || (index === steps.length - 1 ? "Começar" : "Próximo");
  dots.replaceChildren(...steps.map((_, i) => el("i", { class: i === index ? "on" : "" })));

  const target = step.target && document.querySelector(step.target);
  // Destaques no meio da lista rolam até aparecer; os fixos (topo e botão +) já estão na tela.
  if (target && !target.closest(".topbar") && target.id !== "btn-add") {
    target.scrollIntoView({ block: "center", behavior: "instant" });
  } else if (!target) {
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  requestAnimationFrame(place);
  next.focus({ preventScroll: true });
}

function onKey(e) {
  if (e.key === "Escape") close();
  else if (e.key === "ArrowRight") go(index + 1);
  else if (e.key === "ArrowLeft") go(index - 1);
}

function teardown() {
  if (!nodes) return;
  nodes.root.remove();
  nodes = null;
  window.removeEventListener("resize", place);
  window.removeEventListener("scroll", place, true);
  document.removeEventListener("keydown", onKey);
}

function close(finished = false) {
  if (!nodes) return;
  seen.set(uid);
  teardown();
  window.scrollTo({ top: 0, behavior: "instant" });
  if (finished) $("btn-plan").click();
}

/** Abre o passo a passo do começo. `userId`: conta que fica marcada como já tendo visto. */
export function startTour(userId) {
  clearTimeout(waitTimer);
  teardown();
  uid = userId;
  steps = STEPS.filter(s => !s.when || s.when());
  index = 0;
  nodes = build();
  window.addEventListener("resize", place);
  window.addEventListener("scroll", place, true);
  document.addEventListener("keydown", onKey);
  go(0);
}

/**
 * Primeira entrada desta conta neste aparelho: abre o passo a passo assim que a tela
 * principal estiver livre (sem a trava, o "como instalar" ou outra aba por cima).
 */
export function maybeStartTour(userId) {
  clearTimeout(waitTimer);
  if (!userId || seen.get(userId)) return;
  const tryStart = () => {
    if (seen.get(userId)) return;
    if (screenBusy()) waitTimer = setTimeout(tryStart, 700);
    else startTour(userId);
  };
  waitTimer = setTimeout(tryStart, 800);
}

/** Saiu da conta: não abre o passo a passo por cima da tela de login. */
export function cancelTour() {
  clearTimeout(waitTimer);
  teardown();
}
