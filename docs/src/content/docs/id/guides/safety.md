---
title: Keamanan dan izin
description: Pembatasan workspace, daftar putih perintah, kebijakan jaringan, persetujuan, dan rahasia.
---

Tapplack dirancang agar berguna, bukan tanpa batas. Batas ditegakkan dalam kode, bukan sekadar
diminta dalam prompt. Halaman ini menjelaskan apa yang benar-benar ditegakkan.

## Pembatasan workspace

Agen hanya boleh membaca dan menulis file di bawah `workspaceDir` (bawaan `./workspace`, relatif
terhadap lokasi Anda menjalankan CLI).

Setiap path diselesaikan dan diperiksa terhadap akar workspace. Upaya keluar ditolak:

- traversal `..`,
- path absolut di luar akar,
- resolusi bergaya symlink yang berakhir di luar.

Kegagalan itu berupa kesalahan alat yang dapat dibaca dan diadaptasi model. Ini bukan crash, dan
tidak mungkin dilewati dengan mengubah susunan kata tugas.

Setel akar yang berbeda:

```bash
tapplack config set runtime.workspaceDir ./work
# or
DEFAULT_WORKSPACE=./work tapplack
```

:::tip[Jalankan dari proyek yang ingin diubah]
Bawaannya adalah subfolder `workspace/` di dalam direktori saat ini, bukan direktori itu sendiri.
Jika Anda ingin agen mengedit proyek di tempat, setel `workspaceDir` ke `.` atau ke path proyek.
:::

## Daftar putih perintah

`run_command` hanya dapat menjalankan sekumpulan kecil biner:

| Biner | Tujuan |
| --- | --- |
| `node` | Menjalankan file JS/TS lokal, atau `--version`. |
| `pnpm` | Skrip paket dan pemeriksaan. |
| `npm` | Skrip paket dan pemeriksaan. |
| `npx` | Menjalankan biner paket lokal. |
| `tsc` | Pemeriksaan tipe. |
| `tsx` | Menjalankan TypeScript langsung. |
| `git` | Kontrol versi terkendali (lihat di bawah). |
| `ls`, `cat`, `echo`, `pwd`, `head`, `tail`, `wc`, `grep`, `find` | Inspeksi file dasar. |

Apa pun selain itu ditolak dengan kesalahan yang menyebutkan perintah yang diizinkan. Ini workspace
kode, bukan shell umum.

Beberapa argumen dilarang per biner, misalnya instalasi global (`pnpm --global`, `npm -g`,
`pnpm dlx`). Perintah paket yang menyentuh jaringan dibatasi oleh kebijakan jaringan di bawah.

## Tanpa shell, tanpa interpolasi

Perintah dijalankan dengan `spawn` dan array argumen, dengan `shell: false`. Artinya:

- `;`, `&&`, `|`, `>`, `$()` dan sejenisnya tidak berfungsi — itu adalah argumen literal, bukan
  sintaks shell.
- Tidak ada globbing, pengalihan, atau interpolasi variabel.
- Karakter kontrol (`\r`, `\n`, `\0`) dalam argumen ditolak.

Proses anak mendapat lingkungan yang dikurasi. Kunci API provider tidak diteruskan, sehingga perintah
tidak dapat membaca rahasia Anda dari lingkungannya.

Perintah dijalankan di dalam workspace sebagai direktori kerjanya. Di Windows, penghentian pohon
proses ditangani dengan `taskkill /T`; di platform lain, grup proses digunakan, sehingga proses anak
yang macet tidak bertahan setelah run.

## Batas sumber daya untuk perintah

| Batas | Nilai |
| --- | --- |
| Batas waktu perintah | 300 s |
| Batas keluaran | 16.000 karakter |
| Direktori kerja | Akar workspace. |

Keluaran yang melebihi batas dipotong dalam hasil alat, tidak disangga selamanya.

## Kebijakan Git

Git diizinkan, tetapi dengan kebijakan keamanan yang disengaja. Operasi baca terbuka; operasi tulis
dipersempit ke cabang fitur.

**Subperintah yang diizinkan:** `status`, `diff`, `log`, `show`, `branch`, `rev-parse`, `ls-files`,
`add`, `commit`, `checkout`, `remote`, `push`.

**Subperintah yang diblokir:** `reset`, `clean`, `rebase`, `filter-branch`, `gc`, `rm`, `mv`.

**Flag yang diblokir:** `--force`, `-f`, `--hard`.

**Remote:** hanya baca — `-v`, `get-url`, `show`. Mutasi (`add`, `set-url`, `remove`, `rename`,
`prune`, `set-head`) ditolak.

**Push:** push ke `main` atau `master` ditolak. Push cabang fitur.

**Commit:** memerlukan `-m` atau `--message`, dan pesannya harus mengikuti Conventional Commits —
`<type>(<scope>): <description>`, misalnya `feat(auth): add login endpoint`.

**Checkout:** hanya cabang. Checkout pathspec (`-- <file>`, `.`), hash commit, dan HEAD terlepas
ditolak. Nama cabang harus huruf kecil dengan angka, tanda hubung, dan garis miring.

Efeknya: agen dapat men-stage dan melakukan commit pekerjaan serta push cabang fitur, tetapi tidak
dapat menulis ulang riwayat, menghapus isi pohon, atau push langsung ke cabang yang dilindungi.

## Kebijakan jaringan

Alat web (`web_search`, `web_fetch`) dan perintah paket yang mampu mengakses jaringan dikendalikan
oleh `runtime.allowNetworkTools`. Templat konfigurasi bawaan menyetelnya ke `false`.

Aktifkan secara eksplisit:

```bash
tapplack config set runtime.allowNetworkTools true
# or
ALLOW_NETWORK_TOOLS=1 tapplack
```

Saat dinonaktifkan, alat web ditolak dan model diberi tahu bahwa alat tersebut tidak tersedia.
Ringkasan perintah yang ditampilkan ke model menyembunyikan biner yang dibatasi jaringan sesuai
dengan itu.

## Persetujuan manusia

`write_file` dan `run_command` dapat ditahan untuk ditinjau manusia. Setel `autoApply: false` pada
agen:

```bash
tapplack config set agents.assistant.autoApply false
```

Tindakan persis tersebut dicegat sebelum berjalan, ditampilkan pratinjaunya, dan diterapkan hanya
atas instruksi Anda. Lihat [Persetujuan manusia](/id/guides/approval/).

## Rahasia

- Pembacaan konfigurasi menyamarkan rahasia (`show`, `get`, keluaran status).
- Penyimpanan di disk berupa file JSON. Direktori `.tapplack` dibuat dengan izin hanya pemilik
  (`0700`).
- Variabel lingkungan dapat menyimpan kunci alih-alih file.
- File `.env` **tidak** dimuat otomatis, sehingga `.env` yang tidak sengaja ada tidak dapat diam-diam
  mengubah perilaku.
- Kunci API tidak disuntikkan ke lingkungan perintah anak.

Jangan commit konfigurasi yang berisi kunci. Jika Anda perlu membagikan penyiapan, sertakan templat
dengan bidang `apiKey` kosong.

## Yang tidak dilindungi

Ini adalah batas yang jujur, bukan jaminan:

- **Tanpa sandbox OS.** Perintah berjalan sebagai pengguna Anda. Daftar putih membatasi apa yang dapat
  dijalankan, tetapi alat yang ada di daftar putih tetap dapat melakukan hal nyata di dalam workspace.
- **Tanpa isolasi jaringan** saat alat jaringan diaktifkan.
- **Cakupan workspace berbasis path**, bukan batas kontainer.
- **Persetujuan bersifat kooperatif** — jika Anda menyetujui suatu tindakan, tindakan itu berjalan
  sesuai yang ditinjau.

Untuk pekerjaan yang berbahaya atau tidak tepercaya, jalankan di direktori sekali pakai, kontainer,
atau VM, dan matikan alat jaringan.

## Selanjutnya

- [Persetujuan manusia](/id/guides/approval/) — alur kerja peninjauan.
- [Konfigurasi](/id/guides/configuration/) — setel batasnya.
- [Run dan artefak](/id/guides/runs/) — audit apa yang terjadi.
