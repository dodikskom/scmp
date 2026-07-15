/* ============================================================
   SCMP — lapisan data bersama (Aplikasi Warga & Konsol Agen)
   - Login anonim Firebase + Kode Ruang tersembunyi (pola yang sama
     dengan Catatan Keuangan; kedua aplikasi berbagi satu ruang SCMP)
   - Pengaduan disimpan di rooms/{ROOM}/transactions/{id} — nama
     subkoleksi "transactions" dipertahankan karena Security Rules
     project Firebase ini sudah mengizinkan path tersebut.
   - Offline-first: Firestore persistent cache; tulisan saat offline
     otomatis terkirim begitu koneksi kembali.
   ============================================================ */

import { firebaseConfig } from './firebase-config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, signInAnonymously, onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, collection, doc, setDoc,
  deleteDoc, onSnapshot, arrayUnion,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

// Kode ruang TETAP (tersembunyi) khusus SCMP — kunci data di cloud.
const ROOM = 'scmp-kota-7q4dz9km2v';
const COL = 'transactions';

const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
const db = initializeFirestore(fbApp, { localCache: persistentLocalCache() });

/* Selesai saat berhasil login anonim (atau sesi tersimpan dipulihkan).
   Jika offline pada kunjungan pertama, promise ini menggantung — pemanggil
   sebaiknya memakai Promise.race dengan timeout agar UI tetap tampil. */
export const ready = new Promise((resolve) => {
  onAuthStateChanged(auth, (u) => { if (u) resolve(u); });
  signInAnonymously(auth).catch((e) => console.warn('Sign-in anonim gagal (offline?):', e.code || e));
});

const colRef = () => collection(db, 'rooms', ROOM, COL);
const cRef = (id) => doc(db, 'rooms', ROOM, COL, id);
const metaRef = (id) => doc(db, 'rooms', ROOM, 'meta', id);

/* ---------- Pengaduan ---------- */

// Berlangganan seluruh pengaduan (realtime). cb menerima array terurut terbaru-dulu.
export function onComplaints(cb) {
  return onSnapshot(colRef(), (snap) => {
    const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
    list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    cb(list);
  }, (err) => console.warn('Listener pengaduan error:', err.code || err));
}

export async function addComplaint(c) {
  await setDoc(cRef(c.id), c);
}

export async function patchComplaint(id, patch) {
  await setDoc(cRef(id), { ...patch, updatedAt: Date.now() }, { merge: true });
}

// Tambah pesan chat pada pengaduan. msg: {who:'warga'|'agen'|'bot', name, t, at}
export async function pushChat(id, msg) {
  await setDoc(cRef(id), { chat: arrayUnion(msg), updatedAt: Date.now() }, { merge: true });
}

// Tambah kejadian timeline. ev: {t, by, at}; patch opsional (mis. {status:'Selesai'})
export async function pushEvent(id, ev, patch = {}) {
  await setDoc(cRef(id), { timeline: arrayUnion(ev), ...patch, updatedAt: Date.now() }, { merge: true });
}

export async function deleteComplaint(id) {
  await deleteDoc(cRef(id));
}

/* ---------- Pengaturan bersama (pengumuman, dsb.) ---------- */

export function onConfig(cb) {
  return onSnapshot(metaRef('scmp-config'), (s) => cb(s.exists() ? s.data() : {}),
    (err) => console.warn('Listener config error:', err.code || err));
}

export async function saveConfig(data) {
  await setDoc(metaRef('scmp-config'), { ...data, updatedAt: Date.now() }, { merge: true });
}

/* ---------- Util ---------- */

// ID pengaduan pendek gaya #24817 — digit waktu + acak agar unik antar perangkat.
export function newComplaintId() {
  const t = Date.now().toString().slice(-6);
  const r = Math.floor(Math.random() * 90 + 10);
  return t + r; // 8 digit, ditampilkan sebagai #xxxxxxxx
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}
