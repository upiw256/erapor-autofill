# Pendaftaran dan lisensi e-Rapor AutoFill

Pengguna mendaftar dari extension dengan email dan asal sekolah. Pendaftaran baru hanya mendapat trial 10 siswa. Penjual menyetujui email pembeli melalui endpoint admin; setelah itu pengguna menekan **Daftar / cek akses** lagi dan lisensi aktif otomatis. Pengguna tidak perlu mengetik key.

## Menyiapkan Cloudflare

1. Pasang Node.js dan Wrangler, lalu jalankan `npx wrangler login`.
2. Dari folder `worker`, buat database: `npx wrangler d1 create erapor-licenses`.
3. Salin `database_id` dari output ke `wrangler.toml`.
4. Terapkan skema: `npx wrangler d1 migrations apply erapor-licenses --remote`.
5. Buat token admin server:

   ```powershell
   npx wrangler secret put LICENSE_ADMIN_TOKEN
   ```

   Isi dengan nilai acak panjang. Jangan masukkan token ke file extension atau unggah ke repositori.

6. Deploy: `npx wrangler deploy`.
7. Salin alamat `https://...workers.dev` hasil deploy ke `LICENSE_API_URL` di `license-config.js`, lalu muat ulang extension.

## Menyetujui dan mencabut akses

Untuk panel web Node.js yang lebih mudah, lihat [`../admin-dashboard/README.md`](../admin-dashboard/README.md). Panel memerlukan Worker terbaru yang sudah di-deploy agar endpoint daftar pendaftar tersedia.

Setujui pembeli dengan email dan nama sekolah. Ini dapat dilakukan sebelum atau sesudah pengguna mendaftar:

```powershell
Invoke-RestMethod -Method Post -Uri 'https://NAMA-WORKER.workers.dev/admin/registrations/approve' -Headers @{ Authorization = 'Bearer TOKEN_ADMIN_ANDA' } -ContentType 'application/json' -Body '{"email":"guru@sekolah.sch.id","school":"Nama Sekolah"}'
```

Cabut akses:

```powershell
Invoke-RestMethod -Method Post -Uri 'https://NAMA-WORKER.workers.dev/admin/registrations/revoke' -Headers @{ Authorization = 'Bearer TOKEN_ADMIN_ANDA' } -ContentType 'application/json' -Body '{"email":"guru@sekolah.sch.id"}'
```

## Cara kerja trial

Semua pengguna harus mendaftar lewat extension. Email yang belum disetujui hanya dapat memakai maksimal 10 NISN unik untuk autofill. Impor lebih besar memerlukan persetujuan aktif dari Worker. Pengecekan lisensi memerlukan koneksi internet. Trial dihitung di penyimpanan lokal extension; penghapusan atau pemasangan ulang extension dapat mengatur ulang hitungan. Pendaftaran belum memakai kode verifikasi email, jadi persetujuan harus diberikan hanya untuk email pembeli yang benar.
