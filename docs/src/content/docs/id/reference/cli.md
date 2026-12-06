---
title: Perintah CLI
description: Setiap perintah tapplack, opsi, dan perilaku keluarnya.
---

Binary-nya adalah `tapplack`. Halaman ini mencantumkan perintah, opsinya, dan apa yang dilakukannya.

## Sinopsis

```text
tapplack                          interactive session
tapplack <task...>                one-shot task
tapplack start [task...]          one-shot task, or the REPL
tapplack config [subcommand]      global JSON configuration
tapplack skills [subcommand]      third-party skills
tapplack status                   provider routing and readiness
tapplack doctor                   runtime diagnostics
tapplack help                     command help
tapplack version                  print the version
```

Argumen yang tidak cocok dengan perintah mana pun dan tidak diawali `-` diperlakukan sebagai tugas
sekali jalan. Argumen yang diawali `-` adalah opsi; letakkan tugas yang diawali tanda hubung setelah
`start --`.

## Opsi global

| Opsi | Efek |
| --- | --- |
| `--help`, `-h` | Cetak bantuan lalu keluar. |
| `--version`, `-v` | Cetak versi lalu keluar. |
| `--force` | Lewati gerbang intent. |

## `tapplack`

Tanpa argumen, membuka sesi interaktif. Setara dengan `tapplack start` tanpa tugas.

Di dalam sesi, perintah slash mengambil alih — lihat [Perintah slash](/id/reference/slash-commands/).

## `tapplack start`

```bash
tapplack start                          # interactive
tapplack start "task text"              # one-shot
tapplack start --force "task text"      # skip the intent gate
tapplack start --status                 # print routing, then exit
tapplack start --doctor                 # print diagnostics, then exit
tapplack start --help                   # start-specific help
```

| Opsi | Efek |
| --- | --- |
| `--force` | Lewati pengklasifikasi intent dan jalankan alur kerja. |
| `--status` | Cetak perutean provider lalu keluar. |
| `--doctor` | Cetak perutean plus diagnostik runtime lalu keluar. |
| `--help`, `-h` | Cetak bantuan `start`. |
| `--` | Hentikan penguraian opsi; sisanya adalah teks tugas, meskipun diawali `-`. |

`--status` dan `--doctor` tidak menjalankan tugas meskipun ada teks sekaligus.

## `tapplack config`

Alias `cfg` juga berfungsi.

| Bentuk | Efek |
| --- | --- |
| `tapplack config` | Editor interaktif pada TTY; ringkasan tersamar jika tidak. |
| `tapplack config show` | Cetak ringkasan tersamar. |
| `tapplack config path` | Cetak path konfigurasi aktif. |
| `tapplack config init [--force]` | Buat, atau atur ulang dengan `--force`. |
| `tapplack config edit` | Buka file di `$EDITOR` / Notepad. |
| `tapplack config get <key>` | Baca satu key bertitik (tersamar). |
| `tapplack config set <key> <value>` | Perbarui satu key bertitik. |
| `tapplack config key <provider> [key]` | Atur key provider (input tersamar). |
| `tapplack config model <target> [model]` | Atur model provider atau agen. |
| `tapplack config provider <agent> [id]` | Atur provider utama sebuah agen. |
| `tapplack config workspace [path]` | Tampilkan atau atur path workspace. |
| `tapplack config skill <subcommand>` | Teruskan ke `tapplack skills`. |

`--help` mencetak bantuan config lengkap, termasuk contoh.

:::caution[`init --force`]
`tapplack config init --force` mengganti file yang ada dengan templat. Perintah ini menghapus
pengaturan Anda, termasuk kunci API yang tersimpan. Cadangkan dulu.
:::

### Key bertitik

`get` dan `set` menggunakan path bertitik ke dalam JSON:

```bash
tapplack config get agents.assistant
tapplack config set mode multi
tapplack config set workflowOrder ceo,cto,senior_engineer,qa_reviewer
tapplack config set agents.assistant.fallback anthropic,openrouter,ollama
tapplack config set runtime.maxToolRounds 12
```

Nilai yang dipisahkan koma menjadi array bila skema mengharapkannya. Nilai divalidasi; provider,
alat, mode, dan level log yang tidak dikenal ditolak.

### Target `config model`

Target berupa id provider atau id agen:

```bash
tapplack config model gemini gemini-2.5-pro       # provider default model
tapplack config model assistant gpt-4.1-mini      # one agent's model
```

Ambiguitas diselesaikan dengan memeriksa daftar provider lebih dulu, lalu id agen.

## `tapplack skills`

Alias `skill` juga berfungsi.

| Bentuk | Efek |
| --- | --- |
| `tapplack skills` | Daftar skill dan keterikatan agen. |
| `tapplack skills show <id>` | Cetak instruksi sebuah skill. |
| `tapplack skills attach <agent> <id>` | Sematkan skill ke agen. |
| `tapplack skills detach <agent> <id>` | Lepas sematan. |
| `tapplack skills mode <agent> <mode>` | Atur `off`, `manual`, atau `auto`. |
| `tapplack skills add <id> --path <p>` | Daftarkan file atau direktori. |
| `tapplack skills add <id> --instructions "..."` | Daftarkan secara inline. |
| `tapplack skills remove <id>` | Hapus skill yang dideklarasikan. |
| `tapplack skills help` | Cara pakai. |

Lihat [Skill](/id/guides/skills/).

## `tapplack status`

Mencetak banner sesi, agen aktif beserta rantai provider-nya, dan kesiapan. Provider tanpa key
ditandai. `tapplack status` adalah pemeriksaan cepat; `tapplack doctor` menambahkan path dan batas.

## `tapplack doctor`

Mencetak semua yang dilakukan `status` plus:

- path konfigurasi,
- direktori workspace dan runs,
- batas runtime,
- lokasi log error.

Gunakan ini lebih dulu saat ada masalah. Lihat [Pemecahan masalah](/id/guides/troubleshooting/).

## `tapplack help`

Mencetak bantuan command center: perintah, gerbang intent, mode, agen, skill, path konfigurasi, dan
catatan prioritas lingkungan.

## `tapplack version`

Mencetak `tapplack <version>`.

## Perilaku keluar

| Situasi | Kode keluar |
| --- | --- |
| Sukses | `0` |
| Run sekali jalan gagal | `1` |
| Kesalahan fatal saat mulai (config buruk, nilai hilang) | Non-nol |
| Sesi interaktif berakhir dengan `/exit` | `0` |

Run sekali jalan yang dibatalkan tetap menulis artefak sebagian dan menetapkan kode keluar non-nol.

## Lingkungan

CLI membaca pengaturan dari variabel lingkungan lebih dulu, lalu `~/.tapplack/config.json`. CLI
**tidak** memuat file `.env` secara otomatis. Lihat [Variabel lingkungan](/id/reference/environment/).

## Contoh

```bash
# First-time setup
tapplack config key gemini
tapplack doctor

# One-shot work
tapplack start "add input validation to src/cli/args.ts"
tapplack --force "write a README for workspace"

# Config
tapplack config set mode multi
tapplack config set agents.senior_engineer.autoApply false
tapplack config show

# Skills
tapplack skills add pdf --path ~/.tapplack/skills/pdf
tapplack skills attach assistant pdf
tapplack skills mode assistant manual
```

## Selanjutnya

- [Perintah slash](/id/reference/slash-commands/) — perintah di dalam sesi.
- [File konfigurasi](/id/reference/config/) — skemanya.
- [Variabel lingkungan](/id/reference/environment/) — cara menimpanya.
