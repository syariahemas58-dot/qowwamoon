// Vercel Serverless Function: /api/push
// Mengirim Push Notification real-time (tembus walau aplikasi ditutup total) via OneSignal REST API.
const crypto = require('crypto');

const ONESIGNAL_APP_ID = '4b1c7087-f447-4a93-8c2f-240d5c231e80';
const FIREBASE_API_KEY = 'AIzaSyDDMrMhED41-9A3UhozBbqe6Ec6X4VrRjQ';
const SITE_URL = 'https://qowwamoon.vercel.app';
const ALLOWED_EMAILS = new Set([
  'ketua@qowwamoon.app',
  'bendahara@qowwamoon.app',
  'pengurus@qowwamoon.app',
  'masul@qowwamoon.app'
]);

function getAuthHeader(apiKey) {
  const k = String(apiKey || '').trim();
  if (!k) return '';
  if (k.startsWith('Key ') || k.startsWith('Basic ')) return k;
  return k.startsWith('os_v2_') ? ('Key ' + k) : ('Basic ' + k);
}

async function verifyFirebaseUser(idToken) {
  if (!idToken) return null;
  const resp = await fetch(
    'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(FIREBASE_API_KEY),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: String(idToken) })
    }
  );
  if (!resp.ok) return null;
  const data = await resp.json();
  const user = data && Array.isArray(data.users) && data.users[0];
  return user && user.email ? user.email.toLowerCase() : null;
}

async function sendOneSignal(apiKey, payload) {
  const resp = await fetch('https://api.onesignal.com/notifications', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Authorization': getAuthHeader(apiKey)
    },
    body: JSON.stringify(payload)
  });
  const data = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, data };
}

function extractOneSignalError(data) {
  if (!data) return 'Respons kosong dari OneSignal.';
  if (Array.isArray(data.errors) && data.errors.length > 0) {
    return data.errors.map(e => (typeof e === 'string' ? e : JSON.stringify(e))).join('; ');
  }
  if (data.errors && typeof data.errors === 'object') {
    return JSON.stringify(data.errors);
  }
  if (!data.id) {
    return 'OneSignal tidak membuat pesan (perangkat belum berstatus Subscribed).';
  }
  return '';
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const apiKey = process.env.ONESIGNAL_REST_API_KEY;

  // Cek kesehatan server: buka https://qowwamoon.vercel.app/api/push di browser
  if (req.method === 'GET') {
    return res.status(200).json({
      ok: true,
      server: 'qowwamoon-push-v2',
      apiKeyConfigured: Boolean(apiKey && String(apiKey).trim().length > 10),
      keyPrefix: apiKey ? String(apiKey).trim().slice(0, 6) + '...' : null,
      appId: ONESIGNAL_APP_ID
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  if (!apiKey) {
    return res.status(503).json({
      ok: false,
      code: 'NO_API_KEY',
      error: 'ONESIGNAL_REST_API_KEY belum dipasang di Vercel Environment Variables.'
    });
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});

  // Mode 1: Tes kirim ke perangkat sendiri
  if (body.selfTest && body.subscriptionId) {
    const delaySec = Math.min(Math.max(Number(body.delaySec) || 10, 5), 30);
    const sendAfterIso = new Date(Date.now() + delaySec * 1000).toISOString();
    const testPayload = {
      app_id: ONESIGNAL_APP_ID,
      include_subscription_ids: [String(body.subscriptionId)],
      headings: { en: '🔔 Tes Push Server QOWWAMOON' },
      contents: { en: 'Alhamdulillah! Notifikasi berhasil masuk walau aplikasi ditutup.' },
      url: SITE_URL + '/?sec=beranda',
      chrome_web_icon: SITE_URL + '/apple-touch-icon.png',
      priority: 10,
      ttl: 3600,
      send_after: sendAfterIso
    };
    const r = await sendOneSignal(apiKey, testPayload);
    const osErr = !r.ok ? (extractOneSignalError(r.data) || ('HTTP ' + r.status)) : extractOneSignalError(r.data);
    if (osErr) {
      return res.status(502).json({
        ok: false,
        error: 'OneSignal gagal kirim tes: ' + osErr,
        detail: r.data
      });
    }
    return res.status(200).json({ ok: true, id: r.data.id, delaySec });
  }

  // Mode 2: Kirim notifikasi resmi (Wajib verifikasi akun Ketua / Bendahara / Pengurus)
  const authHeader = String(req.headers.authorization || '');
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const email = await verifyFirebaseUser(idToken);
  if (!email || !ALLOWED_EMAILS.has(email)) {
    return res.status(401).json({ ok: false, error: 'Akses ditolak. Login resmi Pengurus/Ketua/Bendahara diperlukan.' });
  }

  const title = String(body.title || '').trim().slice(0, 120);
  const message = String(body.body || '').trim().slice(0, 500);
  const section = String(body.section || 'beranda').replace(/[^a-z0-9\-]/gi, '');

  if (!title || !message) {
    return res.status(400).json({ ok: false, error: 'Judul dan isi notifikasi wajib diisi.' });
  }

  const payload = {
    app_id: ONESIGNAL_APP_ID,
    headings: { en: title },
    contents: { en: message },
    url: SITE_URL + '/?sec=' + encodeURIComponent(section || 'beranda'),
    chrome_web_icon: SITE_URL + '/apple-touch-icon.png',
    priority: 10,
    ttl: 86400
  };

  if (body.sendAfter) {
    payload.send_after = String(body.sendAfter);
  }
  if (body.idempotencyKey) {
    const hex = crypto.createHash('md5').update(String(body.idempotencyKey)).digest('hex');
    payload.idempotency_key = `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;
  }

  const targetIds = Array.isArray(body.targetStudentIds)
    ? body.targetStudentIds.map(id => 'qow_stu_' + String(id).replace(/[^0-9]/g, '')).filter(s => s.length > 8)
    : [];

  if (targetIds.length > 0) {
    payload.target_channel = 'push';
    payload.include_aliases = { external_id: targetIds };
  } else {
    payload.included_segments = ['Total Subscriptions'];
  }

  let result = await sendOneSignal(apiKey, payload);

  if ((!result.ok || !result.data.id) && payload.included_segments && payload.included_segments[0] === 'Total Subscriptions') {
    payload.included_segments = ['Subscribed Users'];
    result = await sendOneSignal(apiKey, payload);
  }

  const osErr = !result.ok ? (extractOneSignalError(result.data) || ('HTTP ' + result.status)) : extractOneSignalError(result.data);
  if (osErr) {
    return res.status(502).json({ ok: false, error: 'Gagal mengirim via OneSignal: ' + osErr, detail: result.data });
  }

  return res.status(200).json({
    ok: true,
    id: result.data.id,
    recipients: result.data.recipients || 0
  });
};
