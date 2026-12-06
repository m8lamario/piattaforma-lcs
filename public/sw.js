/* Installazione soltanto. Nessuna Cache API: pagine e dati personali restano in rete. */
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", () => {
  // Il listener rende l’app installabile. Senza respondWith il browser usa la rete.
});
