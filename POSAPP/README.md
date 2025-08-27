### `POSAPP/README.md`
```md
# POS Android App

## Build
- Android Studio Jellyfish / KTS / minSdk 24
- Base URL dev: `Network.api("http://10.0.2.2:4000")` (emulator). Untuk device fisik: pakai IP server LAN.

## Fitur Sprint 2
- Login (JWT) / Logout
- Pull sync → cache Room → tampil produk
- Cursor disimpan (jika server kirim)
- WorkManager untuk sync (401 tidak retry)

## Troubleshooting
- 401 saat sync → login ulang / cek token
- Tidak satu jaringan → login menunjukkan pesan khusus (Sprint 3)
