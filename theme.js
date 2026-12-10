// Tema claro ou escuro. "Automático" segue o celular (CSS prefers-color-scheme);
// "Claro" e "Escuro" fixam o tema neste aparelho (data-theme no <html>).

const KEY = "contai.theme";
const MODES = ["auto", "light", "dark"];
export const THEME_LABELS = { auto: "Automático (igual ao celular)", light: "Claro", dark: "Escuro" };

export function currentTheme() {
  try { return MODES.includes(localStorage.getItem(KEY)) ? localStorage.getItem(KEY) : "auto"; } catch { return "auto"; }
}

/** Cor da barra do navegador/sistema acompanha o fundo do tema em uso. */
function syncThemeColor() {
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg || "#0b0f14");
}

export function applyTheme(mode) {
  const root = document.documentElement;
  if (mode === "auto") delete root.dataset.theme;
  else root.dataset.theme = mode;
  try {
    if (mode === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, mode);
  } catch {}
  syncThemeColor();
}

/** Passa para o próximo tema (Automático → Claro → Escuro) e devolve o nome dele. */
export function cycleTheme() {
  const next = MODES[(MODES.indexOf(currentTheme()) + 1) % MODES.length];
  applyTheme(next);
  return THEME_LABELS[next];
}

export function initTheme() {
  syncThemeColor();
  window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", syncThemeColor);
}
