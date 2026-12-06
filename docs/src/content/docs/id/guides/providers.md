---
title: Provider dan model
description: Konfigurasikan provider, model, kunci API, rantai fallback, dan Ollama lokal.
---

Provider adalah layanan yang benar-benar menjalankan model. Tapplack hadir dengan sembilan provider,
masing-masing memiliki model default, variabel kunci API, dan base URL opsional.

## Provider yang didukung

| Id | Label | Model default | Variabel kunci API | Tanpa kunci |
| --- | --- | --- | --- | --- |
| `gemini` | Google Gemini | `gemini-2.5-flash` | `GEMINI_API_KEY` | Tidak |
| `anthropic` | Anthropic | `claude-sonnet-5-5` | `ANTHROPIC_API_KEY` | Tidak |
| `openai` | OpenAI | `gpt-4.1-mini` | `OPENAI_API_KEY` | Tidak |
| `groq` | Groq | `llama-3.3-70b-versatile` | `GROQ_API_KEY` | Tidak |
| `openrouter` | OpenRouter | `meta-llama/llama-3.3-70b-instruct:free` | `OPENROUTER_API_KEY` | Tidak |
| `together` | Together AI | `meta-llama/Llama-3.3-70B-Instruct-Turbo` | `TOGETHER_API_KEY` | Tidak |
| `mistral` | Mistral AI | `mistral-small-latest` | `MISTRAL_API_KEY` | Tidak |
| `deepseek` | DeepSeek | `deepseek-chat` | `DEEPSEEK_API_KEY` | Tidak |
| `ollama` | Ollama (lokal) | `qwen2.5:7b-instruct` | — | Ya |

Nilai default berada di level kode dan ditulis ke templat konfigurasi saat pertama kali dijalankan.
Anda dapat mengubah model, kunci, atau base URL mana pun per provider.

## Menambahkan kunci

Cara aman menyimpan kunci di file konfigurasi dengan input tersamarkan:

```bash
tapplack config key gemini
```

Atur model atau base URL sekaligus dengan perintah khusus:

```bash
tapplack config model gemini gemini-2.5-pro
tapplack config set providers.gemini.baseUrl https://example.com/v1
```

Lebih suka variabel lingkungan? Setel `GEMINI_API_KEY` (atau variabel yang sesuai) dan biarkan kunci
JSON kosong. Variabel lingkungan yang eksplisit menang atas file. Jangan commit file konfigurasi
yang berisi kunci.

## Membaca routing

`tapplack status` dan `tapplack doctor` mencetak agen aktif beserta rantainya. Provider tanpa kunci
ditandai; provider tanpa kunci seperti Ollama ditampilkan siap saat dapat dijangkau.

Di dalam sesi, header dan status bar menampilkan provider serta model utama, dan `/status` mencetak
routing yang sama.

## Model

Model dapat diatur pada dua tingkat, dengan urutan prioritas:

1. Bidang `model` agen (`agents.<id>.model`).
2. `model` provider (`providers.<id>.model`).
3. Default bawaan provider.

Ini memungkinkan beberapa agen berbagi satu provider dengan model berbeda:

```json
{
  "agents": {
    "assistant": { "provider": "gemini", "model": "gemini-2.5-pro" },
    "qa_reviewer": { "provider": "gemini", "model": "gemini-2.5-flash" }
  }
}
```

Atur model agen dari CLI:

```bash
tapplack config model assistant gemini-2.5-pro
```

## Rantai fallback

Setiap agen memiliki array `fallback`. Rantai efektifnya adalah `[provider, ...fallback]`. Saat
gagal, factory provider mencoba ulang provider saat ini dengan backoff, lalu beralih.

```json
{
  "agents": {
    "assistant": {
      "provider": "gemini",
      "fallback": ["anthropic", "openrouter", "groq", "ollama"]
    }
  }
}
```

Urutan penting. Letakkan provider yang andal dan berkualitas tinggi di awal, dan provider gratis atau
lokal di akhir. Kegagalan pada satu provider tidak membatalkan run jika provider berikutnya berhasil;
catatan tahap menunjukkan provider mana yang benar-benar menjawab.

Ubah rantai dengan daftar dipisahkan koma:

```bash
tapplack config set agents.assistant.fallback anthropic,openrouter,ollama
```

## Perilaku percobaan ulang

| Pengaturan | Default | Efek |
| --- | --- | --- |
| `retryAttempts` | `2` | Percobaan ulang pada provider yang sama sebelum fallback. |
| `retryBaseDelayMs` | `1200` | Jeda backoff pertama. |
| `retryMaxDelayMs` | `20000` | Batas atas backoff. |
| `requestTimeoutMs` | `120000` | Timeout per permintaan. |

Backoff tumbuh secara eksponensial antara nilai dasar dan maksimum. Timeout, 429, dan respons 5xx
dianggap dapat dicoba ulang; kesalahan autentikasi umumnya tidak, jadi perbaiki kuncinya daripada
mencoba ulang.

## Ollama lokal

Tidak perlu kunci. Jalankan server dan tarik model yang dikonfigurasi:

```bash
ollama serve
ollama pull qwen2.5:7b-instruct
```

Base URL default adalah `http://localhost:11434/v1`, endpoint yang kompatibel dengan OpenAI. Arahkan
ke host Ollama jarak jauh dengan menyetel `OLLAMA_BASE_URL` atau `providers.ollama.baseUrl`. Model
lokal adalah fallback terakhir yang baik dan opsi offline yang baik, tetapi kualitas dan kecepatan
bergantung pada model dan perangkat keras.

## Endpoint yang kompatibel dengan OpenAI

`openai`, `groq`, `openrouter`, `together`, `mistral`, `deepseek`, dan `ollama` semuanya memakai
klien yang kompatibel dengan OpenAI. Untuk mengarah ke layanan kompatibel lain, tambahkan atau
alihkan entri provider:

```json
{
  "providers": {
    "openrouter": {
      "apiKey": "",
      "model": "your-model",
      "baseUrl": "https://your-endpoint/v1"
    }
  }
}
```

Jaga id `providers.<id>` tetap dalam kumpulan yang didukung; id provider yang tidak dikenal akan
ditolak. Untuk memakai layanan lain, gunakan ulang id yang kompatibel dengan OpenAI dan setel base
URL-nya.

## Memverifikasi provider

```bash
tapplack status          # quick readiness
tapplack doctor          # readiness + paths + limits
```

Lalu jalankan tugas sepele dengan paksa untuk menguji rantai dari ujung ke ujung:

```bash
tapplack start --force "reply with the word ready"
```

## Selanjutnya

- [Agen](/id/guides/agents/) — tetapkan provider dan model per agen.
- [Variabel lingkungan](/id/reference/environment/) — setiap variabel provider.
- [File konfigurasi](/id/reference/config/) — skema provider lengkap.
