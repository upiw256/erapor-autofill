# Dashboard admin

Panel ini dipakai untuk menyetujui atau mencabut akses pendaftar. Node.js meneruskan permintaan ke Cloudflare Worker; token Worker hanya ada di konfigurasi server.

## Menjalankan di komputer sendiri

1. Pastikan Worker sudah di-deploy dan database D1 sudah mendapat migrasi `0002_create_registrations.sql`. Dari folder `worker`, jalankan `npx wrangler d1 migrations apply erapor-licenses --remote` lalu `npx wrangler deploy`.
2. Dari folder ini, salin konfigurasi contoh:

   ```powershell
   Copy-Item .env.example .env
   ```

3. Edit `.env` dan isi:
   - `ADMIN_USER` dan `ADMIN_PASSWORD` untuk login dashboard.
   - `LICENSE_WORKER_URL` dengan alamat Worker, misalnya `https://erapor-license.nama-akun.workers.dev`.
   - `LICENSE_ADMIN_TOKEN` dengan nilai yang sama seperti secret `LICENSE_ADMIN_TOKEN` di Cloudflare.
4. Jalankan `npm start`, lalu buka `http://127.0.0.1:8788`.

Tidak ada paket npm tambahan yang diperlukan. `.env` berisi rahasia; jangan unggah atau bagikan file tersebut.

## Menaruh di server

Jalankan Node di belakang reverse proxy HTTPS, misalnya Nginx atau Caddy. Biarkan `HOST=127.0.0.1`, arahkan proxy ke port `8788`, lalu ubah `COOKIE_SECURE=true`. Jika platform hosting memerlukan bind ke semua interface, atur `HOST=0.0.0.0` dan batasi akses port melalui firewall. Gunakan password admin yang panjang dan unik.

Dashboard menampilkan hingga 500 pendaftar terbaru. Email yang belum ada di tabel bisa disetujui langsung melalui form; email dan sekolah itu akan terdaftar sebagai lisensi aktif.

## Menjalankan dengan Docker

Salin `docker-compose.yml`, `Dockerfile`, `.dockerignore`, `server.js`, dan `.env` ke folder aplikasi di server. Jangan masukkan `.env` ke image atau repositori. Pastikan `.env` berisi nilai production untuk `ADMIN_USER`, `ADMIN_PASSWORD`, `LICENSE_WORKER_URL`, dan `LICENSE_ADMIN_TOKEN`.

Bangun dan jalankan:

```sh
docker compose up -d --build
```

Container mendengarkan pada `127.0.0.1:8788` di server. Arahkan reverse proxy HTTPS di server ke alamat tersebut. Cookie secure aktif di Docker, jadi buka dashboard melalui HTTPS. Untuk melihat log atau menghentikannya:

```sh
docker compose logs -f admin-dashboard
docker compose down
```

Jika reverse proxy berjalan di container lain, tempatkan kedua container pada Docker network yang sama dan proxy ke `admin-dashboard:8788`; sesuaikan mapping `ports` agar dashboard tidak dibuka langsung ke internet.
