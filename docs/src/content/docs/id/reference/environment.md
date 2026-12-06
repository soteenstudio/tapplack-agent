---
title: Variabel lingkungan
description: Setiap override yang didukung dan urutan resolusinya.
---

Variabel lingkungan adalah override opsional yang dilapiskan di atas file konfigurasi. Ini berguna
untuk CI, container, dan run sekali pakai tanpa menyunting JSON.

## Urutan resolusi

Untuk setiap pengaturan:

1. **Lingkungan proses**, bila variabel diatur dan tidak kosong.
2. **`~/.tapplack/config.json`**.
3. **Default bawaan.**

Variabel yang kosong atau hanya berisi spasi diperlakukan sebagai tidak diatur. File `.env`
**tidak** dimuat otomatis; ekspor variabel di shell Anda, atau gunakan file konfigurasi.

## Inti

| Variabel | Makna |
| --- | --- |
| `TAPPLACK_CONFIG` | Path ke file konfigurasi (mendukung `~`). |
| `TAPPLACK_MODE` | `single` atau `multi`. |
| `TAPPLACK_SINGLE_AGENT` | Id agen untuk mode single. |
| `TAPPLACK_FINAL_AGENT` | Id agen sintesis akhir, atau kosong untuk menonaktifkan. |
| `TAPPLACK_WORKFLOW_ORDER` | Urutan mode multi yang dipisahkan koma. |
| `COMPANY_NAME` | Nama perusahaan. |
| `COMPANY_TAGLINE` | Tagline. |
| `COMPANY_MISSION` | Teks misi. |

## Provider

Setiap provider memiliki variabel key. Provider yang kompatibel dengan OpenAI juga memiliki variabel
model dan base-URL.

| Provider | Key | Model | Base URL |
| --- | --- | --- | --- |
| `gemini` | `GEMINI_API_KEY` | `GEMINI_MODEL` | — |
| `anthropic` | `ANTHROPIC_API_KEY` | `ANTHROPIC_MODEL` | — |
| `openai` | `OPENAI_API_KEY` | `OPENAI_MODEL` | `OPENAI_BASE_URL` |
| `groq` | `GROQ_API_KEY` | `GROQ_MODEL` | `GROQ_BASE_URL` |
| `openrouter` | `OPENROUTER_API_KEY` | `OPENROUTER_MODEL` | `OPENROUTER_BASE_URL` |
| `together` | `TOGETHER_API_KEY` | `TOGETHER_MODEL` | `TOGETHER_BASE_URL` |
| `mistral` | `MISTRAL_API_KEY` | `MISTRAL_MODEL` | `MISTRAL_BASE_URL` |
| `deepseek` | `DEEPSEEK_API_KEY` | `DEEPSEEK_MODEL` | `DEEPSEEK_BASE_URL` |
| `ollama` | — | `OLLAMA_MODEL` | `OLLAMA_BASE_URL` |

`GEMINI_BASE_URL` dan `ANTHROPIC_BASE_URL` bukan bagian dari katalog provider; gunakan
`providers.<id>.baseUrl` di JSON untuk endpoint kustom pada keduanya, atau andalkan default SDK.

## Runtime

| Variabel | Tipe | Default |
| --- | --- | --- |
| `REQUEST_TIMEOUT_MS` | number | `120000` |
| `RETRY_ATTEMPTS` | number | `2` |
| `RETRY_BASE_DELAY_MS` | number | `1200` |
| `RETRY_MAX_DELAY_MS` | number | `20000` |
| `MAX_TOOL_ROUNDS` | number | `8` |
| `MAX_AGENT_CALLS_PER_RUN` | number | `24` |
| `MAX_TASK_RETRIES` | number | `3` |
| `LOG_LEVEL` | enum | `info` |
| `DEFAULT_WORKSPACE` | path | `./workspace` |
| `DEFAULT_RUNS_DIR` | path | `./runs` |
| `ALLOW_NETWORK_TOOLS` | bool | `false` |
| `ERROR_LOGS_DIR` | path | `<runsDir>/error-logs` |

Boolean menerima `1`, `true`, `yes`, `on`.

## Override per agen

Setiap agen memiliki prefiks: `ROLE_` diikuti id dalam huruf besar dengan karakter non-alfanumerik
diganti garis bawah.

Untuk agen `senior_engineer`:

| Variabel | Makna |
| --- | --- |
| `ROLE_SENIOR_ENGINEER_PROVIDER` | Id provider utama. |
| `ROLE_SENIOR_ENGINEER_MODEL` | Override model. |
| `ROLE_SENIOR_ENGINEER_FALLBACK` | Id fallback yang dipisahkan koma. |
| `ROLE_SENIOR_ENGINEER_SKILLS` | Id skill yang disematkan, dipisahkan koma. |
| `ROLE_SENIOR_ENGINEER_SKILL_MODE` | `off`, `manual`, `auto`. |
| `ROLE_SENIOR_ENGINEER_AUTO_APPLY` | `1`/`true` atau `0`/`false`. |

Id provider yang tidak dikenal dalam `_FALLBACK` dibuang dengan peringatan. Provider utama tidak
pernah ditambahkan ke daftar fallback-nya sendiri.

## Terminal dan UI

| Variabel | Efek |
| --- | --- |
| `TAPPLACK_NO_TUI` | `1` menonaktifkan TUI layar penuh. |
| `TAPPLACK_ASCII` | `1` memaksa glyph ASCII. |
| `TAPPLACK_UNICODE` | `1` memaksa glyph Unicode. |
| `NO_COLOR` | Nilai apa pun yang tidak kosong menonaktifkan warna. |
| `TERM` | `dumb` menonaktifkan TUI dan warna. |
| `EDITOR` | Editor yang dipakai oleh `tapplack config edit`. |

TUI memerlukan TTY. Mengatur `TAPPLACK_NO_TUI=1` adalah cara andal untuk mendapatkan output biasa
yang ditambahkan berurutan di skrip dan CI.

## Interaksi provider dan agen

Override lingkungan diterapkan setelah file JSON dibaca, sehingga menang. Variabel `ROLE_*` untuk
agen yang tidak ada diabaikan. Key provider di lingkungan membuat provider tersebut “terkonfigurasi”
meskipun key di JSON kosong.

## Contoh

Bash:

```bash
export GEMINI_API_KEY="..."
export TAPPLACK_MODE=multi
export DEFAULT_WORKSPACE="$PWD"
export ALLOW_NETWORK_TOOLS=1
tapplack doctor
```

PowerShell:

```powershell
$env:GEMINI_API_KEY = "..."
$env:TAPPLACK_MODE = "multi"
$env:DEFAULT_WORKSPACE = (Get-Location).Path
tapplack doctor
```

Run sekali pakai tanpa ekspor:

```bash
ROLE_ASSISTANT_MODEL=gemini-2.5-pro tapplack start --force "explain workspace"
```

## Terkait

- [File konfigurasi](/id/reference/config/) — pengaturan yang sama di disk.
- [Konfigurasi](/id/guides/configuration/) — prioritas dan penyuntingan.
- [Pemecahan masalah](/id/guides/troubleshooting/) — pastikan override berlaku.
