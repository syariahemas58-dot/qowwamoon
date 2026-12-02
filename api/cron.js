// Vercel Cron Function: /api/cron
// Jalan otomatis tiap pagi jam 04.00 WIB (21:00 UTC) untuk menjadwalkan notif:
// 1. Jadwal Kuliah (10 menit sebelum tiap jam masuk)
// 2. Jadwal Ujian (H-1 jam 07.00 WIB & Hari-H jam 06.00 WIB)
// 3. Hari Deadline Tugas (H-1 jam 07.00 WIB & Hari-H jam 06.30 WIB)
const crypto = require('crypto');

const ONESIGNAL_APP_ID = '4b1c7087-f447-4a93-8c2f-240d5c231e80';
const FIREBASE_API_KEY = 'AIzaSyDDMrMhED41-9A3UhozBbqe6Ec6X4VrRjQ';
const FIREBASE_PROJECT_ID = 'qowwamoon';
const SITE_URL = 'https://qowwamoon.vercel.app';

const DEFAULT_MADDAH = {
  tauhid: { name: { id: 'Tauhid', ar: 'توحيد' } },
  fiqih: { name: { id: 'Fiqih', ar: 'فقه' } },
  nahwu: { name: { id: 'Nahwu', ar: 'نحو' } },
  hadits: { name: { id: 'Hadits', ar: 'حديث' } },
  tafsir: { name: { id: 'Tafsir', ar: 'تفسير' } },
  ushul: { name: { id: 'Ushul Fiqh', ar: 'أصول الفقه' } },
  ilmunafs: { name: { id: 'Ilmu Nafs', ar: 'علم النفس' } },
  quran: { name: { id: "Al-Qur'an", ar: 'قرآن' } }
};

const DEFAULT_WEEKLY_SCHEDULE = {
  1: [{ maddahKey: 'tauhid' }, { maddahKey: 'fiqih' }, { maddahKey: 'nahwu' }, { maddahKey: 'fiqih' }, { maddahKey: 'hadits' }],
  2: [{ maddahKey: 'tafsir' }, { maddahKey: 'tafsir' }, { maddahKey: 'hadits' }, { maddahKey: 'fiqih' }, { maddahKey: 'tafsir' }],
  3: [{ maddahKey: 'tauhid' }, { maddahKey: 'ushul' }, { maddahKey: 'ilmunafs' }, { maddahKey: 'ilmunafs' }, { maddahKey: 'fiqih' }],
  4: [{ maddahKey: 'ushul' }, { maddahKey: 'nahwu' }, { maddahKey: 'nahwu' }, { maddahKey: 'fiqih' }, { maddahKey: 'hadits' }],
  5: [{ maddahKey: null }, { maddahKey: 'ushul' }, { maddahKey: 'ushul' }, { maddahKey: 'quran' }, { maddahKey: 'quran' }]
};

const NATIONAL_HOLIDAYS = {
  '2026-08-17': 'HUT Kemerdekaan RI',
  '2026-08-25': 'Maulid Nabi Muhammad SAW',
  '2026-12-25': 'Hari Raya Natal',
  '2027-01-01': 'Tahun Baru 2027 Masehi',
  '2027-01-05': 'Isra Mikraj Nabi Muhammad SAW',
  '2027-02-06': 'Tahun Baru Imlek',
  '2027-03-08': 'Hari Suci Nyepi',
  '2027-03-10': 'Idul Fitri 1448 H',
  '2027-03-11': 'Cuti Bersama Idul Fitri',
  '2027-05-01': 'Hari Buruh Internasional',
  '2027-05-17': 'Idul Adha 1448 H',
  '2027-06-01': 'Hari Lahir Pancasila',
  '2027-06-07': 'Tahun Baru Islam 1449 H'
};

const TAQWIM_OFF = [
  { startIso: '2026-12-07', endIso: '2026-12-17' },
  { startIso: '2026-12-18', endIso: '2027-01-03' },
  { startIso: '2027-03-01', endIso: '2027-03-14' },
  { startIso: '2027-05-10', endIso: '2027-05-20' }
];

function getAuthHeader(apiKey) {
  const k = String(apiKey || '').trim();
  if (!k) return '';
  if (k.startsWith('Key ') || k.startsWith('Basic ')) return k;
  return k.startsWith('os_v2_') ? ('Key ' + k) : ('Basic ' + k);
}

function makeUuid(seed) {
  const hex = crypto.createHash('md5').update(String(seed)).digest('hex');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;
}

async function fetchFirestoreDataDocs() {
  const out = {};
  try {
    // Anonymous sign-in untuk membaca koleksi publik /data sesuai rules Firestore
    let token = '';
    try {
      const authResp = await fetch(
        'https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=' + encodeURIComponent(FIREBASE_API_KEY),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ returnSecureToken: true })
        }
      );
      if (authResp.ok) {
        const authJson = await authResp.json();
        token = authJson.idToken || '';
      }
    } catch (e) {}

    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    const fsResp = await fetch(
      `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/data?pageSize=100`,
      { headers }
    );
    if (!fsResp.ok) return out;
    const fsData = await fsResp.json();
    for (const doc of (fsData.documents || [])) {
      const nameParts = String(doc.name || '').split('/');
      const docId = nameParts[nameParts.length - 1];
      const rawJson = doc.fields && doc.fields.json && doc.fields.json.stringValue;
      if (docId && rawJson) {
        try { out[docId] = JSON.parse(rawJson); } catch (e) { out[docId] = rawJson; }
      }
    }
  } catch (e) {}
  return out;
}

function resolveTaskDeadlineIso(task, examList) {
  if (!task) return null;
  if (task.deadlineIso && /^\d{4}-\d{2}-\d{2}$/.test(task.deadlineIso)) return task.deadlineIso;
  const raw = String((task.deadline && (task.deadline.id || task.deadline.en || task.deadline.ar)) || '').trim();
  if (!raw) return null;
  const low = raw.toLowerCase();

  const isoM = raw.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (isoM) return `${isoM[1]}-${isoM[2]}-${isoM[3]}`;

  const dmyM = raw.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/);
  if (dmyM) return `${dmyM[3]}-${String(dmyM[2]).padStart(2, '0')}-${String(dmyM[1]).padStart(2, '0')}`;

  const months = {
    januari: 1, jan: 1, january: 1, februari: 2, feb: 2, february: 2,
    maret: 3, mar: 3, march: 3, april: 4, apr: 4, mei: 5, may: 5,
    juni: 6, jun: 6, june: 6, juli: 7, jul: 7, july: 7,
    agustus: 8, agu: 8, agt: 8, august: 8, aug: 8,
    september: 9, sep: 9, sept: 9, oktober: 10, okt: 10, october: 10, oct: 10,
    november: 11, nov: 11, desember: 12, des: 12, december: 12, dec: 12
  };
  const txtM = low.match(/\b(\d{1,2})\s+([a-z]+)\s+(\d{4})\b/);
  if (txtM && months[txtM[2]]) {
    return `${txtM[3]}-${String(months[txtM[2]]).padStart(2, '0')}-${String(txtM[1]).padStart(2, '0')}`;
  }

  if (/sepekan sebelum ujian|seminggu sebelum ujian|before the exam|قبل الاختبار بأسبوع/i.test(raw) && Array.isArray(examList)) {
    const mKey = String(task.maddahKey || '').toLowerCase();
    const matched = examList.find(ex => {
      if (ex.maddahKey && ex.maddahKey.toLowerCase() === mKey) return true;
      return mKey && String((ex.title && ex.title.id) || '').toLowerCase().includes(mKey);
    });
    if (matched && matched.startIso) {
      const [ey, em, ed] = matched.startIso.slice(0, 10).split('-').map(Number);
      const dt = new Date(Date.UTC(ey, em - 1, ed - 7));
      return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
    }
  }
  return null;
}

async function schedulePush(apiKey, { key, title, body, section, sendAfterWibIso }) {
  const payload = {
    app_id: ONESIGNAL_APP_ID,
    target_channel: 'push',
    included_segments: ['Total Subscriptions'],
    headings: { en: title },
    contents: { en: body },
    url: SITE_URL + '/?sec=' + encodeURIComponent(section || 'beranda'),
    chrome_web_icon: SITE_URL + '/apple-touch-icon.png',
    priority: 10,
    ttl: 3600,
    idempotency_key: makeUuid(key)
  };

  if (sendAfterWibIso) {
    const targetMs = new Date(sendAfterWibIso).getTime();
    if (targetMs > Date.now() + 15000) {
      payload.send_after = sendAfterWibIso;
    }
  }

  let resp = await fetch('https://api.onesignal.com/notifications?c=push', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Authorization': getAuthHeader(apiKey)
    },
    body: JSON.stringify(payload)
  });
  let data = await resp.json().catch(() => ({}));

  if (!resp.ok && /segment/i.test(JSON.stringify(data || ''))) {
    payload.included_segments = ['Subscribed Users'];
    resp = await fetch('https://api.onesignal.com/notifications?c=push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Authorization': getAuthHeader(apiKey)
      },
      body: JSON.stringify(payload)
    });
    data = await resp.json().catch(() => ({}));
  }

  return { key, ok: resp.ok, id: data.id || null, sendAfter: payload.send_after || 'now' };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.CRON_SECRET && req.headers.authorization !== ('Bearer ' + process.env.CRON_SECRET)) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }

  const apiKey = process.env.ONESIGNAL_REST_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ ok: false, error: 'ONESIGNAL_REST_API_KEY belum dipasang di Vercel.' });
  }

  // Hitung tanggal hari ini & besok dalam WIB (UTC+7)
  const nowUtcMs = Date.now();
  const wibNow = new Date(nowUtcMs + 7 * 3600 * 1000);
  const y = wibNow.getUTCFullYear();
  const m = wibNow.getUTCMonth() + 1;
  const d = wibNow.getUTCDate();
  const dow = wibNow.getUTCDay(); // 0=Min, 1=Sen .. 5=Jum, 6=Sab
  const todayIso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

  const wibTmr = new Date(Date.UTC(y, m - 1, d + 1));
  const tomorrowIso = `${wibTmr.getUTCFullYear()}-${String(wibTmr.getUTCMonth() + 1).padStart(2, '0')}-${String(wibTmr.getUTCDate()).padStart(2, '0')}`;

  const docs = await fetchFirestoreDataDocs();
  const maddahCatalog = docs.qow_maddah_catalog_v2 || DEFAULT_MADDAH;
  const weeklySchedule = docs.qow_weekly_sched_v1 || DEFAULT_WEEKLY_SCHEDULE;
  const examList = Array.isArray(docs.qow_exam_list_v1) ? docs.qow_exam_list_v1 : [];
  const taskList = Array.isArray(docs.qow_todo_master_v1) ? docs.qow_todo_master_v1 : [];
  const customTaqwim = Array.isArray(docs.qow_custom_taqwim_v2) ? docs.qow_custom_taqwim_v2 : [];

  const isHoliday = Boolean(
    NATIONAL_HOLIDAYS[todayIso] ||
    TAQWIM_OFF.some(ev => todayIso >= ev.startIso && todayIso <= ev.endIso) ||
    customTaqwim.some(ev => (ev.type === 'holiday' || ev.type === 'exam') && todayIso >= ev.startIso && todayIso <= (ev.endIso || ev.startIso))
  );

  const results = [];

  // 1. JADWAL KULIAH HARI INI (10 menit sebelum tiap jam masuk)
  if (dow >= 1 && dow <= 5 && !isHoliday) {
    const monThuNotif = ['06:50:00', '07:45:00', '08:40:00', '10:00:00', '10:55:00'];
    const monThuRange = ['07.00 - 07.50', '07.55 - 08.45', '08.50 - 09.40', '10.10 - 11.00', '11.05 - 11.50'];
    const friNotif = ['06:50:00', '07:40:00', '08:30:00', '09:45:00', '10:35:00'];
    const friRange = ['07.00 - 07.45', '07.50 - 08.35', '08.40 - 09.25', '09.55 - 10.40', '10.45 - 11.30'];

    const times = dow === 5 ? friNotif : monThuNotif;
    const ranges = dow === 5 ? friRange : monThuRange;
    const slots = weeklySchedule[dow] || weeklySchedule[String(dow)] || [];

    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (!slot || !slot.maddahKey) continue;
      const sendAt = `${todayIso}T${times[i]}+07:00`;
      if (new Date(sendAt).getTime() < nowUtcMs - 10 * 60 * 1000) continue; // lewat lebih dari 10 menit
      const mad = maddahCatalog[slot.maddahKey];
      const mId = (mad && mad.name && mad.name.id) || slot.maddahKey;
      const mAr = (mad && mad.name && mad.name.ar) || '';
      const r = await schedulePush(apiKey, {
        key: `cron_cls_${todayIso}_s${i + 1}_${slot.maddahKey}`,
        title: `📚 Jadwal Kuliah • Jam Ke-${i + 1}`,
        body: `${mId}${mAr ? ' (' + mAr + ')' : ''} pukul ${ranges[i]} WIB`,
        section: 'jadwal-kelas',
        sendAfterWibIso: sendAt
      });
      results.push(r);
    }
  }

  // 2. JADWAL UJIAN (H-1 jam 07.00 WIB & Hari-H jam 06.00 WIB)
  for (const ex of examList) {
    if (!ex || !ex.startIso) continue;
    const exDate = ex.startIso.slice(0, 10);
    const exTitle = (ex.title && (ex.title.id || ex.title.en)) || 'Ujian';
    const exType = String(ex.type || 'ujian').toUpperCase();

    if (exDate === tomorrowIso) {
      const sendAt = `${todayIso}T07:00:00+07:00`;
      const r = await schedulePush(apiKey, {
        key: `cron_exam_h1_${ex.startIso}_${exTitle}`,
        title: `📝 Besok Ujian (${exType})`,
        body: `${exTitle} • ${ex.timeDisplay || ''}`,
        section: 'jadwal-ujian',
        sendAfterWibIso: sendAt
      });
      results.push(r);
    }
    if (exDate === todayIso) {
      const endMs = new Date((ex.endIso || ex.startIso) + '+07:00').getTime();
      if (nowUtcMs <= endMs) {
        const sendAt = `${todayIso}T06:00:00+07:00`;
        const r = await schedulePush(apiKey, {
          key: `cron_exam_day_${ex.startIso}_${exTitle}`,
          title: `🚨 Hari Ini Ujian (${exType})`,
          body: `${exTitle} • ${ex.timeDisplay || ''}`,
          section: 'jadwal-ujian',
          sendAfterWibIso: sendAt
        });
        results.push(r);
      }
    }
  }

  // 3. HARI DEADLINE TUGAS (H-1 jam 07.00 WIB & Hari-H jam 06.30 WIB)
  for (const t of taskList) {
    const dlIso = resolveTaskDeadlineIso(t, examList);
    if (!dlIso) continue;
    const tTitle = (t.title && (t.title.id || t.title.en)) || 'Tugas Kuliah';
    const mad = maddahCatalog[t.maddahKey];
    const madName = (mad && mad.name && mad.name.id) || t.maddahKey || '';

    if (dlIso === tomorrowIso) {
      const sendAt = `${todayIso}T07:00:00+07:00`;
      const r = await schedulePush(apiKey, {
        key: `cron_task_h1_${t.id}_${dlIso}`,
        title: `⏳ Besok Deadline Tugas${madName ? ' • ' + madName : ''}`,
        body: tTitle,
        section: 'jadwal-tugas',
        sendAfterWibIso: sendAt
      });
      results.push(r);
    }
    if (dlIso === todayIso) {
      const sendAt = `${todayIso}T06:30:00+07:00`;
      const r = await schedulePush(apiKey, {
        key: `cron_task_day_${t.id}_${dlIso}`,
        title: `📌 Hari Ini Deadline Tugas!${madName ? ' • ' + madName : ''}`,
        body: tTitle,
        section: 'jadwal-tugas',
        sendAfterWibIso: sendAt
      });
      results.push(r);
    }
  }

  return res.status(200).json({
    ok: true,
    dateWib: todayIso,
    dayOfWeek: dow,
    isHoliday,
    scheduledCount: results.length,
    results
  });
};
