# LaVazule Music

Web player musik untuk **Speaker Server** (mpv + ALSA, misalnya STB Armbian dengan speaker AUX) dan **perangkat browser**. Semua perangkat di jaringan memakai satu sesi global: pilih output Speaker Server atau browser/tab mana pun yang terhubung, dan pindahkan pemutaran tanpa kehilangan lagu, antrean, maupun posisi.

Playlist disimpan lokal di server. Playlist publik YouTube/YouTube Music dan Spotify dapat diimpor tanpa login, cookie, API key, atau langganan Premium. Semua audio diputar dari YouTube melalui `yt-dlp`.

## Fitur

- **Satu sesi global** untuk antrean, lagu aktif, posisi, shuffle, repeat, volume, dan output melalui HTTP API + WebSocket.
- **Output fleksibel**:
  - **Speaker Server**: `mpv` dengan perangkat audio server yang dideteksi otomatis. Perangkat dipilih di **Pengaturan** dan pilihan disimpan di `settings.json`.
  - **Perangkat browser**: semua tab yang terhubung dapat menjadi output, termasuk dipilih dari jarak jauh. Jika autoplay diblokir, tab tujuan menampilkan tombol **Aktifkan audio** dan remote menampilkan status **Menunggu aktivasi**.
- **Pencarian dan streaming YouTube** melalui `yt-dlp`, dengan proxy `Range`, retry, dan resolve ulang URL stream.
- **Normalisasi loudness** aktif secara default untuk Speaker Server dan perangkat browser: target default −16 LUFS dan true peak −1,5 dBTP, dengan gain statis per lagu serta cache persisten di `loudness.json`.
- **Playlist lokal**: buat, ubah nama, sematkan, tambah/hapus lagu, dan hapus playlist.
- **Impor playlist publik**: YouTube/YouTube Music (maksimal 500 lagu) dan Spotify publik (maksimal 1000 lagu; fallback embed 100 lagu). Playlist impor dapat di-refresh.
- **Autentikasi opsional**: passcode `APP_PASSCODE`, cookie sesi HttpOnly bertanda tangan HMAC, dan rate limit login.
- **Siap Docker**: image multi-stage untuk `amd64`, `arm64`, dan `armv7`, compose mode browser, serta override audio server (`docker-compose.stb.yml`).

## Arsitektur

| Bagian | Teknologi |
| --- | --- |
| Backend | Node.js 22 (ESM), Express 5, `ws`, `node:test` |
| Frontend | React 19, Vite 7, Tailwind CSS 3, Zustand, React Router, `lucide-react` |
| Media | `yt-dlp`, `ffmpeg`, `mpv` + ALSA untuk Speaker Server |
| Impor Spotify | Endpoint embed publik + GraphQL `pathfinder`; fallback ke data embed |
| Deployment | Docker multi-stage, Docker Compose, volume `lavazule-music-data` |

**Alur singkat**

1. Browser memuat UI hasil build Vite dari Express dan membuka WebSocket `/ws`.
2. Semua aksi (`play`, `pause`, `next`, `seek`, pilih output, volume, shuffle, repeat) diproses oleh mesin pemutaran di server.
3. Output Speaker Server menjalankan `mpv` dengan perangkat audio terpilih. Output browser memuat `/api/stream/:videoId` pada elemen `<audio>` di tab target.
4. Server me-resolve URL YouTube melalui `yt-dlp`, menyimpan cache sementara, dan memperbarui URL yang kedaluwarsa.

**Struktur proyek**

```text
LaVazule-music/
├── server/                  # Express, WebSocket, auth, playback, audio, mpv, yt-dlp
├── src/                     # Frontend React (pages, components, store, lib)
├── tests/                   # Unit dan integration test (node --test)
├── scripts/deploy-stb.sh    # Deploy opsional ke server via SSH + tar
├── Dockerfile
├── docker-compose.yml       # Mode browser saja (AUDIO_DEVICE=null)
├── docker-compose.stb.yml   # Override Speaker Server: /dev/snd + grup audio
├── .env.example
└── package.json
```

## Prasyarat

- **Node lokal**: Node.js >= 22 dan npm.
- **Media lokal**: `yt-dlp` di `PATH` (versi default `2026.08.19`). Untuk Speaker Server, `mpv` dan akses perangkat audio.
- **Docker**: Docker Engine + Docker Compose plugin. Image sudah membawa `yt-dlp`, `mpv`, dan `ffmpeg`.
- **Jaringan**: perangkat pengendali dan server berada di LAN yang sama atau terhubung melalui reverse proxy/tunnel. Server membutuhkan akses internet ke YouTube dan Spotify.

## Menjalankan Lokal

```bash
cd LaVazule-music
npm install
cp .env.example .env
```

Isi minimal `APP_PASSCODE` di `.env`. Jika kosong, autentikasi nonaktif dan siapa pun di jaringan dapat mengendalikan pemutar.

Mode pengembangan:

```bash
npm run dev
```

- API + WebSocket: `http://0.0.0.0:3001`
- Vite dev server: `http://0.0.0.0:5173` (mem-proxy `/api` dan `/ws` ke port `3001`)

Jika `PORT` API diubah, sesuaikan `VITE_API_TARGET` (default `http://127.0.0.1:3001`) atau jalankan `npm run dev:server` dan `npm run dev:web` secara terpisah.

Mode produksi lokal:

```bash
npm run build
npm start
```

Buka `http://localhost:8787` atau `http://IP-KOMPUTER:8787`. Server melayani API, WebSocket, dan file statis dari `dist/`. Jika `dist/` belum ada, endpoint non-API mengembalikan HTTP 503.

| Perintah | Kegunaan |
| --- | --- |
| `npm run dev` | API dev (3001) + Vite (5173) |
| `npm run dev:server` | Hanya API dev |
| `npm run dev:web` | Hanya Vite dev server |
| `npm run build` | Build frontend ke `dist/` |
| `npm start` | Jalankan server produksi |
| `npm test` | Jalankan seluruh test |
| `npm run check` | Cek sintaks modul server utama |

### Speaker Server di Node lokal

`AUDIO_DEVICE` menentukan output Speaker Server:

- `auto` (default): deteksi otomatis melalui `mpv --audio-device=help`, dengan fallback `/proc/asound`. Kandidat analog diprioritaskan; HDMI/digital dilewati bila ada kandidat analog.
- `null`: Speaker Server nonaktif; hanya output browser.
- Nama perangkat, misalnya `alsa/plughw:0,0`.

Pilihan di **Pengaturan → Output audio** disimpan ke `data/settings.json` dan mengalahkan nilai env. Jika perangkat tersimpan hilang, server menandai Speaker Server tidak tersedia dan tidak berpindah perangkat secara diam-diam. Gunakan **Deteksi ulang** atau pilih perangkat lain.

`FORCE_SERVER_AUDIO=1` dapat dipakai untuk pengujian tanpa cek `/dev/snd`; alias lama `FORCE_STB=1` tetap didukung.

## Docker

### Mode browser saja

Cocok untuk PC/laptop atau server tanpa perangkat audio.

```bash
cp .env.example .env
# opsional: isi APP_PASSCODE di .env
docker compose up -d --build
docker compose logs -f app
```

Buka `http://localhost:8787` atau `http://IP-MESIN:8787`. Hentikan dengan `docker compose down`. Perintah tersebut tidak menghapus volume `lavazule-music-data`; hindari `down -v` kecuali data memang ingin dihapus.

Detail image:

- Build multi-stage: Vite build, dependensi produksi, lalu runtime `node:22-bookworm-slim`.
- Paket runtime: `mpv`, `ffmpeg`, `tini`, `ca-certificates`, `curl`, `unzip`.
- `yt-dlp` diunduh sesuai `TARGETARCH` (`amd64`, `arm64`, `armv7`) dan dapat diperbarui melalui build arg `YTDLP_VERSION`.
- Proses berjalan sebagai user non-root `node`; `tini` menjadi PID 1; healthcheck memanggil `/api/health`.
- Volume `lavazule-music-data` dipasang ke `/app/data` (playlist, settings, dan `.secret` bila `APP_SECRET` kosong).
- Port container selalu `8787`; port host diatur melalui `HOST_PORT`. Tag image diatur melalui `IMAGE_TAG`.

### Deploy ke STB/server audio

Target: server dengan akses ALSA (`/dev/snd`) dan speaker pada jack AUX. Prasyarat: Docker + Compose plugin tersedia dan port host bebas.

**1. Siapkan `.env` di server**

```bash
ssh -p 22 root@IP-SERVER 'mkdir -p /opt/lavazule-music'
ssh -p 22 root@IP-SERVER 'cat > /opt/lavazule-music/.env' <<'EOF'
APP_PASSCODE=ganti-dengan-passcode-yang-kuat
APP_SECRET=
TZ=Asia/Jakarta
HOST_PORT=8787
IMAGE_TAG=latest
AUDIO_GID=29
AUDIO_DEVICE_SERVER=auto
EOF
```

- `APP_SECRET` boleh kosong; server membuat secret acak di `/app/data/.secret`. Jika diisi, minimal 16 karakter. Mengganti secret membatalkan semua sesi login.
- `AUDIO_GID` harus sama dengan GID grup audio host. Cek dengan `getent group audio` atau `stat -c '%g' /dev/snd`.
- `AUDIO_DEVICE_SERVER=auto` memilih perangkat analog pertama. Nilai konkret seperti `alsa/plughw:0,0` juga dapat dipakai, atau pilih melalui **Pengaturan**. Alias lama `AUDIO_DEVICE_STB` tetap dikenali jika `AUDIO_DEVICE_SERVER` kosong.
- Ubah `HOST_PORT` jika `8787` sudah dipakai layanan lain.

**2. Salin proyek dan jalankan**

Opsi A, script deploy dari komputer pengembangan (SSH + tar, tanpa `rsync`):

```bash
STB_HOST=IP-SERVER STB_PORT=22 STB_USER=root ./scripts/deploy-stb.sh
```

Script mengirim proyek tanpa `node_modules`, `dist`, `data`, `.git`, `.env`, `tests`, atau arsip, lalu menjalankan build dan compose di `REMOTE_DIR` (default `/opt/lavazule-music`). File `.env` harus sudah ada di tujuan.

Opsi B, manual di server:

```bash
cd /opt/lavazule-music
docker compose -f docker-compose.yml -f docker-compose.stb.yml up -d --build
```

Opsi C, prebuilt image untuk server dengan RAM terbatas:

```bash
# Di mesin build:
docker buildx build --platform linux/arm64 -t lavazule-music:latest --load .
docker save lavazule-music:latest | gzip | ssh -p 22 root@IP-SERVER 'gunzip | docker load'

# Di server:
cd /opt/lavazule-music
docker compose -f docker-compose.yml -f docker-compose.stb.yml up -d --no-build
```

**3. Hentikan pemakai audio lama**

Hanya satu proses yang boleh memegang kartu ALSA. Sebelum cutover, hentikan Mopidy atau layanan audio lain tanpa menghapus konfigurasinya agar rollback tetap tersedia.

```bash
cp -a /etc/mopidy/mopidy.conf /etc/mopidy/mopidy.conf.bak-lavazule-music
systemctl disable --now mopidy
systemctl is-active mopidy || true
```

Jika container sudah berjalan sebelum Mopidy dihentikan, restart container agar `mpv` dapat membuka ALSA.

**4. Verifikasi**

```bash
curl -sS http://127.0.0.1:8787/api/health
docker compose -f docker-compose.yml -f docker-compose.stb.yml ps
docker compose -f docker-compose.yml -f docker-compose.stb.yml logs -f app
```

Pastikan `/api/health` melaporkan `"ok": true`, `"serverAudioEnabled": true`, `"serverAudioAvailable": true`, dan `"audioDeviceError": null`. Nilai `audioDeviceSelection` dan `audioDevice` menunjukkan pilihan serta perangkat efektif. Setelah perangkat audio diubah, gunakan **Deteksi ulang** di Pengaturan atau `POST /api/audio/refresh`.

**5. Update, backup, dan rollback**

**Sinkronisasi update lokal ↔ STB (Git):**

Kedua salinan proyek memakai remote GitHub `origin` branch `main`. Update dapat dibuat dari mesin lokal maupun STB selama autentikasi Git tersedia di mesin tersebut.

1. Tarik update terbaru sebelum mengubah kode:

   ```bash
   git pull --ff-only
   ```

2. Setelah perubahan selesai dan lolos `npm run check && npm test && npm run build`, commit dan push dari mesin tempat perubahan dibuat:

   ```bash
   git add <file-yang-berubah>
   git commit -m "pesan update"
   git push origin main
   ```

3. Terapkan update di mesin satunya:
   - **Mesin lokal:** `git pull --ff-only` atau `./scripts/update.sh`
   - **STB:** di direktori proyek, jalankan `./scripts/update.sh` — skrip menarik update Git, lalu rebuild/recreate container dan menampilkan health.

`scripts/update.sh` aman dijalankan di kedua mesin; di lokal hanya memperbarui source, di STB sekaligus build dan restart container. `.env`, `data/`, dan `node_modules/` tidak disimpan di Git.

Alternatif tanpa Git untuk mengirim file dari komputer pengembangan:

```bash
STB_HOST=IP-SERVER STB_PORT=22 ./scripts/deploy-stb.sh
```

Atau rebuild manual langsung di server:

```bash
cd /opt/lavazule-music
docker compose -f docker-compose.yml -f docker-compose.stb.yml up -d --build
```

Rebuild tidak mengubah volume `lavazule-music-data`. Untuk memperbarui `yt-dlp`, ubah `YTDLP_VERSION` di `.env` lalu build ulang.

Backup data (hentikan container agar konsisten):

```bash
docker compose -f docker-compose.yml -f docker-compose.stb.yml stop
docker run --rm -v lavazule-music-data:/data -v "$PWD":/backup \
  alpine tar -czf "/backup/lavazule-music-backup-$(date +%F-%H%M).tgz" -C /data .
docker compose -f docker-compose.yml -f docker-compose.stb.yml start
```

Restore:

```bash
docker compose -f docker-compose.yml -f docker-compose.stb.yml stop
docker run --rm -v lavazule-music-data:/data -v "$PWD":/backup \
  alpine sh -c 'find /data -mindepth 1 -maxdepth 1 -exec rm -rf {} +; tar -xzf "/backup/FILE.tgz" -C /data'
docker compose -f docker-compose.yml -f docker-compose.stb.yml start
```

Rollback ke Mopidy:

```bash
docker compose -f docker-compose.yml -f docker-compose.stb.yml down
systemctl enable --now mopidy
```

Playlist tetap tersimpan di volume `lavazule-music-data`.

## Penggunaan

- **Beranda**: pintasan suasana dan daftar lagu populer.
- **Cari**: cari lagu di YouTube, lalu putar atau simpan ke playlist.
- **Playlist**: kelola playlist lokal, sematkan playlist, dan impor playlist publik. Halaman detail menyediakan putar semua, ubah nama, refresh impor, hapus lagu, dan hapus playlist.
- **PlayerBar**: play/pause, prev/next, seek, volume/mute, shuffle, repeat, antrean, dan menu output.
- **Now Playing (mobile)**: bottom sheet dengan kontrol lengkap, antrean, dan output.
- **Pengaturan**: status server, perangkat audio Speaker Server, deteksi ulang, status passcode, logout, dan versi.
- **Login**: muncul jika `APP_PASSCODE` aktif; sesi berlaku 30 hari sampai logout atau passcode/secret berubah.

### Mode output audio

| Output | Cara kerja | Catatan |
| --- | --- | --- |
| **Speaker Server** | Server menjalankan `mpv` dengan `--audio-device=<perangkat>` dan stream proxy internal. | Memerlukan `mpv`, perangkat audio, dan akses `/dev/snd` untuk ALSA. Tidak memakai PulseAudio/PipeWire. |
| **Perangkat browser** | Tab target memuat stream ke `<audio>` tersembunyi dan melaporkan status pemutaran ke server. | Hanya satu output aktif. Tab target harus tetap terbuka. Remote memilih target melalui `targetClientId`. |

Perilaku penting:

- **Pindah output** memindahkan lagu, antrean, posisi, volume, dan status bermain ke output baru. Target yang tidak dikenal atau sudah terputus ditolak tanpa mengubah output aktif.
- **Satu output aktif**: memilih perangkat lain langsung mengambil alih output; tidak ada sesi pemutaran kedua.
- **Menunggu aktivasi**: jika tab tujuan memblokir autoplay, posisi dibekukan (`needsActivation: true`) dan remote menampilkan status menunggu. Setelah tombol **Aktifkan audio** diketuk, pemutaran berlanjut.
- **Koneksi output browser terputus**: server menjeda pemutaran, mengosongkan output, dan mempertahankan lagu, antrean, serta posisi terakhir.
- **Akhir lagu**: repeat `one` mengulang lagu; repeat `all` kembali ke awal antrean; repeat `off` berhenti di ujung antrean. **Next** manual selalu maju. **Prev** mengulang lagu jika posisi > 3 detik, selain itu mundur ke lagu sebelumnya.
- **Shuffle**: lagu aktif tetap di urutan pertama; menonaktifkan shuffle mengembalikan urutan asli.
- **Restart server**: antrean dan posisi tidak dipersistenkan. Playlist, volume/mute, perangkat audio Speaker Server, dan secret tetap tersimpan.

### Normalisasi loudness

- Semua output memakai gain statis per lagu yang dihitung dari pengukuran FFmpeg `loudnorm`. Target default `-16 LUFS` dan `-1.5 dBTP`; boost dibatasi maksimum `+12 dB` dan gain minimum `-30 dB` agar tidak clipping.
- Analisis lagu unik dilakukan sekali di latar belakang oleh worker tunggal berurutan: lagu aktif, urutan antrean berikutnya, lalu sisa antrean. Hasil disimpan di `<DATA_DIR>/loudness.json` dan dipakai bersama oleh Speaker Server serta browser.
- Speaker Server menerapkan gain melalui filter `volume` mpv; perangkat browser menerapkan gain melalui Web Audio `GainNode` dengan fallback atenuasi volume native.
- Lagu yang belum selesai dianalisis memakai gain `0 dB` terlebih dahulu, lalu gain dikoreksi halus setelah analisis selesai. Jika analisis gagal, gain tetap `0 dB` dan percobaan diulang dengan jeda hingga maksimum empat kali.
- Normalisasi aktif secara default. Untuk menonaktifkannya, set `LOUDNESS_NORMALIZATION=0`. Perubahan target atau versi cache menginvalidasi cache lama.

## Impor Playlist Publik

### YouTube / YouTube Music

- Format yang diterima: `youtube.com/playlist?list=...`, `music.youtube.com/playlist?list=...`, `m.youtube.com/playlist?list=...`, atau `youtube.com/watch?v=...&list=...`.
- Maksimal **500 lagu** per impor.
- Playlist privat, Watch Later (`WL`), Liked Videos (`LL`), dan Mix/radio (`RD...`) ditolak.
- Tidak memakai akun atau cookie YouTube. Refresh membaca ulang daftar publik dan mengganti daftar lagu lokal.

### Spotify publik

- Format yang diterima: `open.spotify.com/playlist/...`, `open.spotify.com/embed/playlist/...`, `open.spotify.com/intl-xx/playlist/...`, atau `spotify:playlist:...`.
- Tidak memerlukan login, cookie, API key, atau Premium. Hanya metadata publik yang diambil.
- Impor mengambil halaman embed publik, lalu memanggil GraphQL `pathfinder` secara bertahap hingga **1000 lagu**. Jika `pathfinder` gagal, impor memakai daftar embed dengan batas **100 lagu** dan menampilkan peringatan.
- **Audio Spotify tidak diputar langsung.** Saat lagu diputar pertama kali, server mencari audio yang cocok di YouTube berdasarkan artis dan judul, lalu menyimpannya di cache memori. Hasil dapat berupa versi cover, live, atau remix.
- Refresh mengambil ulang metadata Spotify dan mempertahankan nama playlist kustom.

### Batas umum

- Playlist lokal dibatasi **1000 lagu**; track tanpa ID yang dikenali dibuang saat impor.
- URL harus berupa playlist publik; URL track/album/artist Spotify atau URL YouTube non-playlist ditolak.
- Endpoint publik Spotify tidak resmi dan dapat berubah sewaktu-waktu.
- Body JSON permintaan dibatasi 1 MB.

## Variabel Lingkungan

Salin `.env.example` menjadi `.env`. Nilai yang sudah ada di environment proses tidak ditimpa oleh `.env`.

| Variabel | Default | Keterangan |
| --- | --- | --- |
| `PORT` | `8787` | Port HTTP + WebSocket untuk Node lokal. Di container selalu `8787`. |
| `HOST` | `0.0.0.0` | Alamat bind server. |
| `HOST_PORT` | `8787` | Port host yang dipetakan ke container `8787` oleh Compose. |
| `IMAGE_TAG` | `latest` | Tag image lokal `lavazule-music:<tag>`. |
| `APP_PASSCODE` | kosong | Passcode login. Kosong = autentikasi nonaktif. |
| `APP_SECRET` | kosong | Secret HMAC cookie sesi, minimal 16 karakter. Jika kosong, dibuat otomatis di `<DATA_DIR>/.secret` (mode 600). |
| `DATA_DIR` | `./data` (Docker: `/app/data`) | Lokasi `playlists.json`, `settings.json`, `loudness.json`, dan `.secret`. |
| `STATIC_DIR` | `<proyek>/dist` | Lokasi build frontend. |
| `AUDIO_DEVICE` | `auto` | Output Speaker Server: `auto`, `null`, atau nama perangkat. Base Compose memaksa `null`. |
| `AUDIO_DEVICE_SERVER` | kosong → `auto` | Nilai yang diteruskan `docker-compose.stb.yml` sebagai `AUDIO_DEVICE`. |
| `AUDIO_DEVICE_STB` | kosong → `auto` | Alias lama; dipakai jika `AUDIO_DEVICE` dan `AUDIO_DEVICE_SERVER` kosong. |
| `AUDIO_GID` | `29` | GID grup audio host untuk `group_add` pada Compose audio. |
| `AUDIO_SND_DEVICE` | `/dev/snd` | Path ALSA host yang di-mount ke container. |
| `TZ` | `Asia/Jakarta` | Zona waktu container. |
| `YTDLP_PATH` | `yt-dlp` | Path binary `yt-dlp`. Di Docker: `/usr/local/bin/yt-dlp`. |
| `MPV_PATH` | `mpv` | Path binary `mpv`. |
| `FFMPEG_PATH` | `ffmpeg` | Path binary `ffmpeg` untuk analisis loudness. |
| `LOUDNESS_NORMALIZATION` | `1` | `0` menonaktifkan normalisasi loudness; nilai lain mengaktifkan. |
| `LOUDNESS_TARGET_LUFS` | `-16` | Target loudness terintegrasi (LUFS). |
| `LOUDNESS_TARGET_PEAK_DB` | `-1.5` | Batas true peak (dBTP) untuk gain statis. |
| `YTDLP_VERSION` | `2026.08.19` | Versi rilis `yt-dlp` untuk build Docker. |
| `MAX_YTDLP` | `2` | Maksimum proses `yt-dlp` paralel. |
| `FORCE_SERVER_AUDIO` | `0` | `1` = lewati cek `/dev/snd` (khusus pengujian). Alias lama: `FORCE_STB=1`. |
| `NODE_ENV` | `development` (Docker: `production`) | Mode Node. |

Urutan resolusi audio: `AUDIO_DEVICE` → `AUDIO_DEVICE_SERVER` → `AUDIO_DEVICE_STB` → default `auto`. Nilai `null` eksplisit menonaktifkan Speaker Server. Pilihan perangkat dari UI (`settings.json`) mengalahkan nilai awal env selama Speaker Server aktif.

Variabel `.env` yang dipakai Compose: `APP_PASSCODE`, `APP_SECRET`, `TZ`, `HOST_PORT`, `IMAGE_TAG`, `AUDIO_DEVICE_SERVER`, `AUDIO_DEVICE_STB`, `AUDIO_GID`, `AUDIO_SND_DEVICE`, `LOUDNESS_NORMALIZATION`, `LOUDNESS_TARGET_LUFS`, `LOUDNESS_TARGET_PEAK_DB`, `FFMPEG_PATH`, `YTDLP_VERSION`.

## Keamanan

- **Aktifkan `APP_PASSCODE`** jika server dapat diakses perangkat lain. Tanpa passcode, siapa pun di jaringan dapat memutar audio, menghapus playlist, dan mengganti output.
- **Sesi login** memakai cookie `lavazule_session` berisi payload base64url + HMAC-SHA256, berlaku 30 hari dengan atribut `HttpOnly; SameSite=Lax; Path=/`.
- Passcode disimpan sebagai tag HMAC di token. Mengganti `APP_PASSCODE` atau `APP_SECRET` membatalkan semua sesi lama.
- Login dibatasi 10 percobaan gagal per 10 menit per IP (in-memory). Restart server menghapus hitungan rate limit.
- Logout menghapus cookie di browser. Token bersifat stateless, sehingga salinan cookie yang terlanjur dicuri tetap valid sampai masa berlakunya habis atau passcode/secret diubah.
- WebSocket `/ws` memvalidasi cookie saat upgrade. Seluruh `/api/*` membutuhkan sesi saat passcode aktif, kecuali `/api/health`, `/api/auth/status`, `/api/auth/login`, dan `/api/auth/logout`.
- Stream internal untuk `mpv` memakai token acak per proses pada query `key`.
- Header keamanan: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: SAMEORIGIN`. CORS lintas origin tidak diaktifkan.
- **Tidak ada TLS bawaan**. Untuk akses di luar LAN, gunakan reverse proxy HTTPS dan passcode kuat. Cookie belum bertanda `Secure` karena dirancang untuk HTTP LAN.
- **File sensitif**: `.env`, `data/`, `.secret`, backup, dan log sudah dikecualikan oleh `.gitignore`. `.dockerignore` mencegah `.env`, data, test, dan file lokal masuk ke build context.
- **Kredensial server/SSH tidak boleh disimpan di repo atau README.** Gunakan SSH key atau input manual.

## Testing

```bash
npm test
npm run check
npm run build
```

`npm test` mencakup logika antrean, sanitasi track, store JSON, auth HMAC, parser/impor YouTube dan Spotify, deteksi perangkat audio, mesin pemutaran termasuk pemilihan output jarak jauh dan status aktivasi, serta HTTP API + WebSocket.

Test memakai tiruan untuk `yt-dlp`, `mpv`, dan Spotify. Pemutaran audio nyata di speaker server/ALSA serta build image Docker perlu diverifikasi di perangkat target.

## Troubleshooting

### Halaman menampilkan "Frontend belum dibuild" (HTTP 503)

Jalankan `npm run build` lalu `npm start`, atau gunakan `npm run dev`. Di Docker, pastikan build stage berhasil dan container memakai image baru.

### Speaker Server tidak tersedia

1. Buka **Pengaturan → Output audio** atau periksa `/api/health` (`serverAudioEnabled`, `serverAudioAvailable`, `audioDeviceError`).
   - `serverAudioEnabled: false` dan `audioDeviceSelection: "null"` berarti Speaker Server dinonaktifkan; ini default base Compose.
   - `mpv tidak ditemukan`: cek `MPV_PATH` atau image Docker.
   - `/dev/snd tidak ditemukan`: akses ALSA belum tersedia di container.
   - `tidak ditemukan di server`: perangkat tersimpan sudah tidak ada; pilih **Otomatis** atau perangkat lain.
2. Pastikan container dijalankan dengan kedua file Compose: `-f docker-compose.yml -f docker-compose.stb.yml`.
3. Periksa mount dan GID audio:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.stb.yml exec app ls -l /dev/snd
   getent group audio
   ```

   Set `AUDIO_GID` sesuai GID grup audio host, lalu recreate container.
4. Pastikan `mpv` dan daftar perangkat terbaca:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.stb.yml exec app mpv --version
   docker compose -f docker-compose.yml -f docker-compose.stb.yml exec app mpv --audio-device=help
   ```

5. Pastikan Mopidy atau layanan audio lain tidak memegang kartu ALSA (`systemctl is-active mopidy` harus `inactive`).
6. Periksa log: `docker compose -f docker-compose.yml -f docker-compose.stb.yml logs --tail=100 app`.

### Speaker Server tidak mengeluarkan suara

- Pastikan speaker aktif, kabel AUX terpasang, dan volume speaker tidak nol.
- Cek volume UI dan `alsamixer` di host.
- Khusus STB dengan kartu `S905XP212` (Amlogic), pastikan routing analog aktif dan volume mixer tidak nol:

  ```bash
  amixer -c 0 cset numid=15 1
  amixer -c 0 cset numid=16 1
  amixer -c 0 sset 'ACODEC' 100% unmute
  alsactl store
  ```

  Jika memakai unit `/etc/systemd/system/alsa-restore-custom.service`, pastikan urutannya `After=sound.target alsa-restore.service` dan `Wants=sound.target alsa-restore.service` agar state mixer tidak tertimpa saat boot.
- Pilih perangkat analog/AUX yang benar di **Pengaturan → Output audio**. Mode `auto` memilih kandidat analog pertama.
- Klik **Deteksi ulang** jika perangkat baru dicolokkan.
- Periksa log container untuk error `end-file` atau `mpvError`.

### Output perangkat browser tidak berbunyi

- Jika muncul **Menunggu aktivasi audio**, buka tab tujuan dan ketuk **Aktifkan audio**. Ini normal saat tab pertama kali dipakai sebagai output.
- Jika banner tidak muncul setelah memilih **Perangkat ini**, klik play sekali lagi dan pastikan halaman sudah berinteraksi.
- Pastikan tab yang menjadi output tetap terbuka. Menutup tab akan menjeda pemutaran dan mengosongkan output.
- Di ponsel, OS dapat menangguhkan tab latar belakang.

### Normalisasi loudness tidak berjalan

- Pastikan `LOUDNESS_NORMALIZATION` tidak bernilai `0` dan `ffmpeg` tersedia di server (`FFMPEG_PATH`).
- Periksa log container untuk pesan `[loudness]`. Jika analisis gagal, lagu tetap diputar dengan gain `0 dB` dan dicoba ulang otomatis dengan jeda.
- Cache berada di `<DATA_DIR>/loudness.json` (Docker: volume `lavazule-music-data`). Menghapus file tersebut memicu pengukuran ulang.

### Pencarian atau stream gagal (HTTP 502)

- Perbarui `yt-dlp`. Di Docker, ubah `YTDLP_VERSION` di `.env` lalu build ulang.
- Pastikan server dapat mengakses internet dan tidak diblokir DNS/firewall.
- Periksa log server untuk pesan `[search]`, `[stream]`, atau `[spotify]`.
- Jika RAM terbatas, turunkan `MAX_YTDLP`.

### Impor Spotify hanya 100 lagu

`pathfinder` publik gagal atau ditolak, sehingga server memakai fallback embed (maksimal 100 lagu). Coba lagi atau refresh; jika tetap gagal, endpoint Spotify mungkin berubah.

### Impor YouTube gagal atau terpotong

- Pastikan playlist publik dan URL berisi `list=...` yang valid.
- Watch Later, Liked, dan Mix memang ditolak.
- Playlist lebih dari 500 lagu dipotong dengan peringatan.

### Login gagal atau HTTP 429

- Tunggu jendela rate limit 10 menit atau restart container untuk membersihkan hitungan in-memory.
- Setelah `APP_PASSCODE` atau `APP_SECRET` diubah, sesi lama tidak valid; masuk kembali dengan passcode baru.

### Port sudah dipakai

- Node lokal: ubah `PORT` di `.env`. Sesuaikan `VITE_API_TARGET` jika memakai Vite dev.
- Docker: ubah `HOST_PORT` di `.env`; port container tetap `8787`.

### Permission denied pada data Docker

Image berjalan sebagai user `node` (uid 1000). Gunakan named volume `lavazule-music-data`. Jika memakai bind mount host, pastikan direktori dapat ditulis uid 1000.

### Container tidak sehat atau restart terus

Periksa `docker compose logs app` dan `docker inspect --format '{{json .State.Health}}' lavazule-music`. Penyebab umum: `.env` tidak ada, volume tidak dapat ditulis, atau konfigurasi audio tidak valid.

## Limitasi

- Tidak ada akun, sinkronisasi, cookie, atau API key YouTube/Spotify. Semua audio berasal dari YouTube.
- Pencocokan Spotify ke YouTube dapat menghasilkan versi berbeda; metadata Spotify tetap disimpan.
- Hanya ada satu sesi global dan satu output aktif; tidak ada multi-room atau pemutaran simultan.
- Perangkat browser terikat pada tab aktif. Tab harus tetap terbuka dan mungkin memerlukan aktivasi audio.
- Antrean, posisi pemutaran, riwayat pencarian, dan cache stream tidak persisten setelah restart server. Cache gain loudness (`loudness.json`) tetap persisten.
- Pada pemutaran pertama tanpa cache, lagu dapat terdengar dengan gain `0 dB` sesaat sampai analisis loudness selesai.
- Tidak ada upload file audio lokal, podcast, atau radio Spotify.
- Speaker Server bergantung pada kartu suara, driver ALSA, dan izin host. Perangkat tersimpan yang hilang harus dipilih ulang di Pengaturan.

## Migrasi dari Versi Lama

- Nama proyek berubah dari `vazulmusic-web`/`VazulMusic Web` menjadi `LaVazule-music`/`LaVazule Music`. Package, image, container, dan volume kini memakai nama `lavazule-music`; service Compose bernama `app`.
- Variabel Compose `VM_PORT` dan `VM_TAG` diganti menjadi `HOST_PORT` dan `IMAGE_TAG`. Perbarui `.env` deployment lama sebelum menjalankan ulang Compose.
- Direktori deploy default berubah dari `/opt/vazulmusic-web` menjadi `/opt/lavazule-music`.
- Cookie sesi berubah menjadi `lavazule_session` dan kunci HMAC memakai prefix baru; pengguna lama perlu login kembali.
- Volume lama tidak otomatis terpasang ke Compose baru. Jika data lama diperlukan, backup volume lama lalu restore ke `lavazule-music-data` sebelum menjalankan container baru.
- Kompatibilitas lama dipertahankan: `AUDIO_DEVICE_STB`, `FORCE_STB`, dan `docker-compose.stb.yml`. Protokol `setOutput` tanpa `targetClientId` tetap menargetkan pemanggil, dan bentuk output `{type:'stb'}` serta `{type:'device', clientId, name}` tetap diterima.
