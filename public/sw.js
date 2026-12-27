// Uso sin conexión. scripts/precache.mjs sustituye los dos marcadores al terminar el build.
const CACHE = "__VERSION__";
const FILES = ["__FILES__"];

self.addEventListener("install", (event) => event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))));

self.addEventListener("activate", (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  ),
);

// Página y recursos salen de la misma versión guardada, así nunca se mezclan dos despliegues.
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    caches
      .open(CACHE)
      .then((c) => c.match(request, { ignoreSearch: true }))
      // Los workers leen parámetros de su URL. Una respuesta nueva no arrastra la URL guardada sin ellos.
      .then((hit) => (hit ? new Response(hit.body, { status: hit.status, headers: hit.headers }) : fetch(request))),
  );
});

// El aviso de la sesión lleva a su pantalla: a la app abierta, si la hay.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => (windows[0] ? windows[0].focus() : self.clients.openWindow("/?sesion"))));
});
