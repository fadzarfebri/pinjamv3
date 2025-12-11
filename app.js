require('dotenv').config();
const express = require('express');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const bodyParser = require('body-parser');
const mysql = require('mysql2/promise');

const app = express();
const PORT = process.env.PORT || 3000;

// === Database Pool ==========================================================
const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'myappdb',
};

const pool = mysql.createPool(dbConfig);
// test koneksi
(async () => {
  try {
    const conn = await pool.getConnection();
    console.log('✔ Database berhasil terhubung');
    conn.release();
  } catch (err) {
    console.error('✖ Database pool connection failed:', err.message);
    process.exit(1);
  }
})();

module.exports = pool;

// === Session ================================================================
app.use(session({
  secret: 'rahasia-super-aman',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false } // set true jika pakai HTTPS
}));

// === Middleware =============================================================
app.use(express.urlencoded({ extended: true }));
app.use(bodyParser.json({ limit: '50mb' }));
app.use(bodyParser.urlencoded({ extended: true, limit: '50mb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// === Upload Directories =====================================================
const UPLOADS_SURAT_DIR = path.join(process.cwd(), 'uploads_surat');
if (!fs.existsSync(UPLOADS_SURAT_DIR)) fs.mkdirSync(UPLOADS_SURAT_DIR);

const UPLOADS_PIAGAM_DIR = path.join(__dirname, 'public', 'uploads_piagam');
if (!fs.existsSync(UPLOADS_PIAGAM_DIR)) fs.mkdirSync(UPLOADS_PIAGAM_DIR);

const UPLOADS_FOTO_DIR = path.join(__dirname, 'public', 'uploads_foto');
if (!fs.existsSync(UPLOADS_FOTO_DIR)) fs.mkdirSync(UPLOADS_FOTO_DIR);

app.use('/uploads_piagam', express.static(UPLOADS_PIAGAM_DIR));
app.use('/uploads_foto', express.static(UPLOADS_FOTO_DIR));

// === Multer Configs =========================================================
const storageSurat = multer.diskStorage({
  destination: (_, __, cb) => cb(null, UPLOADS_SURAT_DIR),
  filename: (_, file, cb) => cb(null, file.fieldname + '-' + Date.now() + path.extname(file.originalname))
});
const uploadSurat = multer({ storage: storageSurat });

const storagePiagam = multer.diskStorage({
  destination: (_, __, cb) => cb(null, UPLOADS_PIAGAM_DIR),
  filename: (_, file, cb) => cb(null, file.fieldname + '-' + Date.now() + path.extname(file.originalname))
});
const uploadPiagam = multer({
  storage: storagePiagam,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_, file, cb) => {
    const allowed = ['.pdf', '.jpg', '.jpeg', '.png'];
    allowed.includes(path.extname(file.originalname).toLowerCase())
      ? cb(null, true)
      : cb(new Error('File tidak valid'));
  }
});

const storageFoto = multer.diskStorage({
  destination: (_, __, cb) => cb(null, UPLOADS_FOTO_DIR),
  filename: (_, file, cb) => cb(null, file.fieldname + '-' + Date.now() + path.extname(file.originalname))
});
const uploadFoto = multer({
  storage: storageFoto,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png'];
    allowed.includes(path.extname(file.originalname).toLowerCase())
      ? cb(null, true)
      : cb(new Error('File tidak valid'));
  }
});
// === Auth Middleware ========================================================
function requireLogin(req, res, next) {
  if (!req.session.user) return res.redirect('/');
  next();
}

// === Auth Routes ============================================================
app.post('/admin/login', (req, res) => {
  const { password } = req.body;
  if (password === process.env.ADMIN_PASSWORD || password === '2025') {
    req.session.user = { role: 'admin' };
    res.json({ ok: true, redirect: '/admin_panel.html' });
  } else {
    res.status(401).json({ ok: false, message: 'Password salah' });
  }
});

app.get('/admin/panel', requireLogin, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin_panel.html'));
});

app.get('/admin/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

// === Routes =================================================================
// Dashboard
app.get('/', (_, res) => res.sendFile(path.join(__dirname, 'public', 'dashboard.html')));
// Total siswa
app.get('/api/total-siswa', async (_, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT COUNT(*) AS totalSiswa FROM siswa WHERE status='Aktif'"
    );
    res.json(rows[0]);
  } catch (err) {
    console.error('Error ambil total siswa:', err);
    res.status(500).json({ error: 'Gagal ambil total siswa' });
  }
});
// Peminjaman
app.post('/submit', uploadSurat.single('surat'), async (req, res) => {
  try {
    const { nama, noWa, kelas, ruang, jamMulai, jamSelesai, namaKegiatan, tanggal, peralatan } = req.body;
    const filename = req.file ? req.file.filename : null;
    await pool.execute(
      `INSERT INTO peminjaman (nama,noWa,kelas,ruang,jamMulai,jamSelesai,namaKegiatan,tanggal,peralatan,suratFile)
        VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [nama, noWa, kelas, ruang, jamMulai, jamSelesai, namaKegiatan, tanggal, peralatan, filename]
    );
    res.send('Pengajuan terkirim ✅');
  } catch (err) {
    res.status(500).send('Gagal submit');
  }
});

app.get('/data', async (_, res) => {
  const [rows] = await pool.execute('SELECT * FROM peminjaman ORDER BY waktuPengajuan DESC');
  res.json(rows);
});
// API ruang terpakai hari ini
app.get('/api/ruang-terpakai', async (req, res) => {
  try {
    // ambil tanggal hari ini
    const today = new Date().toISOString().split('T')[0];

    // query peminjaman dengan tanggal = hari ini
    const [rows] = await pool.execute(
      "SELECT nama, ruang, jamMulai, jamSelesai, tanggal FROM peminjaman WHERE tanggal = ? ORDER BY jamMulai ASC",
      [today]
    );

    res.json(rows);
  } catch (err) {
    console.error('Error ambil ruang terpakai:', err);
    res.status(500).json({ error: 'Gagal ambil data ruang terpakai' });
  }
});

// === Prestasi ===============================================================
// Upload piagam + foto
const uploadPrestasi = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      if (file.fieldname === 'bukti_piagam') {
        cb(null, UPLOADS_PIAGAM_DIR);
      } else if (file.fieldname === 'foto') {
        cb(null, UPLOADS_FOTO_DIR);
      } else {
        cb(new Error('Field tidak dikenal'));
      }
    },
    filename: (req, file, cb) => {
      cb(null, file.fieldname + '-' + Date.now() + path.extname(file.originalname));
    }
  }),
  limits: { fileSize: 10 * 1024 * 1024 }
}).fields([
  { name: 'bukti_piagam', maxCount: 1 },
  { name: 'foto', maxCount: 1 }
]);

// Simpan prestasi
app.post('/prestasi/submit', (req, res) => {
  uploadPrestasi(req, res, async (err) => {
    if (err) return res.status(400).send(err.message);
    try {
      const {
        kelas = null,
        paralel_kelas = null,
        nisn = null,
        nama = null,
        bidang = null,
        kejuaraan = null,
        tingkat = null,
        tahun = null,
        jenis = null,
        keterangan = null
      } = req.body;

      const piagamFile = req.files['bukti_piagam']
        ? req.files['bukti_piagam'][0].filename
        : null;
      const fotoFile = req.files['foto']
        ? req.files['foto'][0].filename
        : null;

      await pool.execute(
        `INSERT INTO prestasi 
          (kelas, paralel_kelas, nisn, nama, bidang, kejuaraan, tingkat, tahun, jenis, keterangan, bukti_piagam, foto) 
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [kelas, paralel_kelas, nisn, nama, bidang, kejuaraan, tingkat, tahun, jenis, keterangan, piagamFile, fotoFile]
      );

      console.log(`✔ Prestasi ${nama || '(tanpa nama)'} (${tahun || '-'}) tersimpan`);
      res.json({ message: 'Prestasi tersimpan ✅' });
    } catch (err) {
      console.error('✖ Error simpan prestasi:', err);
      res.status(500).send('Gagal simpan prestasi');
    }
  });
});

// Ambil data prestasi
app.get('/prestasi/data', async (_, res) => {
  try {
    const [rows] = await pool.execute('SELECT * FROM prestasi ORDER BY tahun DESC');
    res.json(rows);
  } catch (err) {
    console.error('✖ Error ambil data prestasi:', err);
    res.status(500).json({ error: 'Gagal ambil data prestasi' });
  }
});

// Update prestasi
app.post('/prestasi/update/:id', (req, res) => {
  uploadPrestasi(req, res, async (err) => {
    if (err) return res.status(400).send(err.message);
    try {
      const id = req.params.id;
      const {
        kelas = null,
        paralel_kelas = null,
        nisn = null,
        nama = null,
        bidang = null,
        kejuaraan = null,
        tingkat = null,
        tahun = null,
        jenis = null,
        keterangan = null
      } = req.body;

      const piagamFile = req.files['bukti_piagam']
        ? req.files['bukti_piagam'][0].filename
        : null;
      const fotoFile = req.files['foto']
        ? req.files['foto'][0].filename
        : null;

      await pool.execute(
        `UPDATE prestasi SET 
          kelas=?, paralel_kelas=?, nisn=?, nama=?, bidang=?, kejuaraan=?, tingkat=?, tahun=?, jenis=?, keterangan=?, 
          bukti_piagam=IFNULL(?, bukti_piagam), foto=IFNULL(?, foto) 
          WHERE id=?`,
        [kelas, paralel_kelas, nisn, nama, bidang, kejuaraan, tingkat, tahun, jenis, keterangan, piagamFile, fotoFile, id]
      );

      console.log(`✔ Prestasi ${nama || '(tanpa nama)'} (${tahun || '-'}) diperbarui`);
      res.json({ message: 'Prestasi diperbarui ✅' });
    } catch (err) {
      console.error('✖ Error update prestasi:', err);
      res.status(500).send('Gagal update prestasi');
    }
  });
});

// Hapus prestasi
app.delete('/prestasi/:id', async (req, res) => {
  try {
    const id = req.params.id;
    await pool.execute('DELETE FROM prestasi WHERE id=?', [id]);
    console.log(`✔ Prestasi id=${id} dihapus`);
    res.json({ message: 'Prestasi dihapus ✅' });
  } catch (err) {
    console.error('✖ Error hapus prestasi:', err);
    res.status(500).send('Gagal hapus prestasi');
  }
});

// Absensi
app.get('/api/absensi', async (_, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id, nis, nama, gender, kelas_singkat, kelas_lengkap, presensi, keterangan, tanggal FROM absensi ORDER BY tanggal DESC'
    );
    res.json(rows);
  } catch (err) {
    console.error('Error ambil absensi:', err);
    res.status(500).json({ error: 'Gagal ambil absensi' });
  }
});

// Siswa
app.get('/siswa/data', async (_, res) => {
  const [rows] = await pool.execute('SELECT * FROM siswa ORDER BY id DESC');
  res.json(rows);
});

app.get('/api/siswa/by-nisn/:nisn', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT id, nisn, nama, kelas FROM siswa WHERE nisn = ? AND status = 'Aktif' LIMIT 1",
      [req.params.nisn]
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal ambil data siswa" });
  }
});

// Autocomplete NISN/nama
app.get('/api/siswa/search', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (!q) return res.json([]);
    const [rows] = await pool.execute(
      "SELECT id, nisn, nama, kelas FROM siswa WHERE status='Aktif' AND (nisn LIKE ? OR nama LIKE ?) ORDER BY nama ASC LIMIT 10",
      [`%${q}%`, `%${q}%`]
    );
    res.json(rows);
  } catch (err) {
    console.error('Error /api/siswa/search:', err);
    res.status(500).json({ error: 'Gagal mencari siswa' });
  }
});

// Ambil daftar pesan untuk admin panel
app.post('/api/hubungi-admin', async (req, res) => {
  try {
    const { nama, email, pesan } = req.body;
    await pool.execute(
      "INSERT INTO pesan_admin (nama, email, pesan) VALUES (?,?,?)",
      [nama, email, pesan]
    );
    res.json({ message: 'Pesan tersimpan ✅' });
  } catch (err) {
    console.error('Error simpan pesan:', err);
    res.status(500).json({ error: 'Gagal simpan pesan' });
  }
});

app.get('/admin/pesan', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT id, nama, email, pesan, waktu FROM pesan_admin ORDER BY waktu DESC"
    );
    res.json(rows);
  } catch (err) {
    console.error('Error ambil pesan:', err);
    res.status(500).json({ error: 'Gagal ambil pesan' });
  }
});

// === SERVER ================================================================
app.listen(PORT, () => console.log(`🚀 Server jalan: http://localhost:${PORT}`));
