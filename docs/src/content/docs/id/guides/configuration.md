---
title: Konfigurasi
description: File konfigurasi, urutan prioritas, alur pengeditan, kunci bertitik, dan perubahan yang aman.
---

Semua setelan permanen tersimpan dalam satu file JSON. Tidak ada konfigurasi lokal proyek dan tidak
ada pemuatan `.env`; variabel lingkungan hanyalah penimpa opsional.

## File konfigurasi

| Platform | Lokasi bawaan |
| --- | --- |
| Linux / macOS | `~/.tapplack/config.json` |
| Windows | `%USERPROFILE%\.tapplack\config.json` |

Arahkan ke lokasi lain dengan `TAPPLACK_CONFIG`:

```bash
TAPPLACK_CONFIG=/path/to/config.json tapplack status
```

File dibuat saat pertama kali digunakan dengan templat lengkap dan valid, tanpa rahasia. Jika berisi
JSON tidak valid, Tapplack melaporkan kesalahan dan menolak melanjutkan alih-alih diam-diam menulis
ulang setelan Anda.

## Prioritas

Untuk setiap setelan:

1. **Variabel lingkungan**, bila disetel secara eksplisit.
2. Nilai **file konfigurasi**.
3. **Nilai bawaan.**

Variabel lingkungan menang. Ini memungkinkan CI atau shell sekali pakai menimpa nilai tanpa menyentuh
file.

## Empat cara mengedit

### 1. Editor interaktif

```bash
tapplack config
```

Di luar TUI layar penuh, pada TTY, ini membuka menu interaktif untuk provider, agen, dan runtime.
Jika tidak, perintah mencetak ringkasan tersamar. Di dalam sesi Anda juga dapat memakai `/config` atau
tab CONFIG.

### 2. Perintah kunci bertitik

```bash
tapplack config set mode multi
tapplack config set singleAgent assistant
tapplack config set workflowOrder ceo,cto,senior_engineer,qa_reviewer
tapplack config set runtime.workspaceDir ./work
tapplack config set agents.assistant.skillMode manual
tapplack config set agents.assistant.skills pdf,commit
```

`set` memvalidasi tipe dan menolak provider, alat, mode, dan level log yang tidak dikenal. String yang
dipisahkan koma dipecah menjadi array di tempat skema mengharapkannya.

Baca nilai (disamarkan untuk rahasia):

```bash
tapplack config get agents.assistant
tapplack config get providers.gemini.model
```

### 3. Pintasan ramah

```bash
tapplack config key gemini                 # masked key input
tapplack config model gemini gemini-2.5-pro
tapplack config model assistant gpt-4.1-mini
tapplack config provider cto anthropic
tapplack config workspace ./work
```

### 4. Edit langsung

```bash
tapplack config edit
```

Ini membuka file di `$EDITOR`, atau Notepad di Windows. Setelah mengedit, jalankan `tapplack status`
untuk memastikan file masih dapat diurai. File divalidasi saat dimuat.

## Memeriksa konfigurasi

```bash
tapplack config path     # the active file path
tapplack config show     # masked summary of the whole config
tapplack config init     # create if missing
tapplack config init --force   # reset to the template (destroys settings)
```

Rahasia disamarkan pada setiap jalur baca, sehingga `show` dan `get` tidak pernah mencetak kunci
secara utuh.

## Menerapkan perubahan

- **Perintah CLI** berlaku pada pemanggilan `tapplack` berikutnya.
- **Di dalam sesi**, perintah `/config` atau `/skills` yang mengubah data memuat ulang konfigurasi di
  memori sebelum tugas berikutnya. Tab CONFIG hanya menulis saat tombol `s` ditekan.
- **Edit file langsung** saat sesi berjalan tidak akan terdeteksi sampai sesi memuat ulang
  konfigurasi atau Anda memulainya ulang. Mulai ulang untuk memastikan.

## Contoh lengkap

```json
{
  "version": 1,
  "mode": "single",
  "singleAgent": "assistant",
  "finalAgent": "ceo",
  "company": {
    "name": "Tapplack Agent",
    "tagline": "Autonomous software delivery, orchestrated from your terminal.",
    "mission": "Turn a product vision into a reviewed, runnable artifact."
  },
  "defaultProvider": "gemini",
  "runtime": {
    "requestTimeoutMs": 120000,
    "retryAttempts": 2,
    "retryBaseDelayMs": 1200,
    "retryMaxDelayMs": 20000,
    "maxToolRounds": 8,
    "maxAgentCallsPerRun": 24,
    "logLevel": "info",
    "workspaceDir": "./workspace",
    "runsDir": "./runs",
    "allowNetworkTools": false,
    "maxTaskRetries": 3,
    "errorLogsDir": ""
  },
  "providers": {
    "gemini": { "apiKey": "", "model": "gemini-2.5-flash" },
    "anthropic": { "apiKey": "", "model": "claude-sonnet-5-5" },
    "ollama": { "model": "qwen2.5:7b-instruct", "baseUrl": "http://localhost:11434/v1" }
  },
  "agents": {
    "assistant": {
      "title": "Tapplack Assistant",
      "division": "General",
      "provider": "gemini",
      "fallback": ["anthropic", "ollama"],
      "temperature": 0.2,
      "maxTokens": 8192,
      "tools": ["read_file", "write_file", "list_dir", "run_command"],
      "reportsTo": null,
      "skills": [],
      "skillMode": "off",
      "autoApply": true
    }
  },
  "skills": {},
  "workflowOrder": ["ceo", "cto", "senior_engineer", "qa_reviewer"]
}
```

Skema lengkap ada di [File konfigurasi](/id/reference/config/).

## Aturan validasi

| Bidang | Aturan |
| --- | --- |
| Id provider | Salah satu dari sembilan id yang didukung. |
| Id agen | `^[a-z][a-z0-9_-]*$`. |
| Nama alat | Salah satu dari delapan alat yang didukung. |
| `mode` | `single` atau `multi`. |
| `skillMode` | `off`, `manual`, atau `auto`. |
| `logLevel` | Level yang didukung. |
| `maxTokens`, batas | Angka positif. |

Nilai yang tidak valid ditolak dengan pesan yang menyebut kunci bermasalah. Inilah sebabnya perintah
kunci bertitik lebih aman daripada mengedit manual.

## Cadangan dan versi

Konfigurasi adalah file biasa. Salin sebelum perubahan besar:

```bash
cp ~/.tapplack/config.json ~/.tapplack/config.backup.json
```

Jangan commit konfigurasi yang berisi kunci API. Jika Anda ingin membagikan penyiapan, bagikan
templat dengan bidang `apiKey` kosong dan gunakan variabel lingkungan untuk rahasia.

## Selanjutnya

- [Referensi file konfigurasi](/id/reference/config/) — setiap bidang dan bawaannya.
- [Variabel lingkungan](/id/reference/environment/) — timpa tanpa mengedit.
- [Pemecahan masalah](/id/guides/troubleshooting/) — saat perubahan konfigurasi merusak run.
