# Room QR — Game Multiplayer

Prototype web game multiplayer tanpa laptop:

1. Satu device membuka web ini lalu memilih **Jadi Monitor**.
2. Layar monitor menampilkan QR dan kode room.
3. HP lain scan QR pakai kamera bawaan HP atau tombol **Scan QR** di web ini, isi nama, lalu masuk room.
4. Monitor melihat daftar pemain, ping, dan status siap secara realtime. Ping juga tampil di atas layar pemain dan monitor.
5. Monitor pencet **Mulai game** buat main **Lempar Bom**: 1 map isi 8 karakter, slot kosong diisi bot. Pemegang bom harus menyentuh pemain lain buat mengoper bom sebelum timer habis; yang megang bom pas meledak mati, terakhir yang hidup menang.
6. HP pemain jadi controller joystick (bisa juga WASD/panah), layar monitor jadi map gamenya.

## Teknologi

- HTML, CSS, JavaScript biasa, tanpa proses build.
- PeerJS/WebRTC untuk koneksi realtime HP pemain ke device monitor.
- QRCode.js untuk membuat QR dari link room.
- BarcodeDetector/jsQR + kamera browser untuk scanner QR di dalam web.
- UI compact responsif untuk HP potret/landscape, laptop, PC, dan TV.
- Paling stabil di Chrome; browser Via bisa gagal WebRTC/kamera.
- Siap di-push ke GitHub dan di-deploy sebagai static site di Vercel.

Device monitor berperan sebagai host, jadi halaman monitor harus tetap terbuka selama room dipakai. Kalau monitor ditutup, room ikut tutup.

## Jalanin lokal

```bash
python3 -m http.server 8000
```

Lalu buka `http://localhost:8000`.

## Deploy Vercel

Import repository GitHub ini ke Vercel. Karena ini static site tanpa build step:

- Framework Preset: Other
- Build Command: kosongkan
- Output Directory: kosongkan / root

Setiap push ke branch utama akan deploy otomatis kalau GitHub dan Vercel sudah terhubung.
