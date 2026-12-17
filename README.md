# Room QR — Game Multiplayer

Web game multiplayer tanpa laptop:

1. Satu device membuka web ini lalu memilih **Jadi Monitor**.
2. Layar monitor menampilkan QR dan kode room.
3. HP lain scan QR pakai kamera bawaan HP atau tombol **Scan QR** di web ini, isi nama, lalu masuk room.
4. Monitor melihat daftar pemain, ping, dan status siap secara realtime. Ping juga tampil di atas layar pemain dan monitor.
5. Pemain pertama yang berhasil masuk jadi **host** 👑. Kalau host keluar, pemain berikutnya otomatis jadi host.
6. Host bisa pencet **Sembunyikan QR** dari HP-nya (monitor juga bisa). Saat QR disembunyikan, monitor menampilkan katalog pilihan game ala console party game.
7. Host memilih game lalu pencet mulai dari HP-nya. Game yang sudah siap adalah **Lempar Bom**: 1 map isi 8 karakter, slot kosong diisi bot. Pemegang bom harus menyentuh pemain lain buat mengoper bom sebelum timer habis; yang megang bom pas meledak mati, terakhir yang hidup menang.
10. HP pemain jadi controller joystick (bisa juga WASD/panah), layar monitor jadi map gamenya.
11. Monitor bisa ditutup pakai tombol **×** buat balik ke home; room ikut ditutup buat semua pemain.

## Teknologi

- **Vite** buat dev server dan build production.
- **TypeScript** buat logika room, controller, scanner, dan game.
- **Tailwind CSS** buat utility styling, digabung CSS komponen buat layout game/joystick yang spesifik.
- PeerJS/WebRTC untuk koneksi realtime HP pemain ke device monitor.
- `qrcode` untuk membuat QR dari link room.
- BarcodeDetector/jsQR + kamera browser untuk scanner QR di dalam web.
- UI compact responsif untuk HP potret/landscape, laptop, PC, dan TV.
- Paling stabil di Chrome; browser Via bisa gagal WebRTC/kamera.

Device monitor berperan sebagai host, jadi halaman monitor harus tetap terbuka selama room dipakai. Kalau monitor ditutup, room ikut tutup.

## Struktur kode

- `src/main.ts` — alur monitor/pemain, koneksi PeerJS, lobby, dan ping.
- `src/game.ts` — game Lempar Bom, bot, arena, dan render canvas.
- `src/games.ts` — katalog game siap main dan dummy.
- `src/controller.ts` — joystick HP dan kontrol keyboard.
- `src/scanner.ts` — scanner QR pakai kamera.
- `src/types.ts` — tipe pesan jaringan dan data game.
- `src/utils.ts` — helper DOM, kode room, nama, dan link.
- `src/style.css` — Tailwind dan CSS komponen.

## Jalanin lokal

```bash
npm install
npm run dev
```

Lalu buka alamat lokal yang ditampilkan Vite.

Cek tipe dan build production:

```bash
npm run typecheck
npm run build
```

## Deploy Vercel

Import repository GitHub ini ke Vercel. Vercel akan mendeteksi Vite:

- Build Command: `npm run build`
- Output Directory: `dist`

Setiap push ke branch utama akan deploy otomatis kalau GitHub dan Vercel sudah terhubung.
