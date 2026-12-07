# SIPAS — Sistem Patroli STO

Aplikasi monitoring & eksekusi patroli STO berbasis Node.js, SQLite (`node:sqlite`), React, Tailwind CSS, dan sinkronisasi database Google Sheets.

## Menjalankan Secara Mandiri (Di Luar Antigravity)

```bash
npm install
npm run build
npm start
```

Buka browser ke `http://localhost:3001`.

## Sinkronisasi Penuh ke Google Sheets (Mode Standalone)

Agar proses baca & tulis otomatis ke Google Sheets berjalan lancar tanpa Antigravity:

1. Buka Google Spreadsheet Anda -> **Extensions -> Apps Script**.
2. Salin seluruh isi file `scripts/google-apps-script.gs` ke editor Apps Script (atau salin langsung dari tombol **Pasang Apps Script (Standalone)** di menu **Master STO & Titik** pada website).
3. Klik **Deploy -> New deployment -> Web app**:
   - **Execute as**: Me
   - **Who has access**: Anyone
4. Salin **Web app URL** (`https://script.google.com/macros/s/.../exec`), lalu tempel ke menu **Master STO & Titik -> Pasang Apps Script (Standalone) -> Uji Koneksi & Simpan**.
