// Shows the bots' notifications while the app is closed. It deliberately has no fetch handler: the app
// always loads from the network, so this can never keep an old version on screen.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* shown with the defaults */ }
  e.waitUntil(self.registration.showNotification(m.title || "Overwatch", { body: m.body || "", tag: m.tag, icon: "/icon-192-v10.png", badge: "/icon-192-v10.png" }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (!open) return self.clients.openWindow("/?open=bots");
    open.postMessage({ open: "bots" });
    return open.focus();
  })());
});
