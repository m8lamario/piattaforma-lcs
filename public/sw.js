/* Installazione soltanto. Nessuna Cache API: pagine e dati personali restano in rete. */
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

// Niente clients.claim(): prendere la pagina già aperta interrompe il primo
// caricamento di /lega. Il worker controlla solo i caricamenti successivi.

self.addEventListener("fetch", () => {
  // Il listener rende l’app installabile. Senza respondWith il browser usa la rete.
});
