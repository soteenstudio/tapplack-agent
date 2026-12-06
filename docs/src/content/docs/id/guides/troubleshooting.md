---
title: Pemecahan masalah
description: Perbaiki kunci yang hilang, kesalahan konfigurasi, masalah TUI, tindakan yang diblokir, dan run yang gagal.
---

Mulai dengan diagnostik:

```bash
tapplack doctor
tapplack status
tapplack config path
```

`doctor` mencetak path, pipeline aktif, kesiapan provider, dan batas. `status` berfokus pada
perutean. Sebagian besar masalah terlihat di salah satunya.

## "No provider in the active agent chain is configured"

Provider utama agen aktif dan semua fallback tidak memiliki kunci yang dapat digunakan.

Perbaiki:

```bash
tapplack config key gemini
# or point the agent at a provider you have
tapplack config provider assistant openrouter
```

Jika Anda bermaksud memakai variabel lingkungan, pastikan variabel tersebut disetel di shell yang
sama:

```bash
echo $env:GEMINI_API_KEY      # PowerShell
printenv GEMINI_API_KEY       # bash
```

Ollama tidak memerlukan kunci, tetapi harus berjalan secara lokal.

## "Missing required value ..."

Sebuah provider memerlukan kunci dan tidak ada yang tersedia. Setel dengan
`tapplack config key <provider>` atau variabel lingkungan yang sesuai. Pesan tersebut menyebutkan
variabel yang hilang.

## "Invalid JSON in ..."

File konfigurasi tidak dapat diurai. Tapplack menolak menimpanya, jadi data Anda masih ada.

1. Buka: `tapplack config edit`.
2. Perbaiki JSON (koma berlebih atau tanda kutip yang hilang biasanya menjadi penyebabnya).
3. Jalankan ulang `tapplack status`.

Jika Anda ingin memulai dari awal, `tapplack config init --force` mengatur ulang ke templat — **ini
menghancurkan setelan Anda**, termasuk kunci.

## "Unknown config command" atau nilai yang ditolak

`tapplack config set` memvalidasi skema. Kesalahan menyebutkan kuncinya. Penyebab umum:

- id provider yang tidak dikenal (gunakan salah satu dari sembilan),
- nama alat yang tidak dikenal,
- `mode` bukan `single`/`multi`,
- `skillMode` bukan `off`/`manual`/`auto`.

Jalankan `tapplack config --help` untuk bentuk yang diterima.

## Perintah diblokir

`run_command` menolak biner atau argumen. Ini adalah daftar putih dan kebijakan Git yang bekerja.

- Kesalahan mencantumkan perintah yang diizinkan.
- Operasi destruktif Git, flag paksa, push ke `main`/`master`, dan checkout pathspec ditolak secara
  desain.
- Pesan commit harus mengikuti Conventional Commits.

Jangan mencoba mengakalinya di dalam prompt; sesuaikan tugas atau konfigurasi. Jika suatu alat
benar-benar tidak ada, tambahkan alur kerja lain alih-alih menonaktifkan daftar putih.

## "Path ... resolves outside the workspace"

Agen mencoba menyentuh file di luar `workspaceDir`. Lakukan salah satu:

- pindahkan pekerjaan ke dalam workspace, atau
- arahkan workspace ke direktori yang dimaksud:

```bash
tapplack config set runtime.workspaceDir .
```

Ingat bawaannya adalah `./workspace`, sebuah subfolder — bukan akar proyek Anda.

## TUI tidak muncul

TUI layar penuh memerlukan TTY sungguhan, `TAPPLACK_NO_TUI` bukan `1`, dan `TERM` bukan `dumb`.
Keluaran yang disalurkan lewat pipe, CI, dan beberapa terminal IDE beralih ke keluaran tambahan
secara desain.

Untuk memaksa fallback:

```bash
TAPPLACK_NO_TUI=1 tapplack
```

Jika warna menjadi masalah, setel `NO_COLOR=1`; untuk ASCII, `TAPPLACK_ASCII=1`.

## Keluaran tampak kacau

Biasanya masalah Unicode atau lebar. Coba:

```bash
TAPPLACK_ASCII=1 tapplack
```

Jika terminal Anda melaporkan `TERM` yang aneh, setel ke nilai yang wajar (`xterm-256color`) atau
gunakan `TAPPLACK_NO_TUI=1`. Tata letak juga menurun pada terminal yang sangat kecil: lebar sempit
menghilangkan banner dan mempertahankan bilah tab.

## Tugas berhenti dengan "PENDING"

Sebuah efek samping menunggu persetujuan. Periksa:

```bash
/apply status
```

Lalu terapkan atau batalkan:

```bash
/apply
/apply cancel
```

Lihat [Persetujuan manusia](/id/guides/approval/).

## Run gagal

1. Buka `runs/<run-id>/FINAL.md` untuk ringkasan dan insiden.
2. Periksa buku besar tahap untuk `ERROR`/`SKIPPED`.
3. Buka artefak tahap dan JSON-nya untuk `finishReason` dan `providerTrail`.
4. Buka file yang dirujuk di bawah `runs/error-logs/` untuk kesalahan yang mendasarinya.

Penyebab umum:

| Gejala | Kemungkinan penyebab |
| --- | --- |
| Semua provider gagal | Kunci tidak valid/kedaluwarsa, kuota habis, atau jaringan diblokir. |
| Timeout | Provider lambat, tugas besar, atau `requestTimeoutMs` rendah. |
| Putaran alat berulang | Model mengulangi tindakan; turunkan `maxToolRounds` atau perketat tugas. |
| Anggaran habis | `maxTokens` terlalu rendah untuk pekerjaan tersebut. |
| Kegagalan penerapan berulang | Perintahnya sendiri salah; baca kesalahan dan sesuaikan tugas. |

## Provider gagal sesekali

Batas laju dan respons 5xx dicoba ulang lalu ditangani oleh rantai fallback. Jika provider tertentu
tidak stabil, urutkan ulang rantainya:

```bash
tapplack config set agents.assistant.fallback anthropic,openrouter,ollama
```

Turunkan `retryBaseDelayMs` hanya jika Anda yakin itu bukan batas laju.

## Perubahan konfigurasi tidak berlaku

- Perubahan CLI berlaku pada pemanggilan `tapplack` berikutnya.
- Di dalam sesi, gunakan perintah pengubah `/config` atau `/skills`, yang memuat ulang konfigurasi.
- Edit file langsung tidak terdeteksi oleh sesi yang berjalan sampai sesi memuat ulang atau memulai
  ulang.

Mulai ulang sesi jika ragu.

## Perintah `tapplack` tidak ditemukan

Direktori bin global tidak ada di `PATH`.

- npm: periksa `npm bin -g` (npm lama) atau `npm prefix -g`.
- pnpm: jalankan `pnpm setup` dan mulai ulang shell.
- Checkout sumber: jalankan `pnpm run setup` lagi untuk membangun ulang dan menautkan ulang.

## Rilis dan dokumentasi

- Push khusus dokumentasi tidak memicu rilis paket; alur kerja rilis hanya berjalan saat `src/**`,
  `bin/**`, `package.json`, `pnpm-lock.yaml`, `tsdown.config.ts`, atau `tsconfig.json` berubah.
- Situs dokumentasi dibangun dari `docs/` dengan `pnpm build` (gunakan `pnpm install --ignore-workspace`
  di folder itu, karena folder tersebut adalah paket mandiri di dalam workspace).

## Mengumpulkan laporan yang berguna

Saat meminta bantuan, sertakan:

- keluaran `tapplack doctor`,
- `run.json` dan `FINAL.md` yang relevan,
- path log kesalahan, jika ada,
- OS, versi Node, dan terminal Anda.

Jangan tempel kunci API. `config show` menyamarkannya, tetapi periksa ulang sebelum membagikan.

## Selanjutnya

- [Konfigurasi](/id/guides/configuration/) — perbaiki setelan dengan aman.
- [Run dan artefak](/id/guides/runs/) — baca run yang gagal.
- [Variabel lingkungan](/id/reference/environment/) — timpa tanpa mengedit.
