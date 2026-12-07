---
title: Cara kerjanya
description: Model mental — gerbang intent, agen, provider, alat, workspace, run, skill, dan persetujuan.
---

Tapplack sengaja dibuat kecil. Beberapa konsep menjelaskan hampir seluruh perilakunya.

## Alur sebuah tugas

```text
your input
   │
   ▼
intent gate  ──►  chat / meta / vague  ──►  local answer, no model call
   │
   ▼
orchestrator ──► agent(s) ──► provider + tools ──► artifacts in runs/
```

1. **Gerbang intent.** Heuristik lokal tanpa dependensi mengklasifikasikan input sebagai `chat`,
   `meta`, `question`, `vague`, atau `task`. Permintaan ringan dijawab tanpa menghabiskan token.
2. **Orkestrator.** Untuk sebuah tugas, ia membuat direktori run, memanggil agen yang
   dikonfigurasi, lalu menulis artefak tiap tahap dan laporan akhir.
3. **Agen.** Sebuah agen memiliki judul, divisi, provider, rantai cadangan, model, temperature,
   anggaran token, dan daftar alat. Ia berulang: tanya provider, jalankan alat yang diminta, umpan
   balikkan hasilnya, ulangi sampai ia menghasilkan jawaban akhir atau mencapai batas.
4. **Provider.** Provider utama agen dicoba lebih dulu; saat terkena batas laju, error server, atau
   timeout, permintaan dicoba ulang dengan backoff, lalu provider berikutnya dalam rantai cadangan
   dicoba.
5. **Artefak.** Semuanya bermuara di `runs/<run-id>/`, ditambah transkrip sesi untuk penggunaan
   interaktif.

## Agen tunggal vs multi-agen

`mode` adalah sakelar tingkat teratas.

- **`single`** (default) menjalankan satu agen — `singleAgent`, yang secara default adalah
  `assistant`. Asisten memiliki set alat lengkap dan merupakan cara tercepat serta termurah untuk
  menyelesaikan pekerjaan.
- **`multi`** menjalankan `workflowOrder` secara berurutan, lalu opsional sebuah `finalAgent`.
  Pipeline default adalah `ceo → cto → senior_engineer → qa_reviewer`, dengan `ceo` sebagai agen
  sintesis akhir.

Mode multi-agen bersifat opsional. Run multi-agen meneruskan ringkasan dari setiap tahap ke tahap
berikutnya, dan agen terakhir menyintesis hasilnya. Lihat [Alur kerja](/id/guides/workflows/).

## Agen

Agen adalah entri bernama di bawah `agents` dalam konfigurasi. Id bawaan adalah `assistant`, `ceo`,
`researcher`, `cto`, `senior_engineer`, dan `qa_reviewer`, tetapi Anda dapat menambahkan id apa pun
yang cocok dengan `^[a-z][a-z0-9_-]*$`.

Setiap agen mengendalikan:

| Field | Fungsi |
| --- | --- |
| `provider` | Id provider utama. |
| `fallback` | Provider berurutan yang dicoba saat provider utama gagal. |
| `model` | Penggantian model; jika tidak, model yang dikonfigurasi provider akan dipakai. |
| `temperature`, `maxTokens` | Sampling dan anggaran. |
| `tools` | Alat mana yang boleh dipanggil agen ini. |
| `reportsTo` | Dipakai dalam prompt untuk menjelaskan struktur organisasi. |
| `skills`, `skillMode` | Skill mana yang dimuat dan bagaimana caranya. |
| `autoApply` | Apakah alat yang menimbulkan efek samping berjalan tanpa gerbang manusia. |

Lihat [Agen](/id/guides/agents/).

## Alat

Agen dapat memanggil sekumpulan alat tetap:

| Alat | Efek samping | Fungsi |
| --- | --- | --- |
| `read_file` | Tidak | Membaca file di workspace. |
| `write_file` | **Ya** | Membuat atau menimpa file. |
| `delete_file` | **Ya** | Menghapus file. |
| `rename_file` | **Ya** | Memindahkan atau mengganti nama file. |
| `list_dir` | Tidak | Menampilkan isi direktori. |
| `run_command` | **Ya** | Menjalankan biner yang masuk daftar putih di dalam workspace. |
| `web_search` | Jaringan | Mencari di web. |
| `web_fetch` | Jaringan | Mengambil URL. |

`write_file` dan `run_command` adalah tindakan yang dijaga oleh persetujuan manusia saat `autoApply`
nonaktif. `delete_file` dan `rename_file` selalu terbatas pada workspace dan tidak dijaga secara
terpisah.

## Workspace dan runs

Agen hanya dapat menyentuh file di bawah `workspaceDir` (default `./workspace`), yang diresolusikan
dari tempat Anda menjalankan CLI. Upaya keluar dari path — `..`, path absolut di luar akar — ditolak
oleh lapisan alat, bukan sekadar tidak dianjurkan dalam prompt.

Output run masuk ke `runsDir` (default `./runs`). Setiap run mandiri, sehingga Anda dapat
mengarsipkan atau menghapusnya tanpa menyentuh konfigurasi.

Lihat [Keamanan dan izin](/id/guides/safety/) dan [Run dan artefak](/id/guides/runs/).

## Provider dan cadangan

Setiap provider memiliki id, kunci API (kecuali Ollama), model default, dan base URL. Rantai agen
aktif adalah `provider`-nya diikuti `fallback`.

Saat terjadi kegagalan, factory provider mencoba ulang provider yang sama dengan backoff
eksponensial (`retryAttempts`, `retryBaseDelayMs`, `retryMaxDelayMs`), lalu turun ke rantai
berikutnya. Agen mencatat provider mana yang benar-benar menjawab, sehingga laporan jujur tentang
failover.

Lihat [Provider dan model](/id/guides/providers/).

## Skill

Skill adalah paket instruksi Markdown. Skill dapat berupa inline, berbasis file, atau ditemukan dari
`.tapplack/skills/<id>/SKILL.md`.

Agen memakai salah satu dari tiga mode:

- **`off`** — tanpa skill.
- **`manual`** — skill yang dipatok dimuat lebih dulu. Dapat diprediksi dan murah. Menyetel
  `manual` juga menonaktifkan `autoApply`.
- **`auto`** — model melihat katalog dan memanggil alat `use_skill` sesuai kebutuhan. Praktis,
  tetapi setiap pemuatan adalah satu putaran tambahan dan bisa lebih mahal. Menyetel `auto`
  mengaktifkan `autoApply`.

Lihat [Skill](/id/guides/skills/).

## Persetujuan manusia

Jika sebuah agen memiliki `autoApply: false`, panggilan `write_file` atau `run_command` akan
dicegat. Tindakan yang tepat ditahan sebagai pending; run berhenti dan agen menjelaskan apa yang
ingin dilakukannya. Anda dapat memeriksa pratinjau lalu menerapkan tindakan yang tepat itu atau
membiarkannya pending untuk `/apply`.

Menerapkan tidak menjalankan ulang agen — ia hanya mengeksekusi tindakan yang telah ditinjau. Inilah
yang membuat gerbang ini dapat dipercaya. Lihat [Persetujuan manusia](/id/guides/approval/).

## Pembelajaran lokal

Run yang berhasil menyimpan catatan pendek berbobot waktu di `~/.tapplack/learning.json`. Catatan
terkuat disuntikkan ke run berikutnya sebagai blok `LOCAL LEARNING` ringkas. Catatan kehilangan bobot
seiring usia dan dibuang setelah `features.learning.maxAgeDays`; `maxEntries` membatasi jumlahnya.
Run yang gagal, dibatalkan, atau menunggu persetujuan tidak mengajar apa pun. Gunakan `/learn` untuk
melihat isinya dan `/learn reset` untuk melupakannya. Lihat [File konfigurasi](/id/reference/config/)
untuk setelannya.

## Lapisan konfigurasi

Untuk setiap pengaturan, urutan resolusinya adalah:

1. **Lingkungan proses**, saat disetel secara eksplisit.
2. **`~/.tapplack/config.json`** (atau file yang dinamai oleh `TAPPLACK_CONFIG`).
3. **Default bawaan.**

File JSON dibuat saat pertama kali dipakai dan tidak pernah diganti secara diam-diam jika isinya
tidak valid. File `.env` *tidak* dimuat otomatis — gunakan variabel lingkungan sungguhan atau file
JSON.

Lihat [Konfigurasi](/id/guides/configuration/) dan [File konfigurasi](/id/reference/config/).

## Ke mana selanjutnya

- [Sesi interaktif](/id/guides/session/) — TUI secara rinci.
- [Menjalankan tugas](/id/guides/tasks/) — gerbang intent, percobaan ulang, pembatalan.
- [Konfigurasi](/id/guides/configuration/) — alur kerja penyuntingan yang praktis.
