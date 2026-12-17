# Room QR — Game Multiplayer

Web game multiplayer tanpa laptop:

1. Satu device membuka web ini lalu memilih **Jadi Monitor**.
2. Monitor tampil full layar landscape dengan katalog game sederhana. QR muncul sebagai popup full layar.
3. HP lain scan QR pakai kamera bawaan HP atau tombol **Scan QR** di web ini, isi nama, lalu masuk room.
4. Pemain pertama yang berhasil masuk jadi **host** 👑. Kalau host keluar, pemain berikutnya otomatis jadi host.
5. Daftar pemain di monitor hanya icon lingkaran. HP host hanya gamepad: D-pad kiri buat memilih game, A buat PLAY, B buat QR. HP pemain lain hanya tulisan Waiting.
6. **Lempar Bom** sudah siap dimainkan; Balapan Mini, Tebak Kata, Arena Neon, dan Quiz Cepat masih dummy buat coba-coba menu.
7. Saat PLAY, HP pemain jadi controller joystick (bisa juga WASD/panah), layar monitor jadi map gamenya.
8. Monitor bisa ditutup pakai tombol **×** buat balik ke home; room ikut ditutup buat semua pemain.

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
