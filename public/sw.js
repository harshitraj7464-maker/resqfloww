// RESQFLOW Service Worker (Push Notification Readiness)
// To enable background Web Push in production:
// 1. Configure VITE_VAPID_PUBLIC_KEY in .env / public/config.js
// 2. Send Web Push payloads from a Supabase Edge Function using your VAPID private key.

self.addEventListener("push", (event) => {
  const data = event.data ? event.data.json() : {};
  const title = data.title || "RESQFLOW Emergency Alert";
  const options = {
    body: data.body || "A nearby SOS emergency requires your response.",
    tag: data.emergencyId || "resqflow-sos",
    requireInteraction: true,
    data: { url: data.url || "/volunteer" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = event.notification.data?.url || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) return client.focus();
      }
      return self.clients.openWindow(target);
    })
  );
});
