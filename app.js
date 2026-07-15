/* ============================================================
   SCMP — Aplikasi Warga (PWA)
   - Lapor keluhan → otomatis diklasifikasi AI (kategori, prioritas,
     sentimen) → masuk realtime ke Konsol Agen
   - Pantau status + linimasa, chat dua arah dengan petugas,
     notifikasi, chatbot asisten, rating layanan
   - Offline-first (Firestore persistent cache + cache lokal)
   ============================================================ */

import {
  ready, onComplaints, onConfig, addComplaint, patchComplaint,
  pushChat, newComplaintId, uid,
} from './shared/store.js';
import { classify, botReply, KATEGORI, SLA_JAM } from './shared/ai.js';

/* ---------- Konstanta & state ---------- */
const PROFILE_KEY = 'scmp-profile-v1';
const CACHE_KEY = 'scmp-cache-v1';
const SEEN_KEY = 'scmp-notif-seen-v1';
const BOT_KEY = 'scmp-bot-chat-v1';

const STEPS = ['Diterima', 'Diverifikasi', 'Sedang diproses', 'Selesai'];
const KAT_EMOJI = { Infrastruktur: '🛣️', Utilitas: '💧', Kebersihan: '🗑️', Administrasi: '📋', Keamanan: '🛡️', Lainnya: '📦' };

let profile = loadJSON(PROFILE_KEY, null);
let all = loadJSON(CACHE_KEY, []);          // seluruh pengaduan (cache lokal)
let config = {};                            // pengumuman dsb. dari admin
let screen = 'beranda';
let selId = null;
let filter = 'Semua';
let searchQ = '';
let form = { kat: '', channel: 'Aplikasi', anon: false, photo: '' };
let botChat = loadJSON(BOT_KEY, [{ who: 'bot', t: 'Halo! Saya asisten SCMP. Ada yang bisa saya bantu terkait pengaduan Anda?' }]);
let lastSeen = Number(localStorage.getItem(SEEN_KEY) || 0);
let synced = false;

const $ = (id) => document.getElementById(id);
const mine = () => profile ? all.filter((c) => c.pelaporId === profile.id) : [];

/* ---------- Util ---------- */
function loadJSON(k, fb) { try { return JSON.parse(localStorage.getItem(k)) ?? fb; } catch { return fb; } }
function saveJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* penuh */ } }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function haptic(ms = 12) { try { navigator.vibrate?.(ms); } catch { /* abaikan */ } }
function fmtTgl(ms) { return new Date(ms).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }); }
function fmtWaktu(ms) { return new Date(ms).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
function fmtJam(ms) { return new Date(ms).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }); }
function toast(msg) {
  const wrap = $('toastWrap');
  const el = document.createElement('div');
  el.className = 'toast'; el.innerHTML = msg;
  wrap.appendChild(el);
  while (wrap.children.length > 3) wrap.firstElementChild.remove();
  setTimeout(() => el.remove(), 3000);
}

function statusColor(st) {
  return st === 'Selesai' ? 'var(--green)' : st === 'Diproses' ? 'var(--amber)' : st === 'Diverifikasi' ? 'var(--navy)' : 'var(--teal)';
}
function statusBadge(st) {
  const dark = st === 'Diproses';
  return `<span class="badge" style="background:${statusColor(st)};${dark ? 'color:#12233A' : ''}">${esc(st)}</span>`;
}
function stageIdx(st) { return st === 'Selesai' ? 4 : st === 'Diproses' ? 3 : st === 'Diverifikasi' ? 2 : 1; }

/* ---------- Notifikasi turunan (dari timeline + chat agen) ---------- */
function notifItems() {
  const items = [];
  for (const c of mine()) {
    for (const ev of (c.timeline || [])) {
      if (ev.by && ev.by !== 'warga') items.push({ t: ev.t, d: `#${c.id} · ${c.judul}`, at: ev.at || 0, cid: c.id, ic: '📌', col: statusColor(c.status) });
    }
    for (const m of (c.chat || [])) {
      if (m.who === 'agen') items.push({ t: `Balasan petugas: "${m.t.slice(0, 60)}"`, d: `#${c.id} · ${c.judul}`, at: m.at || 0, cid: c.id, ic: '💬', col: 'var(--teal)' });
    }
  }
  if (config.announcement) items.push({ t: 'Pengumuman', d: config.announcement, at: config.updatedAt || 0, cid: null, ic: '📢', col: 'var(--amber)' });
  items.sort((a, b) => b.at - a.at);
  return items;
}
function unreadCount() { return notifItems().filter((n) => n.at > lastSeen).length; }
function updateBadge() {
  const n = unreadCount();
  const b = $('notifBadge');
  b.hidden = n === 0;
  b.textContent = n > 9 ? '9+' : n;
}

/* ---------- Render root ---------- */
const BAR = {
  beranda: () => [`Halo, ${profile ? profile.nama.split(' ')[0] : 'Warga'} 👋`, 'var(--teal)', false],
  lapor: () => ['Buat Pengaduan', 'var(--navy)', true],
  aduan: () => ['Pengaduan Saya', 'var(--navy)', false],
  detail: () => [selId ? `#${selId}` : 'Detail', 'var(--navy)', true],
  notif: () => ['Notifikasi', 'var(--navy)', false],
  chatbot: () => ['Asisten SCMP', 'var(--teal)', true],
  profil: () => ['Profil', 'var(--navy)', false],
};

function render() {
  const [title, color, back] = BAR[screen]();
  $('barTitle').textContent = title;
  $('topbar').style.background = color;
  $('btnBack').hidden = !back;
  $('fab').hidden = screen !== 'beranda';

  const activeTab = screen === 'detail' ? 'aduan' : (screen === 'chatbot' ? 'beranda' : screen);
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === activeTab));

  const V = { beranda: scrBeranda, lapor: scrLapor, aduan: scrAduan, detail: scrDetail, notif: scrNotif, chatbot: scrChat, profil: scrProfil };
  // pertahankan isi input chat saat rerender realtime
  const keepMsg = $('dMsg')?.value, keepBot = $('botIn')?.value;
  $('view').innerHTML = V[screen]();
  if (keepMsg && $('dMsg')) $('dMsg').value = keepMsg;
  if (keepBot && $('botIn')) $('botIn').value = keepBot;
  bindScreen();
  updateBadge();
  $('syncDot').classList.toggle('on', synced && navigator.onLine);
}

function go(s, id) {
  if (id !== undefined) selId = id;
  screen = s;
  if (s === 'notif') { lastSeen = Date.now(); localStorage.setItem(SEEN_KEY, lastSeen); }
  render();
  $('view').scrollTop = 0; window.scrollTo(0, 0);
}

/* ---------- Layar: Beranda ---------- */
function scrBeranda() {
  const m = mine();
  const dp = m.filter((c) => c.status !== 'Selesai').length;
  const ss = m.filter((c) => c.status === 'Selesai').length;
  return `
    <input id="homeSearch" class="search" placeholder="🔍 Cari pengaduan saya..." value="${esc(searchQ)}" />
    <button class="cta" id="ctaLapor"><span><b>Buat Pengaduan</b><br><small>Lapor keluhan dalam 1 menit — diklasifikasi AI</small></span><span class="plus">+</span></button>
    <div class="stats">
      <div class="stat"><b style="color:var(--amber)">${dp}</b><span>Diproses</span></div>
      <div class="stat"><b style="color:var(--green)">${ss}</b><span>Selesai</span></div>
      <div class="stat"><b style="color:var(--teal)">${m.length}</b><span>Total</span></div>
    </div>
    <div class="lbl">KATEGORI CEPAT</div>
    <div class="cats">${['Infrastruktur', 'Utilitas', 'Kebersihan', 'Administrasi'].map((k) =>
      `<button class="cat" data-kat="${k}"><div class="d">${KAT_EMOJI[k]}</div>${k === 'Administrasi' ? 'Adm.' : k}</button>`).join('')}</div>
    ${config.announcement ? `<div class="announce">📢 ${esc(config.announcement)}</div>` : ''}
    ${m.length ? `<div class="lbl">TERBARU</div>${m.slice(0, 3).map(cardHTML).join('')}` : `
      <div class="empty"><div class="big">📝</div>Belum ada pengaduan.<br>Tekan <b>Buat Pengaduan</b> untuk mulai melapor.</div>`}`;
}

/* ---------- Layar: Lapor ---------- */
function scrLapor() {
  return `<div class="field">
    <label>KATEGORI</label>
    <select id="fKat">
      <option value="">✨ Otomatis (AI mendeteksi)</option>
      ${KATEGORI.map((k) => `<option ${form.kat === k ? 'selected' : ''}>${k}</option>`).join('')}
    </select>
    <label>JUDUL</label>
    <input id="fJudul" placeholder="mis. Jalan berlubang di Jl. Merdeka" maxlength="90" />
    <label>DESKRIPSI</label>
    <textarea id="fDesc" placeholder="Ceritakan keluhan Anda: apa, di mana, sejak kapan..."></textarea>
    <label>LOKASI (OPSIONAL)</label>
    <input id="fLokasi" placeholder="mis. Jl. Merdeka dekat lampu merah" maxlength="90" />
    <label>FOTO (OPSIONAL)</label>
    <button class="photo-btn" id="fFotoBtn">📷 &nbsp;Lampirkan foto lokasi / bukti</button>
    <input id="fFoto" type="file" accept="image/*" hidden />
    <div id="fFotoPrev"></div>
    <label>SUMBER LAPORAN</label>
    <div class="chips" id="fChan">${['Aplikasi', 'WhatsApp', 'Email'].map((c) =>
      `<button class="chip ${form.channel === c ? 'on' : ''}" data-chan="${c}">${c}</button>`).join('')}</div>
    <div class="row"><span>Kirim sebagai anonim</span><button class="toggle ${form.anon ? 'on' : ''}" id="fAnon"><i></i></button></div>
    <button class="btn amber" id="fKirim" style="margin-top:18px">Kirim Pengaduan</button>
  </div>`;
}

async function submitLapor() {
  const judul = $('fJudul').value.trim();
  const desc = $('fDesc').value.trim();
  if (!judul) { toast('Judul wajib diisi'); $('fJudul').focus(); return; }
  const btn = $('fKirim'); btn.disabled = true; btn.textContent = 'Mengirim...';

  const katManual = $('fKat').value || null;
  const ai = classify(judul, desc, katManual);
  const now = Date.now();
  const id = newComplaintId();
  const c = {
    id, judul, desc, lokasi: $('fLokasi').value.trim(),
    kat: ai.kat, sent: ai.sent, prio: ai.prio,
    channel: form.channel, anon: form.anon, photo: form.photo || '',
    pelaporId: profile.id, pelaporNama: form.anon ? 'Anonim' : profile.nama,
    pelaporKontak: form.anon ? '' : (profile.kontak || ''),
    status: 'Baru', assign: '', tier: 'L1', tags: [], rating: 0,
    createdAt: now, updatedAt: now, resolvedAt: null,
    dueAt: now + (SLA_JAM[ai.prio] || 24) * 3600e3,
    chat: [], timeline: [{ t: 'Pengaduan diterima & diklasifikasi AI', by: 'sistem', at: now }],
  };
  try {
    all = [c, ...all]; cacheAll();
    addComplaint(c).catch((e) => console.warn('Kirim tertunda (offline?):', e.code || e));
    form = { kat: '', channel: 'Aplikasi', anon: false, photo: '' };
    go('detail', id);
    haptic(20);
    toast(`✓ Pengaduan <b>#${id}</b> terkirim — kategori <b>${ai.kat}</b>, prioritas <b>${ai.prio}</b>`);
  } catch (e) {
    btn.disabled = false; btn.textContent = 'Kirim Pengaduan';
    toast('Gagal mengirim: ' + (e.code || e.message));
  }
}

// Kompres foto → dataURL JPEG max 900px agar muat di dokumen Firestore
function compressPhoto(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const max = 900;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * scale);
      cv.height = Math.round(img.height * scale);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      let q = 0.72, out = cv.toDataURL('image/jpeg', q);
      while (out.length > 220_000 && q > 0.3) { q -= 0.12; out = cv.toDataURL('image/jpeg', q); }
      URL.revokeObjectURL(img.src);
      resolve(out);
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

/* ---------- Layar: Aduan (daftar) ---------- */
function cardHTML(c) {
  return `<div class="ccard" data-open="${c.id}">
    <div class="top"><span class="id">#${c.id}</span>${statusBadge(c.status)}</div>
    <div style="margin-top:5px;font-size:14px;font-weight:600">${esc(c.judul)}</div>
    <div class="muted" style="font-size:11.5px;margin-top:4px">${KAT_EMOJI[c.kat] || '📦'} ${esc(c.kat)} · ${fmtTgl(c.createdAt)}${c.anon ? ' · Anonim' : ''}</div>
  </div>`;
}
function scrAduan() {
  let list = mine();
  if (filter === 'Diproses') list = list.filter((c) => c.status !== 'Selesai');
  if (filter === 'Selesai') list = list.filter((c) => c.status === 'Selesai');
  if (searchQ) {
    const q = searchQ.toLowerCase();
    list = list.filter((c) => `${c.judul} ${c.desc} ${c.kat} ${c.id}`.toLowerCase().includes(q));
  }
  const chips = ['Semua', 'Diproses', 'Selesai'].map((x) =>
    `<button class="chip ${filter === x ? 'on' : ''}" data-filter="${x}">${x}</button>`).join('');
  return `<div class="filters">${chips}</div>
    ${searchQ ? `<div class="muted" style="font-size:12px;margin-bottom:8px">Hasil pencarian "${esc(searchQ)}" — <a href="#" id="clearQ" style="color:var(--teal)">hapus</a></div>` : ''}
    ${list.map(cardHTML).join('') || `<div class="empty"><div class="big">🗂️</div>Tidak ada pengaduan${filter !== 'Semua' ? ` berstatus ${filter}` : ''}.</div>`}`;
}

/* ---------- Layar: Detail ---------- */
function scrDetail() {
  const c = all.find((x) => x.id === selId);
  if (!c) return '<div class="empty">Pengaduan tidak ditemukan.</div>';
  const idx = stageIdx(c.status);
  const tl = c.timeline || [];
  const stepAt = (i) => {
    // waktu langkah dari timeline bila ada (urutan kejadian per tahap)
    const ev = tl.filter((e) => e.stage === i + 1);
    return ev.length ? fmtWaktu(ev[ev.length - 1].at) : (i === 0 ? fmtWaktu(c.createdAt) : '');
  };
  const steps = STEPS.map((s, i) => {
    const done = i < idx - 1 || c.status === 'Selesai';
    const cur = i === idx - 1 && c.status !== 'Selesai';
    const col = done ? 'var(--green)' : cur ? 'var(--amber)' : 'var(--border)';
    return `<div class="step"><div class="dot2" style="background:${col}">${done ? '✓' : ''}</div>
      <div style="font-size:13.5px;font-weight:${cur || done ? 700 : 400};color:${i >= idx && !done ? 'var(--muted)' : 'var(--ink)'}">${s}<small>${stepAt(i)}</small></div></div>`;
  }).join('');
  const riwayat = tl.slice().sort((a, b) => a.at - b.at).map((e) =>
    `<div style="font-size:12.5px;padding:3px 0" class="muted">• ${esc(e.t)} — ${fmtWaktu(e.at)}</div>`).join('');
  const chat = (c.chat || []).map((m) => `
    <div class="bub ${m.who === 'warga' ? 'me' : 'agen'}">
      ${m.who !== 'warga' ? `<span class="who">${esc(m.name || 'Petugas')}</span>` : ''}
      ${esc(m.t)}<span class="at">${fmtJam(m.at)}</span></div>`).join('');
  const sisaMs = (c.dueAt || 0) - Date.now();
  const sisa = sisaMs > 0 ? `${Math.ceil(sisaMs / 36e5)} jam` : 'terlewati';

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
      <b style="font-size:16px">${esc(c.judul)}</b>${statusBadge(c.status)}</div>
    <div class="muted" style="font-size:12px;margin:4px 0 12px">${KAT_EMOJI[c.kat] || ''} ${esc(c.kat)} · Prioritas ${esc(c.prio)} · ${fmtWaktu(c.createdAt)}</div>
    <div class="card" style="font-size:13.5px;line-height:1.5">${esc(c.desc) || '<i class="muted">Tanpa deskripsi</i>'}
      ${c.lokasi ? `<div class="muted" style="margin-top:6px;font-size:12.5px">📍 ${esc(c.lokasi)}</div>` : ''}
      ${c.photo ? `<img src="${c.photo}" alt="foto" style="width:100%;border-radius:10px;margin-top:10px" />` : ''}</div>
    <div class="lbl">STATUS</div><div class="tl card">${steps}</div>
    ${c.status !== 'Selesai'
      ? `<div class="slabox">⏱ Target penyelesaian (SLA): ${sisa === 'terlewati' ? '<b>terlewati — dieskalasi otomatis</b>' : `sisa <b>${sisa}</b>`}</div>`
      : (c.rating ? `<div class="slabox">⭐ Anda memberi rating <b>${c.rating}/5</b>. Terima kasih!</div>` : ratingHTML())}
    <div class="lbl">CHAT DENGAN PETUGAS</div>
    <div class="card">
      <div class="chat" id="dChat">${chat || '<div class="muted" style="font-size:12.5px;text-align:center;padding:8px">Belum ada pesan. Tulis pertanyaan Anda di bawah.</div>'}</div>
      <div class="cinput"><input id="dMsg" placeholder="Tulis pesan ke petugas..." maxlength="500" /><button class="send" id="dSend">➤</button></div>
    </div>
    <div class="lbl">RIWAYAT</div><div class="card">${riwayat || '<span class="muted" style="font-size:12.5px">—</span>'}</div>`;
}
function ratingHTML() {
  return `<div class="card" style="margin-top:14px;text-align:center">
    <b style="font-size:14px">Bagaimana layanan kami?</b>
    <div class="stars" id="stars">${[1, 2, 3, 4, 5].map((n) => `<button data-star="${n}">⭐</button>`).join('')}</div>
    <span class="muted" style="font-size:12px">Ketuk bintang untuk menilai</span></div>`;
}

/* ---------- Layar: Notifikasi ---------- */
function scrNotif() {
  const items = notifItems();
  if (!items.length) return '<div class="empty"><div class="big">🔔</div>Belum ada notifikasi.</div>';
  return items.map((n) => `<div class="notif" ${n.cid ? `data-open="${n.cid}"` : ''}>
    <div class="ni" style="background:${n.col}">${n.ic}</div>
    <div style="flex:1"><b style="font-size:13.5px">${esc(n.t)}</b>
      <div class="muted" style="font-size:12px;margin-top:2px">${esc(n.d)}</div>
      <div class="muted" style="font-size:10.5px;margin-top:3px">${fmtWaktu(n.at)}</div></div></div>`).join('');
}

/* ---------- Layar: Chatbot ---------- */
function scrChat() {
  const msgs = botChat.map((m) => `<div class="bub ${m.who === 'bot' ? 'bot' : 'me'}">${m.who === 'bot' ? m.t : esc(m.t)}</div>`).join('');
  return `<div class="chat-screen">
    <div class="scroll" id="botScroll"><div class="chat">${msgs}</div></div>
    <div class="qr">${['Status pengaduan', 'Cara lapor', 'Hubungi agen'].map((q) => `<button data-q="${q}">${q}</button>`).join('')}</div>
    <div class="cinput"><input id="botIn" placeholder="Ketik pesan..." maxlength="300" /><button class="send" id="botSend">➤</button></div>
  </div>`;
}
function botHandle(text) {
  botChat.push({ who: 'me', t: text });
  const wantAgent = /agen|hubungi|petugas|manusia/i.test(text);
  const reply = botReply(text, { complaints: mine(), onTicket: wantAgent });
  render(); scrollBot();
  setTimeout(async () => {
    botChat.push({ who: 'bot', t: reply });
    if (wantAgent) {
      // buat tiket nyata dari percakapan chatbot
      const now = Date.now();
      const id = newComplaintId();
      const riwayatChat = botChat.filter((m) => m.who === 'me').slice(-3).map((m) => m.t).join(' | ');
      const c = {
        id, judul: 'Permintaan bantuan via chatbot', desc: riwayatChat || text, lokasi: '',
        kat: 'Lainnya', sent: 'Netral', prio: 'Sedang', channel: 'Chatbot', anon: false, photo: '',
        pelaporId: profile.id, pelaporNama: profile.nama, pelaporKontak: profile.kontak || '',
        status: 'Baru', assign: '', tier: 'L1', tags: ['chatbot'], rating: 0,
        createdAt: now, updatedAt: now, resolvedAt: null, dueAt: now + 24 * 3600e3,
        chat: [], timeline: [{ t: 'Tiket dibuat oleh chatbot (eskalasi ke Layer 1)', by: 'sistem', at: now }],
      };
      all = [c, ...all]; cacheAll();
      addComplaint(c).catch(() => {});
      botChat.push({ who: 'bot', t: `Nomor tiket Anda: <b>#${id}</b>. Pantau di menu Aduan, ya.` });
    }
    saveJSON(BOT_KEY, botChat.slice(-40));
    render(); scrollBot();
  }, 450);
}
function scrollBot() { const el = $('botScroll'); if (el) el.scrollTop = el.scrollHeight; }

/* ---------- Layar: Profil ---------- */
function scrProfil() {
  const m = mine();
  const inisial = profile.nama.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return `
    <div style="text-align:center;padding:10px 0 4px">
      <div class="avatar">${esc(inisial)}</div>
      <b style="display:block;margin-top:10px;font-size:16px">${esc(profile.nama)}</b>
      <span class="muted" style="font-size:12.5px">${esc(profile.kontak || 'Kontak belum diisi')} · ${m.length} laporan</span>
    </div>
    <div class="plist">
      <div class="item" id="pEdit"><span>✏️ &nbsp;Ubah data diri</span><span class="muted">›</span></div>
      <div class="item" data-nav="aduan"><span>🗂️ &nbsp;Pengaduan saya (${m.length})</span><span class="muted">›</span></div>
      <div class="item" id="pInstall"><span>📲 &nbsp;Pasang aplikasi di layar utama</span><span class="muted">›</span></div>
      <div class="item" id="pAdmin"><span>💻 &nbsp;Konsol Agen (petugas)</span><span class="muted">›</span></div>
    </div>
    <div class="keluar" id="pKeluar">Keluar & hapus data perangkat ini</div>
    <p class="muted" style="font-size:11px;text-align:center;margin-top:16px">SCMP — Smart Complaint Management Platform · v1.0</p>`;
}

/* ---------- Event binding per layar ---------- */
function bindScreen() {
  // navigasi kartu/daftar
  document.querySelectorAll('[data-open]').forEach((el) => el.onclick = () => go('detail', el.dataset.open));
  document.querySelectorAll('[data-nav]').forEach((el) => el.onclick = () => go(el.dataset.nav));

  if (screen === 'beranda') {
    $('ctaLapor').onclick = () => go('lapor');
    document.querySelectorAll('[data-kat]').forEach((el) => el.onclick = () => { form.kat = el.dataset.kat; go('lapor'); });
    $('homeSearch').onkeydown = (e) => { if (e.key === 'Enter') { searchQ = e.target.value.trim(); go('aduan'); } };
  }
  if (screen === 'lapor') {
    document.querySelectorAll('[data-chan]').forEach((el) => el.onclick = () => {
      form.channel = el.dataset.chan;
      document.querySelectorAll('[data-chan]').forEach((x) => x.classList.toggle('on', x === el));
    });
    $('fAnon').onclick = () => { form.anon = !form.anon; $('fAnon').classList.toggle('on', form.anon); };
    $('fKirim').onclick = submitLapor;
    $('fFotoBtn').onclick = () => $('fFoto').click();
    $('fFoto').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        form.photo = await compressPhoto(f);
        $('fFotoPrev').innerHTML = `<div class="photo-prev"><img src="${form.photo}" alt="pratinjau" /><button id="fFotoDel">✕</button></div>`;
        $('fFotoDel').onclick = () => { form.photo = ''; $('fFotoPrev').innerHTML = ''; };
      } catch { toast('Gagal memuat foto'); }
    };
  }
  if (screen === 'aduan') {
    document.querySelectorAll('[data-filter]').forEach((el) => el.onclick = () => { filter = el.dataset.filter; render(); });
    const cq = $('clearQ'); if (cq) cq.onclick = (e) => { e.preventDefault(); searchQ = ''; render(); };
  }
  if (screen === 'detail') {
    const send = async () => {
      const inp = $('dMsg'); const v = inp.value.trim(); if (!v) return;
      inp.value = '';
      const msg = { who: 'warga', name: profile.nama, t: v, at: Date.now() };
      const c = all.find((x) => x.id === selId);
      if (c) { c.chat = [...(c.chat || []), msg]; cacheAll(); render(); }
      pushChat(selId, msg).catch(() => {});
      haptic();
    };
    $('dSend').onclick = send;
    $('dMsg').onkeydown = (e) => { if (e.key === 'Enter') send(); };
    const stars = $('stars');
    if (stars) stars.querySelectorAll('button').forEach((b) => b.onclick = () => {
      const n = Number(b.dataset.star);
      patchComplaint(selId, { rating: n }).catch(() => {});
      const c = all.find((x) => x.id === selId); if (c) c.rating = n;
      cacheAll(); render(); haptic(20);
      toast('⭐ Terima kasih atas penilaian Anda!');
    });
    const dc = $('dChat'); if (dc) dc.scrollTop = dc.scrollHeight;
  }
  if (screen === 'chatbot') {
    const send = () => { const v = $('botIn').value.trim(); if (!v) return; $('botIn').value = ''; botHandle(v); };
    $('botSend').onclick = send;
    $('botIn').onkeydown = (e) => { if (e.key === 'Enter') send(); };
    document.querySelectorAll('[data-q]').forEach((b) => b.onclick = () => botHandle(b.dataset.q));
    scrollBot();
  }
  if (screen === 'profil') {
    $('pEdit').onclick = () => openOnboard(true);
    $('pInstall').onclick = () => toast('Buka menu browser → <b>"Tambahkan ke Layar Utama"</b> / Install app');
    $('pAdmin').onclick = () => window.open('./admin/', '_blank');
    $('pKeluar').onclick = () => {
      if (!confirm('Keluar dan hapus profil di perangkat ini? Laporan Anda tetap tersimpan di server.')) return;
      localStorage.removeItem(PROFILE_KEY); localStorage.removeItem(BOT_KEY);
      location.reload();
    };
  }
}

/* ---------- Cache ---------- */
function cacheAll() {
  // simpan tanpa foto agar localStorage tidak penuh
  saveJSON(CACHE_KEY, all.map(({ photo, ...rest }) => rest).slice(0, 200));
}

/* ---------- Onboarding ---------- */
function openOnboard(editing = false) {
  $('onboard').hidden = false;
  if (editing && profile) { $('obNama').value = profile.nama; $('obKontak').value = profile.kontak || ''; }
  $('obMulai').onclick = () => {
    const nama = $('obNama').value.trim();
    if (!nama) { $('obNama').focus(); return; }
    profile = { id: profile?.id || uid(), nama, kontak: $('obKontak').value.trim() };
    saveJSON(PROFILE_KEY, profile);
    $('onboard').hidden = true;
    $('appRoot').hidden = false;
    render();
  };
}

/* ---------- Boot ---------- */
document.querySelectorAll('.tabbar button').forEach((b) => b.onclick = () => go(b.dataset.tab));
$('btnBack').onclick = () => go(screen === 'detail' ? 'aduan' : 'beranda');
$('fab').onclick = () => go('chatbot');
window.addEventListener('online', render);
window.addEventListener('offline', render);

if (profile) { $('appRoot').hidden = false; render(); }
else openOnboard();

// Sinkronisasi realtime — mulai setelah auth siap (dengan timeout agar UI offline tetap hidup)
Promise.race([ready, new Promise((r) => setTimeout(r, 6000))]).then((u) => {
  if (!u) return; // offline pada kunjungan pertama
  onComplaints((list) => {
    all = list; synced = true; cacheAll();
    // jangan ganggu pengguna yang sedang mengisi form laporan
    if (screen !== 'lapor') render();
  });
  onConfig((cfg) => { config = cfg || {}; render(); });
});

// Service worker (offline)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
