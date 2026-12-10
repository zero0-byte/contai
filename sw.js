// Cont.Ai — service worker
// Shell em cache-first; Firebase e demais rede sempre online (o Firestore
// tem seu próprio cache offline via IndexedDB).

const VERSION = "v44";
const SHELL_CACHE = `contai-shell-${VERSION}`;

const SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./core.js",
  "./chat.js",
  "./install.js",
  "./sheets.js",
  "./panel.js",
  "./bulk.js",
  "./recurring.js",
  "./catmanager.js",
  "./goals.js",
  "./history.js",
  "./export.js",
  "./exportdata.js",
  "./xlsx.js",
  "./search.js",
  "./splits.js",
  "./cards.js",
  "./billing.js",
  "./compare.js",
  "./savings.js",
  "./import.js",
  "./statement.js",
  "./reminders.js",
  "./alerts.js",
  "./theme-boot.js",
  "./theme.js",
  "./lock.js",
  "./tour.js",
  "./reset.js",
  "./tour.css",
  "./manifest.webmanifest",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== SHELL_CACHE).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Funções do servidor (/api/...) sempre vão à rede.
  if (url.origin === self.location.origin && url.pathname.startsWith("/api/")) return;

  // Nada de Firebase/Google passa pelo cache do SW.
  if (url.hostname.endsWith("googleapis.com") ||
      url.hostname.endsWith("firebaseio.com") ||
      url.hostname.endsWith("firebaseapp.com")) return;

  // SDK do Firebase (gstatic): stale-while-revalidate para abrir offline.
  if (url.hostname === "www.gstatic.com") {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }

  // Navegação: a página guardada, na hora. Esperar a rede primeiro deixava o app lento
  // para abrir com sinal fraco. Não fica desatualizada: o index.html faz parte do shell
  // desta versão, e uma versão nova do SW traz o novo e recarrega a página (app.js).
  // Vale também para os links dos e-mails (/?mode=...): a página é a mesma.
  if (request.mode === "navigate") {
    event.respondWith(
      caches.match("./index.html").then(hit => hit || fetch(request))
    );
    return;
  }

  // Mesma origem: cache primeiro.
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then(hit => hit || staleWhileRevalidate(request))
    );
  }
});

async function staleWhileRevalidate(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then(response => {
      if (response && response.status === 200) cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached);
  return cached || network;
}

/* ---- Lembretes (notificações da função agendada reminders.mjs) ---- */

self.addEventListener("push", event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: event.data?.text() }; }
  event.waitUntil(self.registration.showNotification(data.title || "Cont.Ai", {
    body: data.body || "",
    tag: data.tag ? `${data.tag}-${data.day || ""}` : undefined,
    icon: "./icons/icon-192.png",
    badge: "./icons/icon-192.png",
    data: { url: data.url || "./" }
  }));
});

// Tocar na notificação abre o app (ou traz para a frente, se já estiver aberto).
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "./", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
      const open = list.find(c => c.url.startsWith(self.location.origin));
      return open ? open.focus() : self.clients.openWindow(target);
    })
  );
});
