# SCMP — Smart Complaint Management Platform

Versi **produksi** dari `SCMP_Simulator.html`: dua aplikasi nyata yang berbagi
satu database cloud **realtime** (Firebase Firestore), siap di-deploy online
seperti https://catatan-keuangan-ebon.vercel.app/.

| Aplikasi | URL | Untuk siapa |
|---|---|---|
| **Aplikasi Warga** (PWA) | `/` | Warga — bisa dipasang di HP, jalan offline |
| **Konsol Agen** | `/admin/` | Petugas L1/L2/L3 & Supervisor |

Laporan yang dikirim warga **langsung muncul** di Inbox konsol agen (realtime),
dan setiap aksi agen (verifikasi, proses, balasan chat, selesai) **langsung
terlihat** di HP warga — linimasa, notifikasi, dan chat dua arah.

## Fitur Aplikasi Warga (PWA)
- **Beranda**: sapaan, pencarian, statistik laporan, kategori cepat,
  pengumuman resmi (diatur dari konsol agen)
- **Lapor**: judul, deskripsi, lokasi, **foto (dikompres otomatis)**, sumber
  laporan, **kirim anonim** — kategori/prioritas/sentimen **diklasifikasi AI**
  otomatis (berbasis aturan, di perangkat)
- **Aduan**: filter status, pencarian, **detail dengan linimasa 4 tahap**
  (Diterima → Diverifikasi → Sedang diproses → Selesai) + jam tiap tahap
- **Chat dengan petugas** dua arah di setiap pengaduan (realtime)
- **SLA**: target selesai per prioritas (Tinggi 4 j · Sedang 24 j · Rendah 48 j)
- **Rating layanan** ⭐ setelah tiket selesai (masuk ke CSAT agen)
- **Notifikasi**: setiap aksi petugas + balasan chat + pengumuman, dengan badge
  jumlah belum dibaca
- **Chatbot asisten** (FAB 💬): jawab status nyata pengaduan Anda, cara lapor,
  dan bisa **membuat tiket** saat Anda ketik "hubungi agen"
- **PWA penuh**: installable di HP, offline-first (service worker + cache
  Firestore), mode gelap otomatis

## Fitur Konsol Agen
- **Login petugas** — Rina/Toni (L1), Sari (L2), Yudi (L3), Supervisor
  (demo: sandi = username, supervisor `admin`/`admin`)
- **Inbox realtime**: filter (Baru/Diproses/Selesai/Terlambat), pencarian,
  kolom sentimen · prioritas · SLA countdown · petugas
- **Layar kerja 3 panel**: profil & riwayat pelapor · percakapan + balasan ·
  **AI Assist** (ringkasan, saran jawaban sekali-klik, tiket serupa)
- **Aksi cepat**: verifikasi, tugaskan ke saya, mulai proses, tambah tag,
  **eskalasi L2/L3** (alasan + catatan, otomatis ke spesialis & prioritas naik),
  tandai selesai
- **Tiket Saya**: KPI pribadi (aktif, selesai hari ini, SLA berisiko, CSAT),
  kapasitas harian
- **Eskalasi**: daftar tiket tereskalasi + jalur tier
- **Knowledge Base**: SOP/template dengan pencarian + saran AI per kategori tiket
- **Analitik** (dihitung dari data nyata): KPI, grafik tiket/hari 7 hari,
  donut distribusi kategori (+ tampilan tabel)
- **Tim (Supervisor)**: beban per tier & per petugas, daftar SLA berisiko,
  tombol **bagi tiket tanpa petugas** (round-robin L1)
- **Pengaturan**: **pengumuman untuk warga** (tampil di Beranda PWA), info SLA

## Database (penting)
Memakai **project Firebase yang sama** dengan Catatan Keuangan — Security Rules
yang sudah terpasang di sana sudah mencakup path yang dipakai SCMP, jadi
**tidak perlu setup apa pun**, langsung jalan. Struktur data:

```
rooms/scmp-kota-7q4dz9km2v/
  transactions/{idPengaduan}   ← dokumen pengaduan (status, chat[], timeline[], foto, rating, ...)
  meta/scmp-config             ← pengumuman & pengaturan bersama
```

Kunci datanya adalah **kode ruang acak** di `shared/store.js` — pola yang sama
dengan Catatan Keuangan. (Nama subkoleksi `transactions` dipertahankan agar
cocok dengan rules yang sudah di-publish; bagi aplikasi ini artinya "tiket".)
`firestore.rules` di folder ini hanya referensi bila kelak ingin project
Firebase terpisah.

## Menjalankan lokal
Service worker & modul ES butuh server (bukan `file://`):

```bash
cd SCMP/app
python -m http.server 8000
```

- Aplikasi warga: http://localhost:8000
- Konsol agen: http://localhost:8000/admin/

## Deploy online (gratis, seperti contoh)
Folder ini 100% statis, tanpa build:

- **Vercel**: `npx vercel` di folder `SCMP/app` (hasil: `https://nama-proyek.vercel.app`)
- **Netlify**: drag & drop folder ke https://app.netlify.com/drop
- **GitHub Pages / Cloudflare Pages** juga bisa

Semua memberi HTTPS sehingga PWA bisa di-install di HP
(Chrome → menu → **"Tambahkan ke Layar Utama"**).

## Alur demo cepat
1. Buka `/` di HP/tab pertama → isi nama → **Buat Pengaduan** (mis. "Jalan
   berlubang dekat lampu merah, berbahaya") → AI menandai Infrastruktur/Tinggi.
2. Buka `/admin/` di tab kedua → login `rina` → tiket sudah ada di Inbox.
3. Klik tiket → **Verifikasi** → **Mulai proses** → kirim balasan (coba
   **✨ Sisipkan saran AI**) → warga melihat status, notifikasi & chat berubah
   seketika.
4. **Tandai selesai** → warga diminta memberi ⭐ → nilai masuk ke CSAT di
   Analitik & Tiket Saya.
5. Login `admin` → tab **Tim** untuk konsol supervisor, **Pengaturan** untuk
   memasang pengumuman yang tampil di Beranda warga.

## Struktur
```
index.html / styles.css / app.js   # Aplikasi Warga (PWA)
admin/                             # Konsol Agen
shared/store.js                    # Lapisan data Firestore (dipakai keduanya)
shared/ai.js                       # Klasifikasi, saran jawaban, chatbot (rule-based)
shared/firebase-config.js          # Konfigurasi project Firebase
manifest.json · sw.js · icons/     # PWA
firestore.rules                    # Referensi rules (tidak wajib dipasang)
```
