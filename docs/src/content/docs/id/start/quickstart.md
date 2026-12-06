---
title: Mulai cepat
description: Atur kunci, mulai sesi, jalankan tugas, dan temukan artefaknya.
---

Panduan ini menunjukkan jalur terpendek yang berguna: konfigurasikan satu provider, jalankan satu
tugas, lalu baca outputnya.

## 1. Atur kunci provider

```bash
tapplack config key gemini
```

Tempelkan kunci saat diminta. Input disamarkan dan disimpan di `~/.tapplack/config.json`.

Jika Anda lebih suka tidak menyimpan kunci di file, ekspor saja:

```bash
export GEMINI_API_KEY="your-key"
```

Di Windows PowerShell:

```powershell
$env:GEMINI_API_KEY = "your-key"
```

## 2. Periksa kesiapan

```bash
tapplack status
```

`status` menampilkan agen aktif dan rantai provider-nya, serta menandai provider yang tidak punya
kunci. Perbaiki apa pun yang ditandai sebelum melanjutkan. `tapplack doctor` mencetak informasi yang
sama ditambah path dan batas runtime.

## 3. Mulai sesi

```bash
tapplack
```

Anda akan melihat banner sesi yang menampilkan workspace, path konfigurasi, mode, perutean provider,
dan agen yang aktif. Setelah itu muncul prompt.

<figure class="tui-window">
  <figcaption>
    <span class="tui-window__title">tapplack — READY</span>
  </figcaption>
  <a class="tui-window__link" href="/images/tui/session-ready.png" target="_blank" rel="noreferrer">
    <img
      src="/images/tui/session-ready.png"
      alt="Sesi interaktif Tapplack dalam status READY, dengan tugas yang sudah diketik di bilah input."
      width="1108"
      height="544"
      decoding="async"
    />
  </a>
</figure>

Ketik tugas yang konkret:

```text
Create a small CLI that validates JSON files and exits non-zero on invalid input.
```

Tekan <kbd>Enter</kbd>. Gerbang intent memutuskan apa yang harus dilakukan:

- Sapaan atau pesan satu kata yang samar dijawab secara lokal, tanpa memanggil model.
- Pertanyaan mendapat satu jawaban singkat.
- Tugas yang konkret menjalankan alur kerja yang dikonfigurasi dan menulis artefak.

Selama run aktif, TUI menampilkan kemajuan, aktivitas alat, dan pemakaian token. Saat selesai,
laporan akhir dicetak dan disimpan.

## 4. Jalankan tugas sekali jalan

Anda tidak perlu REPL untuk satu tugas:

```bash
tapplack start "add a --strict flag to the JSON validator and update its tests"
```

Untuk melewati gerbang intent dan selalu menjalankan alur kerja, gunakan `--force`:

```bash
tapplack start --force "summarize the files in workspace"
```

Argumen apa pun setelah `tapplack` juga diperlakukan sebagai tugas sekali jalan:

```bash
tapplack "list the TypeScript files in workspace and describe them"
```

## 5. Temukan outputnya

Setiap run mendapat direktorinya sendiri:

```text
runs/<run-id>/
  FINAL.md          # the report to read first
  run.json          # structured summary: stages, tokens, latencies, errors
  01-ceo.md         # per-stage Markdown (multi-agent mode)
  01-ceo.json       # per-stage structured record
  ...
```

Mulailah dari `FINAL.md`. `run.json` adalah versi yang dapat dibaca mesin. File yang ditulis agen
berada di `workspace/`.

Sesi interaktif juga menulis transkrip ke `runs/sessions/<session-id>.md`.

## Tugas nyata yang minimal

Dari folder yang berisi sesuatu yang ingin Anda ubah:

```bash
cd ~/projects/my-app
tapplack
```

Lalu:

```text
Read package.json, add a "typecheck" script that runs tsc --noEmit,
and run it to confirm it passes.
```

Asisten default memiliki set alat lengkap, termasuk `read_file`, `write_file`, `list_dir`, dan
`run_command`. Ia akan membaca, mengubah, dan menjalankan pemeriksaan di dalam `workspace/`
(subfolder `workspace/` dari direktori peluncuran Anda secara default — lihat
[Workspace dan runs](/id/guides/safety/#workspace-confinement)).

## Perintah pertama yang berguna

| Perintah | Yang dilakukannya |
| --- | --- |
| `/help` | Menampilkan daftar perintah REPL. |
| `/status` | Menampilkan perutean provider. |
| `/history` | Menampilkan hasil tugas sebelumnya beserta alasannya. |
| `/logs` | Membuka tampilan log dan menggulirnya. |
| `/config` | Membuka editor konfigurasi interaktif. |
| `/skills` | Menampilkan skill dan binding agen. |
| `/exit` | Keluar dari sesi. |

Lihat [Perintah slash](/id/reference/slash-commands/) untuk daftar lengkapnya.

## Selanjutnya

- [Sesi interaktif](/id/guides/session/) — pelajari tab TUI dan bilah input.
- [Menjalankan tugas](/id/guides/tasks/) — kendalikan intent, percobaan ulang, dan pembatalan.
- [Persetujuan manusia](/id/guides/approval/) — tinjau penulisan dan perintah sebelum terjadi.
