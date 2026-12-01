// Service worker Qowwamoon: mendukung instalasi aplikasi (PWA) & notifikasi otomatis HP.
// Tidak menyimpan cache halaman agar pembaruan web selalu langsung tampil.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const data = event.notification.data || {};
  const targetSection = data.section || 'beranda';
  const targetUrl = data.url || ('/?sec=' + encodeURIComponent(targetSection));

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({ type: 'NAVIGATE_SECTION', section: targetSection });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
