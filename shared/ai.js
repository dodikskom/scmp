/* ============================================================
   SCMP — modul "AI" berbasis aturan (berjalan di perangkat)
   Klasifikasi kategori, sentimen, prioritas, saran jawaban,
   ringkasan tiket, dan balasan chatbot. Tanpa server, tanpa biaya.
   ============================================================ */

export const KATEGORI = ['Infrastruktur', 'Utilitas', 'Kebersihan', 'Administrasi', 'Keamanan', 'Lainnya'];

const KAT_KEYWORDS = {
  Infrastruktur: ['jalan', 'lubang', 'berlubang', 'jembatan', 'trotoar', 'lampu jalan', 'pju', 'drainase', 'gorong', 'aspal', 'rusak', 'banjir'],
  Utilitas: ['air', 'pdam', 'tagihan', 'listrik', 'pln', 'meteran', 'gas', 'internet', 'pipa', 'bocor', 'mati lampu', 'padam'],
  Kebersihan: ['sampah', 'kebersihan', 'bau', 'limbah', 'kotor', 'tps', 'angkut', 'selokan'],
  Administrasi: ['ktp', 'kk', 'surat', 'izin', 'antre', 'antri', 'layanan', 'loket', 'petugas', 'pelayanan', 'dokumen', 'akta'],
  Keamanan: ['maling', 'curi', 'begal', 'ribut', 'keamanan', 'parkir liar', 'tawuran', 'kebakaran', 'pungli'],
};

const NEGATIF = ['rusak', 'mati', 'bocor', 'kotor', 'lama', 'lambat', 'buruk', 'kecewa', 'tidak sesuai', 'menumpuk', 'gagal', 'hilang', 'macet'];
const MARAH = ['marah', 'parah', 'bahaya', 'berbahaya', 'darurat', 'celaka', 'kecelakaan', 'sudah berkali', 'tidak becus', 'payah', 'segera', 'gawat'];
const POSITIF = ['terima kasih', 'makasih', 'bagus', 'ramah', 'puas', 'cepat', 'mantap', 'apresiasi', 'baik sekali'];

function hitKeywords(text, words) {
  let n = 0;
  for (const w of words) if (text.includes(w)) n++;
  return n;
}

// Klasifikasi otomatis dari judul + deskripsi → { kat, sent, prio }
export function classify(judul, desc, katManual) {
  const text = `${judul} ${desc}`.toLowerCase();

  let kat = katManual || 'Lainnya';
  if (!katManual) {
    let best = 0;
    for (const k of Object.keys(KAT_KEYWORDS)) {
      const n = hitKeywords(text, KAT_KEYWORDS[k]);
      if (n > best) { best = n; kat = k; }
    }
  }

  let sent = 'Netral';
  if (hitKeywords(text, POSITIF) > 0) sent = 'Positif';
  if (hitKeywords(text, NEGATIF) > 0) sent = 'Negatif';
  if (hitKeywords(text, MARAH) > 0) sent = 'Marah';

  let prio = 'Rendah';
  if (sent === 'Negatif' || kat === 'Infrastruktur' || kat === 'Utilitas') prio = 'Sedang';
  if (sent === 'Marah' || kat === 'Keamanan' || hitKeywords(text, ['bahaya', 'berbahaya', 'darurat', 'kebakaran', 'banjir', 'kecelakaan']) > 0) prio = 'Tinggi';
  if (sent === 'Positif') prio = 'Rendah';

  return { kat, sent, prio };
}

// Batas SLA (jam) per prioritas
export const SLA_JAM = { Tinggi: 4, Sedang: 24, Rendah: 48 };

const DINAS = {
  Infrastruktur: 'Dinas Pekerjaan Umum',
  Utilitas: 'PDAM / PLN wilayah',
  Kebersihan: 'Dinas Lingkungan Hidup',
  Administrasi: 'Dinas Kependudukan',
  Keamanan: 'Satpol PP / Kepolisian',
  Lainnya: 'dinas terkait',
};

// Saran jawaban untuk agen, sesuai kategori & status tiket
export function suggestReply(c) {
  const d = DINAS[c.kat] || DINAS.Lainnya;
  if (c.status === 'Baru') {
    return `Terima kasih atas laporannya, ${c.anon ? 'Bapak/Ibu' : c.pelaporNama}. Laporan Anda (#${c.id}) sudah kami terima dan sedang diverifikasi. Kami teruskan ke ${d} untuk ditindaklanjuti dalam ${SLA_JAM[c.prio] || 24} jam ke depan.`;
  }
  if (c.status === 'Selesai') {
    return `Laporan #${c.id} telah selesai ditangani. Terima kasih sudah membantu kami memperbaiki layanan. Mohon kesediaannya memberi rating di aplikasi. 🙏`;
  }
  return `Update laporan #${c.id}: tim ${d} sedang menindaklanjuti di lapangan. Kami akan menginformasikan perkembangan berikutnya melalui aplikasi ini.`;
}

// Ringkasan singkat tiket untuk panel AI Assist
export function summarize(c) {
  const umur = Math.max(1, Math.round((Date.now() - (c.createdAt || Date.now())) / 36e5));
  return `${c.judul}. Kategori ${c.kat}, sentimen ${(c.sent || 'netral').toLowerCase()}, prioritas ${(c.prio || 'sedang').toLowerCase()}. Masuk via ${c.channel || 'Web'} ${umur} jam lalu${c.anon ? ', pelapor anonim' : ''}. Rujukan penanganan: ${DINAS[c.kat] || DINAS.Lainnya}.`;
}

// Balasan chatbot warga. ctx = { complaints, onTicket } — data nyata pengguna.
export function botReply(text, ctx = {}) {
  const t = text.toLowerCase();
  const list = ctx.complaints || [];
  const aktif = list.find((c) => c.status !== 'Selesai');

  if (t.includes('status') || t.includes('sampai mana') || t.includes('perkembangan')) {
    if (!list.length) return 'Anda belum memiliki pengaduan. Tekan tombol <b>Buat Pengaduan</b> di Beranda untuk melapor.';
    if (aktif) return `Pengaduan <b>#${aktif.id}</b> (${aktif.judul}) saat ini berstatus <b>${aktif.status}</b>. Buka menu <b>Aduan</b> untuk melihat linimasa lengkapnya.`;
    return `Semua pengaduan Anda sudah <b>Selesai</b> 🎉 — total ${list.length} laporan. Terima kasih!`;
  }
  if (t.includes('cara') || t.includes('lapor')) {
    return 'Mudah! Tekan tombol <b>Buat Pengaduan</b> di Beranda, isi judul & deskripsi, lalu kirim. AI kami akan mengklasifikasikan kategori, prioritas, dan sentimennya secara otomatis.';
  }
  if (t.includes('agen') || t.includes('hubungi') || t.includes('petugas') || t.includes('manusia')) {
    return ctx.onTicket
      ? 'Baik, saya buatkan tiket dan teruskan ke petugas (Layer 1). Petugas akan membalas lewat chat di detail pengaduan Anda.'
      : 'Untuk berbicara dengan petugas, buka detail pengaduan Anda di menu <b>Aduan</b> lalu kirim pesan pada kolom chat — petugas akan membalas di sana.';
  }
  if (t.includes('lama') || t.includes('kapan') || t.includes('estimasi')) {
    return 'Target layanan (SLA) kami: prioritas <b>Tinggi 4 jam</b>, <b>Sedang 24 jam</b>, <b>Rendah 48 jam</b> sejak laporan diverifikasi.';
  }
  if (t.includes('terima kasih') || t.includes('makasih')) return 'Sama-sama! Ada lagi yang bisa saya bantu? 😊';
  if (t.includes('halo') || t.includes('hai') || t.includes('hi')) return 'Halo! Saya asisten SCMP. Tanyakan <b>status pengaduan</b>, <b>cara lapor</b>, atau ketik <b>hubungi agen</b>.';
  return 'Saya catat, ya. Anda bisa cek status di menu <b>Aduan</b>, atau ketik <b>hubungi agen</b> untuk berbicara dengan petugas.';
}
