/* ============================================================
   SCMP — Konsol Agen
   - Login petugas (L1/L2/L3/Supervisor), inbox tiket realtime
   - Layar kerja 3 panel: profil pelapor · percakapan · AI Assist
   - Aksi: verifikasi, tugaskan, proses, eskalasi antar-tier,
     tandai selesai — semuanya langsung terlihat di aplikasi warga
   - Analitik & konsol tim dihitung dari data nyata
   ============================================================ */

import {
  ready, onComplaints, onConfig, patchComplaint, pushChat, pushEvent, saveConfig,
} from '../shared/store.js';
import { suggestReply, summarize, SLA_JAM } from '../shared/ai.js';

/* ---------- Petugas (demo: sandi = username) ---------- */
const AGENTS = [
  { u: 'rina', nama: 'Rina A.', tier: 'L1', role: 'agen' },
  { u: 'toni', nama: 'Toni P.', tier: 'L1', role: 'agen' },
  { u: 'sari', nama: 'Sari W.', tier: 'L2', role: 'agen' },
  { u: 'yudi', nama: 'Yudi H.', tier: 'L3', role: 'agen' },
  { u: 'admin', nama: 'Supervisor', tier: 'SPV', role: 'supervisor', pass: 'admin' },
];
const SESSION_KEY = 'scmp-agent-session-v1';

const TIER_INFO = {
  L1: { label: 'Frontline — agen umum', color: 'var(--teal)' },
  L2: { label: 'Spesialis domain', color: '#2563EB' },
  L3: { label: 'Ahli / back-office', color: '#B45309' },
};
// Warna kategori mengikuti slot palet tervalidasi — tetap per kategori, tidak pernah bergeser
const KAT_COLOR = {
  Infrastruktur: 'var(--series-1)', Utilitas: 'var(--series-2)', Kebersihan: 'var(--series-3)',
  Administrasi: 'var(--series-4)', Keamanan: 'var(--series-5)', Lainnya: 'var(--series-6)',
};
const KAT_ORDER = ['Infrastruktur', 'Utilitas', 'Kebersihan', 'Administrasi', 'Keamanan', 'Lainnya'];

const ARTICLES = [
  { t: 'Prosedur laporan jalan rusak', d: 'SOP · Dinas PU · 4 mnt', kat: 'Infrastruktur' },
  { t: 'Template jawaban keluhan tagihan air', d: 'Template · Utilitas · 2 mnt', kat: 'Utilitas' },
  { t: 'Alur verifikasi identitas pelapor', d: 'SOP · Akun · 3 mnt', kat: 'Administrasi' },
  { t: 'FAQ pengangkutan sampah & jadwal TPS', d: 'FAQ · Kebersihan · 2 mnt', kat: 'Kebersihan' },
  { t: 'Eskalasi gangguan listrik ke PLN wilayah', d: 'SOP · Utilitas · 3 mnt', kat: 'Utilitas' },
  { t: 'Panduan penanganan laporan keamanan', d: 'SOP · Satpol PP · 5 mnt', kat: 'Keamanan' },
  { t: 'Standar SLA & prioritas tiket', d: 'Kebijakan · Umum · 3 mnt', kat: 'Lainnya' },
];

/* ---------- State ---------- */
let me = loadSession();
let view = 'inbox';
let selId = null;
let filter = 'Semua';
let searchQ = '';
let kbQ = '';
let tickets = [];
let config = {};
let escTier = 'L2';

const $ = (id) => document.getElementById(id);

/* ---------- Util ---------- */
function loadSession() { try { return JSON.parse(localStorage.getItem(SESSION_KEY)); } catch { return null; } }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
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
function initials(n) { return String(n || '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase(); }

function statusBadge(st) {
  const c = st === 'Selesai' ? 'var(--green)' : st === 'Diproses' ? 'var(--amber)' : st === 'Diverifikasi' ? 'var(--navy)' : 'var(--teal)';
  return `<span class="badge" style="background:${c};${st === 'Diproses' ? 'color:#12233A' : ''}">${esc(st)}</span>`;
}
function prioHTML(p) {
  const c = p === 'Tinggi' ? 'var(--coral)' : p === 'Sedang' ? 'var(--amber)' : 'var(--green)';
  return `<span style="font-weight:800;color:${c}">${esc(p)}</span>`;
}
function sentBadge(s) {
  const c = s === 'Marah' ? 'var(--coral)' : s === 'Negatif' ? 'var(--amber)' : s === 'Positif' ? 'var(--green)' : '#8A97A8';
  return `<span class="badge" style="background:${c};${s === 'Negatif' ? 'color:#12233A' : ''}">${esc(s || 'Netral')}</span>`;
}
function slaText(c) {
  if (c.status === 'Selesai') return '—';
  const ms = (c.dueAt || 0) - Date.now();
  if (ms <= 0) return '<span style="color:var(--coral);font-weight:800">terlambat</span>';
  const j = Math.floor(ms / 36e5), m = Math.round((ms % 36e5) / 6e4);
  return j > 0 ? `${j}j ${m}m` : `${m}m`;
}
function isLate(c) { return c.status !== 'Selesai' && (c.dueAt || 0) < Date.now(); }
function slaRisk(c) { return c.status !== 'Selesai' && (c.dueAt || 0) - Date.now() < 2 * 36e5; }
function aktif(c) { return c.status !== 'Selesai'; }

/* ---------- Login ---------- */
function initLogin() {
  $('loginUser').innerHTML = AGENTS.map((a) => `<option value="${a.u}">${a.nama} — ${a.tier === 'SPV' ? 'Supervisor' : 'Agen ' + a.tier}</option>`).join('');
  $('loginForm').onsubmit = (e) => {
    e.preventDefault();
    const a = AGENTS.find((x) => x.u === $('loginUser').value);
    const ok = a && $('loginPass').value === (a.pass || a.u);
    $('loginErr').hidden = ok;
    if (!ok) return;
    me = { u: a.u, nama: a.nama, tier: a.tier, role: a.role };
    localStorage.setItem(SESSION_KEY, JSON.stringify(me));
    $('login').hidden = true;
    boot();
  };
}

function logout() {
  localStorage.removeItem(SESSION_KEY);
  location.reload();
}

/* ---------- Render root ---------- */
function render() {
  $('meAv').textContent = initials(me.nama);
  $('meNama').textContent = me.nama;
  $('meTier').textContent = me.tier === 'SPV' ? 'Supervisor' : `Agen ${me.tier}`;
  document.querySelectorAll('#nav a').forEach((a) =>
    a.classList.toggle('on', a.dataset.v === view || (view === 'detail' && a.dataset.v === 'inbox')));
  $('cntInbox').textContent = tickets.filter((t) => t.status === 'Baru').length || '';

  const V = { inbox: viewInbox, detail: viewDetail, mine: viewMine, escalate: viewEscalate, knowledge: viewKnowledge, analytics: viewAnalytics, team: viewTeam, settings: viewSettings };
  // pertahankan draf balasan & posisi scroll chat saat rerender realtime
  const draft = $('wReply')?.value;
  $('main').innerHTML = (V[view] || viewInbox)();
  if (draft && $('wReply')) $('wReply').value = draft;
  bindView();
}

function go(v, id) { if (id !== undefined) selId = id; view = v; render(); window.scrollTo(0, 0); }

/* ---------- Inbox ---------- */
function filteredTickets() {
  let list = tickets;
  if (filter === 'Baru') list = list.filter((t) => t.status === 'Baru');
  if (filter === 'Diproses') list = list.filter((t) => t.status === 'Diverifikasi' || t.status === 'Diproses');
  if (filter === 'Selesai') list = list.filter((t) => t.status === 'Selesai');
  if (filter === 'Terlambat') list = list.filter(isLate);
  if (searchQ) {
    const q = searchQ.toLowerCase();
    list = list.filter((t) => `${t.id} ${t.judul} ${t.kat} ${t.pelaporNama} ${t.desc}`.toLowerCase().includes(q));
  }
  return list;
}
function viewInbox() {
  const list = filteredTickets();
  const rows = list.map((t) => `<tr class="trow" data-open="${t.id}">
    <td style="font-weight:800">#${t.id}</td>
    <td>${esc(t.pelaporNama)}</td>
    <td>${esc(t.judul)}</td>
    <td><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${KAT_COLOR[t.kat] || 'var(--series-6)'};margin-right:6px"></span>${esc(t.kat)}</td>
    <td>${sentBadge(t.sent)}</td>
    <td>${prioHTML(t.prio)}</td>
    <td>${statusBadge(t.status)}</td>
    <td class="muted">${esc(t.assign || '—')}</td>
    <td>${slaText(t)}</td></tr>`).join('');
  return `<div class="wtitle">Inbox · ${list.length} tiket</div>
    <div class="filters">
      ${['Semua', 'Baru', 'Diproses', 'Selesai', 'Terlambat'].map((f) => `<button class="fchip ${filter === f ? 'on' : ''}" data-f="${f}">${f}</button>`).join('')}
      <input class="fsearch" id="inboxQ" placeholder="🔍 Cari ID / subjek / pelapor..." value="${esc(searchQ)}" />
    </div>
    ${rows ? `<div style="overflow-x:auto"><table><thead><tr><th>ID</th><th>Pelapor</th><th>Subjek</th><th>Kategori</th><th>Sentimen</th><th>Prioritas</th><th>Status</th><th>Ditugaskan</th><th>SLA</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="muted" style="font-size:12px;margin-top:10px">Klik tiket untuk membuka layar kerja detail →</p>`
      : `<div class="panel" style="text-align:center;padding:40px"><p class="muted">Tidak ada tiket${filter !== 'Semua' ? ` dengan filter "${filter}"` : ''}. Tiket baru dari aplikasi warga muncul di sini secara realtime.</p></div>`}`;
}

/* ---------- Detail tiket ---------- */
function viewDetail() {
  const t = tickets.find((x) => x.id === selId);
  if (!t) return `<div class="panel">Tiket tidak ditemukan. <a href="#" data-nav="inbox" style="color:var(--teal)">Kembali ke Inbox</a></div>`;
  const others = tickets.filter((x) => x.pelaporId === t.pelaporId && x.id !== t.id);
  const similar = tickets.filter((x) => x.kat === t.kat && x.id !== t.id).slice(0, 3);
  const chat = (t.chat || []).map((m) => `
    <div class="bub ${m.who === 'warga' ? 'warga' : 'agen'}">
      <span class="who">${esc(m.who === 'warga' ? (t.pelaporNama || 'Warga') : (m.name || 'Petugas'))}</span>
      ${esc(m.t)}<span class="at">${fmtJam(m.at)}</span></div>`).join('');
  const tl = (t.timeline || []).slice().sort((a, b) => a.at - b.at);

  return `<div style="margin-bottom:12px"><a href="#" data-nav="inbox" style="color:var(--teal);font-size:13px;font-weight:700;text-decoration:none">‹ Kembali ke Inbox</a></div>
  <div class="grid3">
    <div class="panel">
      <div style="text-align:center">
        <div style="width:64px;height:64px;border-radius:50%;background:var(--navy);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:18px;margin:0 auto">${initials(t.pelaporNama)}</div>
        <b style="display:block;margin-top:8px">${esc(t.pelaporNama)}</b>
        <span class="muted" style="font-size:12px">${esc(t.kat)} · via ${esc(t.channel || 'Aplikasi')}</span>
      </div>
      <div class="lbl">DETAIL PELAPOR</div>
      ${[['Kanal', t.channel || 'Aplikasi'], ['Kontak', t.pelaporKontak || '—'], ['Lokasi', t.lokasi || '—'], ['Total tiket', String(others.length + 1)]]
        .map((r) => `<div style="display:flex;justify-content:space-between;gap:8px;font-size:12.5px;padding:6px 0;border-bottom:1px solid var(--field)"><span class="muted">${r[0]}</span><b style="text-align:right">${esc(r[1])}</b></div>`).join('')}
      <div class="lbl">RIWAYAT PELAPOR</div>
      ${others.slice(0, 4).map((x) => `<div style="font-size:12.5px;padding:3px 0;cursor:pointer" data-open="${x.id}">• #${x.id} · ${esc(x.status)}</div>`).join('') || '<span class="muted" style="font-size:12px">Tiket pertama pelapor ini.</span>'}
      <div class="lbl">LINIMASA</div>
      ${tl.map((e) => `<div class="muted" style="font-size:12px;padding:3px 0">• ${esc(e.t)}<br><span style="font-size:10.5px;opacity:.8">${fmtWaktu(e.at)}</span></div>`).join('')}
    </div>

    <div class="panel">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <b>#${t.id} · ${esc(t.judul)}</b>${statusBadge(t.status)}</div>
      <div style="margin:10px 0">
        <span class="pill ${isLate(t) || slaRisk(t) ? 'warn' : ''}">SLA: ${slaText(t)}</span>
        <span class="pill plain">${esc(t.kat)}</span>
        <span class="pill plain">Prioritas ${esc(t.prio)}</span>
        <span class="pill plain">Tier ${esc(t.tier || 'L1')}</span>
        ${(t.tags || []).map((x) => `<span class="pill plain">#${esc(x)}</span>`).join('')}
      </div>
      <div style="background:var(--card2);border:1px solid var(--border);border-radius:10px;padding:12px;font-size:13px;line-height:1.5">
        ${esc(t.desc) || '<i class="muted">Tanpa deskripsi</i>'}
        ${t.lokasi ? `<div class="muted" style="margin-top:6px;font-size:12px">📍 ${esc(t.lokasi)}</div>` : ''}
        ${t.photo ? `<img src="${t.photo}" alt="foto" style="max-width:100%;border-radius:8px;margin-top:10px" />` : ''}
      </div>
      <div class="lbl">PERCAKAPAN DENGAN PELAPOR</div>
      <div class="chat" id="wChat">${chat || '<span class="muted" style="font-size:12.5px">Belum ada pesan.</span>'}</div>
      <textarea id="wReply" class="reply" placeholder="Tulis balasan ke pelapor..."></textarea>
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
        <button class="fchip" id="btnUseAI" style="border-color:var(--mint);color:#0E5C57;background:var(--mintbg)">✨ Sisipkan saran AI</button>
        <button class="btn" id="btnKirim" style="background:var(--teal);color:#fff;padding:8px 22px;margin-left:auto">Kirim</button>
      </div>
      ${t.rating ? `<div class="pill" style="margin-top:12px">⭐ Warga memberi rating ${t.rating}/5</div>` : ''}
    </div>

    <div class="aipanel">
      <div class="h"><span class="ai">AI</span> AI Assist</div>
      <div class="lab">RINGKASAN</div><div class="box">${esc(summarize(t))}</div>
      <div class="lab">SARAN JAWABAN</div><div class="box" id="aiSug">${esc(suggestReply(t))}</div>
      <div class="lab">AKSI CEPAT</div>
      ${t.status === 'Baru' ? `<button class="aiact" style="background:var(--mint);color:#12233A" data-act="verify">✓ Verifikasi tiket</button>` : ''}
      ${t.assign !== me.nama ? `<button class="aiact" style="background:var(--mint);color:#12233A" data-act="assign">Tugaskan ke saya</button>` : ''}
      ${(t.status === 'Baru' || t.status === 'Diverifikasi') ? `<button class="aiact" style="background:var(--amber);color:#12233A" data-act="process">▶ Mulai proses</button>` : ''}
      ${t.status !== 'Selesai' ? `<button class="aiact" style="background:var(--amber);color:#12233A" data-act="escalate">⤴ Eskalasi tier</button>
      <button class="aiact" style="background:#1E3A57;color:#fff" data-act="tag">Tambah tag</button>
      <button class="aiact" style="background:#1E3A57;color:#fff" data-act="resolve">✔ Tandai selesai</button>` : ''}
      <div class="lab">TIKET SERUPA (${esc(t.kat)})</div>
      <div class="box">${similar.map((x) => `#${x.id}`).join(' · ') || 'Tidak ada pola berulang terdeteksi.'}</div>
    </div>
  </div>`;
}

/* ---------- Aksi tiket ---------- */
/* Aksi tidak menunggu ack server (latency compensation Firestore):
   perubahan langsung tampil dari cache lokal, terkirim saat online. */
function actVerify(t) {
  pushEvent(t.id, { t: `Diverifikasi oleh ${me.nama}`, by: me.nama, at: Date.now(), stage: 2 }, { status: 'Diverifikasi' }).catch(() => {});
  toast(`✓ Tiket <b>#${t.id}</b> diverifikasi`);
}
function actAssign(t, nama = me.nama) {
  pushEvent(t.id, { t: `Ditugaskan ke ${nama}`, by: me.nama, at: Date.now() }, { assign: nama }).catch(() => {});
  toast(`Tiket <b>#${t.id}</b> ditugaskan ke ${nama}`);
}
function actProcess(t) {
  const patch = { status: 'Diproses' };
  if (!t.assign) patch.assign = me.nama;
  pushEvent(t.id, { t: `Mulai diproses oleh ${me.nama}`, by: me.nama, at: Date.now(), stage: 3 }, patch).catch(() => {});
  toast(`▶ Tiket <b>#${t.id}</b> sedang diproses`);
}
function actResolve(t) {
  pushEvent(t.id, { t: `Diselesaikan oleh ${me.nama}`, by: me.nama, at: Date.now(), stage: 4 },
    { status: 'Selesai', resolvedAt: Date.now() }).catch(() => {});
  toast(`✔ Tiket <b>#${t.id}</b> ditandai <b>selesai</b> — warga diminta memberi rating`);
  go('inbox');
}
function actTag(t) {
  const tag = prompt('Tag baru (mis. "berulang", "lapangan"):');
  if (!tag) return;
  patchComplaint(t.id, { tags: [...(t.tags || []), tag.trim().toLowerCase()] }).catch(() => {});
  toast('Tag ditambahkan');
}
function actSend(t) {
  const el = $('wReply'); const v = el.value.trim(); if (!v) return;
  el.value = '';
  pushChat(t.id, { who: 'agen', name: me.nama, t: v, at: Date.now() }).catch(() => {});
  toast('Balasan terkirim ke pelapor');
}

/* ---------- Modal eskalasi ---------- */
function openEsc(t) {
  escTier = t.tier === 'L2' ? 'L3' : 'L2';
  $('escId').textContent = `#${t.id}`;
  $('escModal').hidden = false;
  renderEscTiers();
  $('escBatal').onclick = () => { $('escModal').hidden = true; };
  $('escOk').onclick = () => {
    const alasan = $('escAlasan').value;
    const note = $('escNote').value.trim();
    const spesialis = AGENTS.find((a) => a.tier === escTier);
    pushEvent(t.id, {
      t: `Dieskalasi ke Layer ${escTier.slice(1)} oleh ${me.nama} — ${alasan}${note ? ` · "${note}"` : ''}`,
      by: me.nama, at: Date.now(),
    }, { tier: escTier, assign: spesialis ? spesialis.nama : '', prio: 'Tinggi' }).catch(() => {});
    $('escModal').hidden = true; $('escNote').value = '';
    toast(`⤴ Tiket dieskalasi ke <b>Layer ${escTier.slice(1)}</b> (${spesialis ? spesialis.nama : '—'})`);
  };
}
function renderEscTiers() {
  $('escTiers').innerHTML = ['L2', 'L3'].map((x) => `
    <button type="button" class="tier-btn ${escTier === x ? 'on' : ''}" data-tier="${x}">
      <span class="fc" style="background:${TIER_INFO[x].color}">${x.slice(1)}</span>
      <span><b>Layer ${x.slice(1)}</b><br><small>${TIER_INFO[x].label}</small></span>
    </button>`).join('');
  $('escTiers').querySelectorAll('[data-tier]').forEach((b) => b.onclick = () => { escTier = b.dataset.tier; renderEscTiers(); });
}

/* ---------- Tiket Saya ---------- */
function viewMine() {
  const mineAll = tickets.filter((t) => t.assign === me.nama);
  const mineAct = mineAll.filter(aktif);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const doneToday = mineAll.filter((t) => t.status === 'Selesai' && (t.resolvedAt || 0) >= today.getTime()).length;
  const risk = mineAct.filter(slaRisk).length;
  const rated = mineAll.filter((t) => t.rating > 0);
  const csat = rated.length ? (rated.reduce((s, t) => s + t.rating, 0) / rated.length).toFixed(1) : '—';
  const cap = 20, pct = Math.min(100, Math.round(mineAct.length / cap * 100));
  const kpi = [
    [mineAct.length, 'Tiket aktif saya', 'var(--teal)'],
    [doneToday, 'Selesai hari ini', 'var(--green)'],
    [risk, 'SLA berisiko', 'var(--coral)'],
    [csat, 'CSAT saya', 'var(--amber)'],
  ];
  return `<div class="wtitle">Tiket Saya — ${esc(me.nama)}</div>
    <div class="kpis">${kpi.map((k) => `<div class="kpi"><div class="st" style="background:${k[2]}"></div><div><b>${k[0]}</b><span>${k[1]}</span></div></div>`).join('')}</div>
    <div style="font-weight:800;margin:6px 0 6px">Kapasitas hari ini</div>
    <div style="background:var(--field);border-radius:14px;height:26px;overflow:hidden;position:relative;max-width:640px">
      <div style="width:${pct}%;height:100%;background:var(--series-1);border-radius:14px"></div>
      <span style="position:absolute;left:12px;top:4px;color:${pct > 12 ? '#fff' : 'var(--ink)'};font-size:12px;font-weight:800">${mineAct.length} / ${cap} tiket (${pct}%)</span></div>
    <div style="font-weight:800;margin:18px 0 8px">Tiket aktif saya</div>
    ${mineAct.map((t) => `<div class="ccard" data-open="${t.id}" style="display:flex;justify-content:space-between;align-items:center;gap:10px">
      <span><b>#${t.id}</b> &nbsp; ${esc(t.judul)} <span class="muted" style="font-size:12px">· ${esc(t.kat)}</span></span>
      <span style="display:flex;gap:8px;align-items:center">${statusBadge(t.status)} ${prioHTML(t.prio)}</span></div>`).join('')
      || '<div class="panel"><p class="muted">Belum ada tiket yang ditugaskan ke Anda. Buka Inbox lalu pakai aksi <b>"Tugaskan ke saya"</b>.</p></div>'}`;
}

/* ---------- Eskalasi (daftar) ---------- */
function viewEscalate() {
  const escd = tickets.filter((t) => (t.tier === 'L2' || t.tier === 'L3') && aktif(t));
  const flow = [['L1', TIER_INFO.L1.label], ['L2', TIER_INFO.L2.label], ['L3', TIER_INFO.L3.label]];
  return `<div class="wtitle">Eskalasi antar-tier</div>
    <div class="grid2">
      <div class="panel">
        <b>Tiket tereskalasi aktif (${escd.length})</b>
        <div style="margin-top:10px">
        ${escd.map((t) => `<div class="ccard" data-open="${t.id}" style="display:flex;justify-content:space-between;align-items:center;gap:10px">
          <span><b>#${t.id}</b> &nbsp; ${esc(t.judul)}<br><span class="muted" style="font-size:12px">${esc(t.assign || 'belum ditugaskan')} · ${esc(t.kat)}</span></span>
          <span class="badge" style="background:${TIER_INFO[t.tier].color}">Tier ${t.tier.slice(1)}</span></div>`).join('')
          || '<p class="muted" style="font-size:13px">Belum ada tiket yang dieskalasi. Gunakan aksi <b>"Eskalasi tier"</b> pada detail tiket.</p>'}
        </div>
      </div>
      <div class="panel"><b>Jalur eskalasi</b>
        <div style="margin-top:12px">
        ${flow.map((f, i) => `<div style="display:flex;align-items:center;gap:10px">
          <div style="width:40px;height:40px;border-radius:50%;background:${TIER_INFO[f[0]].color};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800">${f[0]}</div>
          <div style="font-weight:700;font-size:13px">${f[1]}</div></div>${i < 2 ? '<div style="width:2px;height:16px;background:var(--amber);margin:2px 0 2px 19px"></div>' : ''}`).join('')}
        </div>
        <div class="lbl">ATURAN</div>
        <p class="muted" style="font-size:12.5px;line-height:1.5">Eskalasi menaikkan prioritas menjadi <b>Tinggi</b> dan otomatis menugaskan spesialis tier tujuan. SLA: Tinggi ${SLA_JAM.Tinggi} jam · Sedang ${SLA_JAM.Sedang} jam · Rendah ${SLA_JAM.Rendah} jam.</p>
      </div>
    </div>`;
}

/* ---------- Knowledge ---------- */
function viewKnowledge() {
  const t = tickets.find((x) => x.id === selId);
  const q = kbQ.toLowerCase();
  const arts = ARTICLES.filter((a) => !q || `${a.t} ${a.d} ${a.kat}`.toLowerCase().includes(q));
  const sug = t ? ARTICLES.filter((a) => a.kat === t.kat) : ARTICLES.slice(0, 3);
  return `<div class="wtitle">Knowledge Base</div>
    <input class="fsearch" id="kbQ" style="margin:0 0 14px;width:100%;max-width:480px" placeholder="🔍 Cari artikel, SOP, template jawaban..." value="${esc(kbQ)}" />
    <div class="grid2">
      <div>${arts.map((a) => `<div class="ccard" data-art="${esc(a.t)}"><b style="font-size:14px">${esc(a.t)}</b><div class="muted" style="font-size:12px;margin-top:3px">${esc(a.d)}</div></div>`).join('') || '<p class="muted">Tidak ditemukan.</p>'}</div>
      <div class="aipanel"><div class="h"><span class="ai">AI</span> Saran untuk tiket ${t ? `#${t.id}` : 'aktif'}</div>
        ${sug.map((a) => `<div class="box" style="margin-bottom:8px;cursor:pointer" data-art="${esc(a.t)}">${esc(a.t)}</div>`).join('')}
        <p style="color:#9FB0C2;font-size:11px;font-style:italic;margin-top:6px">Relevansi dihitung dari kategori tiket yang terakhir dibuka.</p></div>
    </div>`;
}

/* ---------- Analitik ---------- */
function viewAnalytics() {
  const now = new Date();
  const thisMonth = tickets.filter((t) => { const d = new Date(t.createdAt); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); });
  const done = tickets.filter((t) => t.status === 'Selesai');
  const pctDone = tickets.length ? Math.round(done.length / tickets.length * 100) : 0;
  const resolved = done.filter((t) => t.resolvedAt);
  const avgJam = resolved.length ? (resolved.reduce((s, t) => s + (t.resolvedAt - t.createdAt), 0) / resolved.length / 36e5).toFixed(1) : '—';
  const rated = tickets.filter((t) => t.rating > 0);
  const csat = rated.length ? (rated.reduce((s, t) => s + t.rating, 0) / rated.length).toFixed(1) + '/5' : '—';

  // 7 hari terakhir: tiket masuk per hari (satu seri — slot 1)
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i);
    const next = d.getTime() + 864e5;
    const n = tickets.filter((t) => t.createdAt >= d.getTime() && t.createdAt < next).length;
    days.push({ label: d.toLocaleDateString('id-ID', { weekday: 'short' }), n });
  }
  const mx = Math.max(1, ...days.map((d) => d.n));
  const maxIdx = days.reduce((bi, d, i) => d.n > days[bi].n ? i : bi, 0);

  // distribusi kategori (urutan slot tetap per kategori)
  const total = tickets.length || 1;
  const dist = KAT_ORDER.map((k) => ({ k, n: tickets.filter((t) => t.kat === k).length }))
    .filter((d) => d.n > 0);
  let acc = 0;
  const segs = dist.map((d) => {
    const from = acc / total * 360, to = (acc + d.n) / total * 360;
    acc += d.n;
    // celah 2px (≈2.5°) antar segmen memakai warna permukaan
    return `${KAT_COLOR[d.k]} ${from}deg ${Math.max(from, to - (dist.length > 1 ? 2.5 : 0))}deg, var(--card) ${Math.max(from, to - (dist.length > 1 ? 2.5 : 0))}deg ${to}deg`;
  }).join(',');

  const kpi = [
    [thisMonth.length, 'Tiket bulan ini', 'var(--series-1)'],
    [pctDone + '%', 'Tingkat penyelesaian', 'var(--green)'],
    [avgJam === '—' ? '—' : avgJam + ' jam', 'Rata-rata resolusi', 'var(--navy)'],
    [csat, 'CSAT (rating warga)', 'var(--amber)'],
  ];
  return `<div class="wtitle">Analitik</div>
    <div class="kpis">${kpi.map((k) => `<div class="kpi"><div class="st" style="background:${k[2]}"></div><div><b>${k[0]}</b><span>${k[1]}</span></div></div>`).join('')}</div>
    <div class="grid2">
      <div class="panel"><b>Tiket masuk per hari (7 hari terakhir)</b>
        <div class="bars">${days.map((d, i) => `<div class="b" title="${d.label}: ${d.n} tiket">
          <div class="bar" style="height:${Math.max(2, d.n / mx * 100)}%">${i === maxIdx && d.n > 0 ? `<b>${d.n}</b>` : ''}</div>
          <div class="bl">${d.label}</div></div>`).join('')}</div>
        <details class="tablev"><summary>Lihat sebagai tabel</summary>
          <table><thead><tr><th>Hari</th><th>Tiket masuk</th></tr></thead><tbody>
          ${days.map((d) => `<tr><td>${d.label}</td><td>${d.n}</td></tr>`).join('')}</tbody></table></details>
      </div>
      <div class="panel"><b>Distribusi kategori</b>
        ${dist.length ? `<div class="donut-wrap">
          <div class="donut" style="background:conic-gradient(${segs})"></div>
          <div class="leg">${dist.map((d) => `<div><i style="background:${KAT_COLOR[d.k]}"></i>${d.k}<b>${Math.round(d.n / total * 100)}% (${d.n})</b></div>`).join('')}</div>
        </div>` : '<p class="muted" style="margin-top:10px">Belum ada data.</p>'}
      </div>
    </div>`;
}

/* ---------- Tim (Supervisor) ---------- */
function viewTeam() {
  const tiers = ['L1', 'L2', 'L3'].map((tier) => {
    const ags = AGENTS.filter((a) => a.tier === tier);
    const n = tickets.filter((t) => t.tier === tier && aktif(t)).length;
    const cap = ags.length * 20 || 1;
    const load = Math.round(n / cap * 100);
    return { tier, ags, n, load };
  });
  const riskList = tickets.filter(slaRisk).sort((a, b) => (a.dueAt || 0) - (b.dueAt || 0));
  const rows = AGENTS.filter((a) => a.role === 'agen').map((a) => {
    const act = tickets.filter((t) => t.assign === a.nama && aktif(t));
    const risk = act.filter(slaRisk).length;
    return `<tr><td style="font-weight:800">${a.nama}</td><td>${a.tier}</td>
      <td><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${act.length ? 'var(--green)' : '#8A97A8'};margin-right:6px"></span>${act.length ? 'Aktif' : 'Idle'}</td>
      <td>${act.length}</td><td style="font-weight:800;color:${risk ? 'var(--coral)' : 'var(--green)'}">${risk}</td></tr>`;
  }).join('');
  const unassigned = tickets.filter((t) => !t.assign && aktif(t));

  return `<div class="wtitle">Konsol Supervisor — Tim & Tier</div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:16px">
    ${tiers.map((x) => `<div class="tiercard"><div class="tn" style="background:${TIER_INFO[x.tier].color}">${x.tier.slice(1)}</div>
      <div style="flex:1"><b>Layer ${x.tier.slice(1)}</b><br><span class="muted" style="font-size:12px">${x.n} tiket aktif · ${x.ags.length} petugas</span><br>
      <b style="color:${x.load > 80 ? 'var(--coral)' : 'var(--green)'};font-size:12px">Beban ${x.load}%</b></div></div>`).join('')}</div>
    <div class="grid2">
      <div><b>Petugas</b>
        <div style="overflow-x:auto"><table style="margin-top:8px"><thead><tr><th>Agen</th><th>Tier</th><th>Status</th><th>Tiket aktif</th><th>SLA risiko</th></tr></thead><tbody>${rows}</tbody></table></div></div>
      <div class="alert"><b style="color:var(--coral)">⚠ SLA berisiko (${riskList.length})</b>
        ${riskList.slice(0, 5).map((t) => `<div class="it" data-open="${t.id}">#${t.id} · ${esc(t.judul.slice(0, 40))} · ${slaText(t)} (${t.tier})</div>`).join('') || '<p class="muted" style="font-size:12.5px;margin-top:8px">Aman — tidak ada tiket berisiko.</p>'}
        ${unassigned.length ? `<button class="btn" id="btnBalance" style="background:var(--navy);color:#fff;width:100%;margin-top:12px">Bagikan ${unassigned.length} tiket tanpa petugas (round-robin L1)</button>` : ''}
      </div>
    </div>`;
}

function balanceLoad() {
  const l1 = AGENTS.filter((a) => a.tier === 'L1');
  const unassigned = tickets.filter((t) => !t.assign && aktif(t));
  unassigned.forEach((t, i) => {
    const a = l1[i % l1.length];
    pushEvent(t.id, { t: `Ditugaskan ke ${a.nama} (penyeimbangan beban)`, by: me.nama, at: Date.now() }, { assign: a.nama }).catch(() => {});
  });
  toast(`✓ ${unassigned.length} tiket dibagikan ke tim L1`);
}

/* ---------- Pengaturan ---------- */
function viewSettings() {
  return `<div class="wtitle">Pengaturan</div>
    <div class="grid2">
      <div class="panel">
        <b>📢 Pengumuman untuk warga</b>
        <p class="muted" style="font-size:12.5px;margin:6px 0 10px">Tampil di Beranda aplikasi warga & notifikasi. Kosongkan untuk menyembunyikan.</p>
        <textarea id="cfgAnn" class="reply" style="height:80px" placeholder="mis. Pemeliharaan jaringan air 12–14 Juli">${esc(config.announcement || '')}</textarea>
        <button class="btn primary" id="btnSaveAnn" style="margin-top:10px;width:auto;padding:10px 22px">Simpan pengumuman</button>
      </div>
      <div class="panel">
        <b>Akun & sistem</b>
        ${[['Petugas', `${me.nama} (${me.tier === 'SPV' ? 'Supervisor' : 'Agen ' + me.tier})`],
           ['SLA Tinggi / Sedang / Rendah', `${SLA_JAM.Tinggi}j / ${SLA_JAM.Sedang}j / ${SLA_JAM.Rendah}j`],
           ['Kanal terhubung', 'Aplikasi, WhatsApp, Email, Chatbot'],
           ['Penyimpanan', 'Firestore (realtime, offline-first)']]
          .map((r) => `<div style="display:flex;justify-content:space-between;gap:8px;font-size:13px;padding:9px 0;border-bottom:1px solid var(--field)"><span class="muted">${r[0]}</span><b style="text-align:right">${r[1]}</b></div>`).join('')}
        <button class="btn ghost" id="btnLogout2" style="margin-top:14px">⏻ Keluar dari konsol</button>
      </div>
    </div>`;
}

/* ---------- Binding ---------- */
function bindView() {
  document.querySelectorAll('[data-open]').forEach((el) => el.onclick = () => go('detail', el.dataset.open));
  document.querySelectorAll('[data-nav]').forEach((el) => el.onclick = (e) => { e.preventDefault(); go(el.dataset.nav); });
  document.querySelectorAll('[data-f]').forEach((el) => el.onclick = () => { filter = el.dataset.f; render(); });
  document.querySelectorAll('[data-art]').forEach((el) => el.onclick = () => toast(`📖 Membuka: <b>${el.dataset.art}</b> (artikel demo)`));

  const iq = $('inboxQ');
  if (iq) iq.oninput = () => { searchQ = iq.value; const val = iq.value; render(); const el = $('inboxQ'); el.focus(); el.setSelectionRange(val.length, val.length); };
  const kq = $('kbQ');
  if (kq) kq.oninput = () => { kbQ = kq.value; const val = kq.value; render(); const el = $('kbQ'); el.focus(); el.setSelectionRange(val.length, val.length); };

  if (view === 'detail') {
    const t = tickets.find((x) => x.id === selId);
    if (!t) return;
    const wc = $('wChat'); if (wc) wc.scrollTop = wc.scrollHeight;
    $('btnKirim').onclick = () => actSend(t);
    $('btnUseAI').onclick = () => { $('wReply').value = $('aiSug').textContent.trim(); toast('Saran AI disisipkan ke balasan'); };
    document.querySelectorAll('[data-act]').forEach((b) => b.onclick = () => {
      const act = b.dataset.act;
      if (act === 'verify') actVerify(t);
      if (act === 'assign') actAssign(t);
      if (act === 'process') actProcess(t);
      if (act === 'resolve') actResolve(t);
      if (act === 'tag') actTag(t);
      if (act === 'escalate') openEsc(t);
    });
  }
  const bb = $('btnBalance'); if (bb) bb.onclick = balanceLoad;
  const sa = $('btnSaveAnn');
  if (sa) sa.onclick = () => { saveConfig({ announcement: $('cfgAnn').value.trim() }).catch(() => {}); toast('✓ Pengumuman disimpan — tampil di aplikasi warga'); };
  const lo = $('btnLogout2'); if (lo) lo.onclick = logout;
}

/* ---------- Boot ---------- */
function boot() {
  $('shell').hidden = false;
  document.querySelectorAll('#nav a').forEach((a) => a.onclick = () => go(a.dataset.v));
  $('btnLogout').onclick = logout;
  render();
  Promise.race([ready, new Promise((r) => setTimeout(r, 6000))]).then((u) => {
    if (!u) { toast('⚠ Offline — data akan termuat saat koneksi kembali'); return; }
    onComplaints((list) => { tickets = list; render(); });
    onConfig((cfg) => { config = cfg || {}; if (view === 'settings') render(); });
  });
  // segarkan hitungan SLA tiap menit
  setInterval(() => { if (view === 'inbox' || view === 'team') render(); }, 60_000);
}

initLogin();
if (me) boot(); else $('login').hidden = false;
