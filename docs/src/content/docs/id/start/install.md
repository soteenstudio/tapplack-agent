---
title: Pasang
description: Pasang Tapplack Agent secara global, tambahkan kunci provider, dan verifikasi CLI.
---

Tapplack Agent adalah CLI Node.js. Ia membutuhkan **Node.js 20 atau lebih baru**. Pasang secara
global dengan npm.

## Kebutuhan

| Kebutuhan | Catatan |
| --- | --- |
| Node.js | `>= 20` (LTS disarankan) |
| Terminal | Terminal modern apa pun. TUI layar penuh bekerja paling baik di TTY sungguhan. |
| Provider | Setidaknya satu kunci API, atau server [Ollama](https://ollama.com) lokal. |

Periksa versi Node Anda:

```bash
node --version
```

## Pasang dari npm

```bash
npm install -g @tapplack-ai/tapplack-agent
```

Ini memasang perintah `tapplack`. Verifikasi:

```bash
tapplack --version
```

:::tip[Menggunakan pnpm]
`pnpm add -g @tapplack-ai/tapplack-agent` bekerja dengan cara yang sama. Jika Anda memakai pnpm,
pastikan direktori bin global ada di `PATH` Anda (`pnpm setup` mencetak baris yang perlu ditambahkan).
:::

## Tambahkan kunci provider

Tapplack membaca pengaturannya dari satu file JSON global. Saat pertama kali dipakai, ia membuat
`~/.tapplack/config.json` (di Windows: `%USERPROFILE%\.tapplack\config.json`). File itu tidak berisi
rahasia sampai Anda menambahkannya.

Atur kunci dengan perintah khusus, yang memakai input tersamarkan:

```bash
tapplack config key gemini
```

`gemini` hanya contoh. Provider yang didukung adalah `gemini`, `anthropic`, `openai`, `groq`,
`openrouter`, `together`, `mistral`, `deepseek`, dan `ollama`. Jalankan `tapplack status` untuk
melihat provider mana yang siap.

Anda juga dapat memberikan kunci melalui variabel lingkungan (`GEMINI_API_KEY`,
`ANTHROPIC_API_KEY`, …). Variabel lingkungan yang disetel eksplisit menang atas file JSON. Lihat
[Variabel lingkungan](/id/reference/environment/).

:::caution[Menggunakan model lokal]
Ollama tidak memerlukan kunci API. Jalankan secara lokal dan pastikan model yang disebut di
konfigurasi Anda sudah di-pull:

```bash
ollama serve
ollama pull qwen2.5:7b-instruct
```

Base URL Ollama default adalah `http://localhost:11434/v1`.
:::

## Pemeriksaan pertama

Jalankan perintah diagnostik:

```bash
tapplack doctor
```

Perintah ini mencetak path konfigurasi aktif, direktori workspace dan runs, pipeline agen, serta
kesiapan provider untuk agen yang aktif. Jika sebuah provider tidak memiliki kunci, provider itu
ditandai, dan perintah tersebut memberi tahu Anda cara memperbaikinya.

Anda juga dapat memeriksa konfigurasi tanpa memulai sesi:

```bash
tapplack config show     # masked summary
tapplack config path     # print the active config path
```

## Lokasi berkas

| Path | Fungsi |
| --- | --- |
| `~/.tapplack/config.json` | Konfigurasi global (ganti dengan `TAPPLACK_CONFIG`). |
| `~/.tapplack/skills/<id>/SKILL.md` | Paket skill tingkat pengguna yang ditemukan saat startup. |
| `<cwd>/.tapplack/skills/<id>/SKILL.md` | Paket skill tingkat proyek. |
| `./workspace` | Satu-satunya direktori yang boleh dibaca dan ditulis agen (dapat dikonfigurasi). |
| `./runs` | Artefak run dan transkrip sesi (dapat dikonfigurasi). |

Semua path relatif terhadap direktori tempat Anda menjalankan `tapplack`, kecuali dikonfigurasi
lain.

## Peningkatan versi

```bash
npm update -g @tapplack-ai/tapplack-agent
```

File konfigurasi Anda berada di luar paket, jadi peningkatan versi tidak pernah menyentuh
pengaturan Anda.

## Selanjutnya

- [Mulai cepat](/id/start/quickstart/) — jalankan tugas pertama Anda.
- [Konfigurasi](/id/guides/configuration/) — arahkan agen ke provider dan agen pilihan Anda.
