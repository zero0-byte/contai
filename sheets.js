// Arrastar uma sheet para baixo fecha a sheet.
// Cada sheet vem logo depois do seu backdrop no HTML, e tocar no backdrop já fecha;
// então fechar por arrasto é só "tocar" nele no fim do gesto.
//
// No toque, o arrasto começa na barrinha ou no título a qualquer momento, e no resto da
// sheet quando ela já está no topo e o dedo desce (como nas sheets nativas). Usa eventos
// de toque com preventDefault: com pointer events o navegador toma o gesto para rolar
// (pointercancel) e o arrasto morria no meio, o que exigia várias tentativas.
// No mouse, só a barrinha e o título arrastam.

const CLOSE_FRACTION = 0.25;  // arrastou mais de 25% da altura: fecha
const FLICK_SPEED = 0.4;      // px/ms: um puxão rápido também fecha
const SLOP = 8;               // px antes de decidir entre arrastar e rolar
const SETTLE_MS = 220;
const HANDLE = ".sheet-grab, .sheet > h2";

/** Algum elemento entre o alvo e a sheet (inclusive) já está rolado para baixo? */
function scrolledAbove(target, sheet) {
  for (let n = target; n && n !== sheet.parentNode; n = n.parentNode) {
    if (n.scrollTop > 0) return true;
    if (n === sheet) break;
  }
  return false;
}

function enableDrag(sheet) {
  const backdrop = sheet.previousElementSibling;
  if (!backdrop?.classList.contains("backdrop")) return;

  let startX = 0, startY = null, lastY = 0, lastT = 0, speed = 0;
  let mode = null;      // null: ainda decidindo · "drag" · "scroll"
  let fromHandle = false;

  const offset = y => Math.max(0, y - startY);

  function begin(x, y, t, target) {
    startX = x;
    startY = lastY = y;
    lastT = t;
    speed = 0;
    fromHandle = !!target.closest?.(HANDLE);
    mode = null;
  }

  function startDrag(y) {
    mode = "drag";
    // No conteúdo, conta a partir de onde o arrasto foi reconhecido, sem pulo.
    if (!fromHandle) startY = lastY = y;
    sheet.style.transition = backdrop.style.transition = "none";
  }

  function move(y, t) {
    speed = (y - lastY) / Math.max(1, t - lastT);
    lastY = y;
    lastT = t;
    const dy = offset(y);
    sheet.style.transform = `translateY(${dy}px)`;
    backdrop.style.opacity = String(Math.max(0, 1 - dy / sheet.offsetHeight));
  }

  function release(y, cancelled) {
    const dragging = mode === "drag";
    const dy = cancelled ? 0 : offset(y);
    startY = null;
    mode = null;
    if (!dragging) return;
    const close = dy > sheet.offsetHeight * CLOSE_FRACTION || (speed > FLICK_SPEED && dy > 24);

    sheet.style.transition = `transform ${SETTLE_MS}ms ease`;
    backdrop.style.transition = `opacity ${SETTLE_MS}ms ease`;
    sheet.style.transform = close ? "translateY(100%)" : "";
    backdrop.style.opacity = close ? "0" : "";
    setTimeout(() => {
      if (close) backdrop.click();
      sheet.style.transition = sheet.style.transform = "";
      backdrop.style.transition = backdrop.style.opacity = "";
    }, SETTLE_MS);
  }

  /* ---- Toque ---- */

  sheet.addEventListener("touchstart", e => {
    if (e.touches.length !== 1) { if (startY !== null) release(lastY, true); return; }
    const p = e.touches[0];
    begin(p.clientX, p.clientY, e.timeStamp, e.target);
  }, { passive: true });

  sheet.addEventListener("touchmove", e => {
    if (startY === null || e.touches.length !== 1) return;
    const p = e.touches[0];
    if (mode === null) {
      const dx = p.clientX - startX, dy = p.clientY - startY;
      if (fromHandle) {
        // Na barrinha/título o gesto é sempre da sheet: nunca rola nada por baixo.
        e.preventDefault();
        if (Math.abs(dy) < SLOP) return;
        startDrag(p.clientY);
      } else {
        if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
        const pullingDown = dy > 0 && dy > Math.abs(dx);
        if (pullingDown && !scrolledAbove(e.target, sheet)) startDrag(p.clientY);
        else { mode = "scroll"; return; }
      }
    }
    if (mode !== "drag") return;
    e.preventDefault();
    move(p.clientY, e.timeStamp);
  }, { passive: false });

  sheet.addEventListener("touchend", e => {
    if (startY === null || e.touches.length) return;
    release(e.changedTouches[0]?.clientY ?? lastY, false);
  });
  sheet.addEventListener("touchcancel", () => { if (startY !== null) release(lastY, true); });

  /* ---- Mouse ---- */

  sheet.addEventListener("pointerdown", e => {
    if (e.pointerType !== "mouse" || e.button !== 0 || !e.target.closest(HANDLE)) return;
    begin(e.clientX, e.clientY, e.timeStamp, e.target);
    try { sheet.setPointerCapture(e.pointerId); } catch {}
    startDrag(e.clientY);
  });
  sheet.addEventListener("pointermove", e => {
    if (e.pointerType === "mouse" && mode === "drag") move(e.clientY, e.timeStamp);
  });
  sheet.addEventListener("pointerup", e => {
    if (e.pointerType === "mouse" && mode === "drag") release(e.clientY, false);
  });
  sheet.addEventListener("pointercancel", e => {
    if (e.pointerType === "mouse" && mode === "drag") release(lastY, true);
  });
}

/** Trava a rolagem da página enquanto houver alguma sheet aberta. */
function lockPageWhileOpen(sheets) {
  const sync = () => document.documentElement.classList.toggle(
    "sheet-open", sheets.some(s => !s.classList.contains("hidden")));
  const obs = new MutationObserver(sync);
  sheets.forEach(s => obs.observe(s, { attributes: true, attributeFilter: ["class"] }));
  sync();
}

export function initSheetDrag() {
  const sheets = [...document.querySelectorAll(".sheet")];
  sheets.forEach(enableDrag);
  lockPageWhileOpen(sheets);
}
