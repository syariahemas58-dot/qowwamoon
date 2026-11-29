// Service worker minimal: hanya agar web bisa dipasang sebagai aplikasi.
// Tidak menyimpan cache apa pun, jadi web selalu menampilkan versi terbaru.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
