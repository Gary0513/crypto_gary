# Frontend Dashboard - Crypto Screener & Trading Journal

Paket ini berisi file tampilan antarmuka (Frontend) yang siap digabungkan ke dalam folder proyek Next.js backend Anda.

## Cara Memasang ke Proyek Anda
1. Salin seluruh isi folder `app/` (`layout.js`, `page.js`, dan `globals.css`) ke dalam folder `app/` di proyek Next.js Anda.
2. Salin `tailwind.config.js`, `postcss.config.js`, dan `package.json` ke folder utama proyek (sejajar dengan `next.config.mjs`).
3. Jalankan perintah berikut di terminal VS Code untuk menginstal ikon (`lucide-react`) dan Tailwind CSS:
   ```bash
   npm install
   ```
4. Jalankan server pengembangan:
   ```bash
   npm run dev
   ```
5. Buka `http://localhost:3000` di browser.

## Fitur di Dalam Frontend
- **Tab Screener:** Pemindai otomatis 2 kolom (Peluang Naik & Peluang Turun), pilihan timeframe (`5m`, `15m`, `1h`, `4h`, `1d`), auto-refresh 15 detik, dan tombol cepat **Catat BUY / SELL**.
- **Tab Jurnal:** Menampilkan riwayat posisi dari tabel `jurnal_trading` Neon, form input manual, serta fitur **Tutup Posisi** yang otomatis menghitung persentase Profit/Loss.
- **Tab Watchlist:** Menambah dan menghapus simbol koin favorit dari tabel `watchlist_koin` Neon.
