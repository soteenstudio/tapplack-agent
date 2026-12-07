---
title: File konfigurasi
description: Skema, default, dan aturan validasi lengkap ~/.tapplack/config.json.
---

Tapplack membaca satu file JSON. Halaman ini adalah referensi per bidang. Untuk alur kerja
penyuntingan yang praktis, lihat [Konfigurasi](/id/guides/configuration/).

## Lokasi

| Platform | Lokasi |
| --- | --- |
| Linux / macOS | `~/.tapplack/config.json` |
| Windows | `%USERPROFILE%\.tapplack\config.json` |

Timpa dengan `TAPPLACK_CONFIG`. File dibuat saat pertama kali dipakai. JSON yang tidak valid
dilaporkan, tidak pernah diganti diam-diam.

## Tingkat atas

```json
{
  "version": 1,
  "mode": "single",
  "singleAgent": "assistant",
  "finalAgent": "ceo",
  "company": { "name": "", "tagline": "", "mission": "" },
  "defaultProvider": "gemini",
  "runtime": {},
  "providers": {},
  "agents": {},
  "skills": {},
  "workflowOrder": ["ceo", "cto", "senior_engineer", "qa_reviewer"],
  "features": {}
}
```

| Bidang | Tipe | Default | Catatan |
| --- | --- | --- | --- |
| `version` | number | `1` | Versi skema. |
| `mode` | `"single"` \| `"multi"` | `"single"` | Mode eksekusi. |
| `singleAgent` | agent id | `"assistant"` | Agen yang dipakai dalam mode single. |
| `finalAgent` | agent id \| `null` | `"ceo"` | Tahap sintesis opsional dalam mode multi. |
| `company` | object | lihat di bawah | Identitas dan misi. |
| `defaultProvider` | provider id | `"gemini"` | Default tampilan/sesi. |
| `runtime` | object | lihat di bawah | Batas, path, kebijakan. |
| `providers` | object | lihat di bawah | Pengaturan per provider. |
| `agents` | object | lihat di bawah | Definisi agen. |
| `skills` | object | `{}` | Skill yang dideklarasikan. |
| `workflowOrder` | agent id[] | `["ceo","cto","senior_engineer","qa_reviewer"]` | Urutan mode multi. |
| `features` | object | lihat di bawah | Pengaturan pembelajaran, skill, delegasi, dan intervensi v0.2026.2. |

## `company`

| Bidang | Tipe | Default |
| --- | --- | --- |
| `name` | string | `"Tapplack Agent"` |
| `tagline` | string | `"Autonomous software delivery, orchestrated from your terminal."` |
| `mission` | string | Pernyataan misi bawaan. |

Nilai-nilai ini muncul di prompt dan laporan.

## `runtime`

| Bidang | Tipe | Default | Makna |
| --- | --- | --- | --- |
| `requestTimeoutMs` | number | `120000` | Timeout per permintaan. |
| `retryAttempts` | number | `2` | Percobaan ulang per provider. |
| `retryBaseDelayMs` | number | `1200` | Backoff awal. |
| `retryMaxDelayMs` | number | `20000` | Batas atas backoff. |
| `maxToolRounds` | number | `8` | Ronde alat per panggilan agen. |
| `maxAgentCallsPerRun` | number | `24` | Total panggilan per run. |
| `maxTaskRetries` | number | `3` | Percobaan ulang per tugas/tahap yang gagal. |
| `errorLogsDir` | string | `""` | Direktori log error; kosong berarti `<runsDir>/error-logs`. |
| `logLevel` | enum | `"info"` | `debug`, `info`, `warn`, `error`, `silent`. |
| `workspaceDir` | string | `"./workspace"` | Satu-satunya root yang dapat ditulisi. |
| `runsDir` | string | `"./runs"` | Root artefak. |
| `allowNetworkTools` | boolean | `false` | Alat web dan perintah paket jaringan. |

Path mendukung `~` dan diselesaikan menjadi path absolut. Path relatif diselesaikan dari lokasi CLI
dijalankan.

## `features`

Semua bidang opsional. Bidang yang tidak diisi memakai default di bawah ini.

| Path | Tipe | Default | Makna |
| --- | --- | --- | --- |
| `learning.enabled` | boolean | `true` | Simpan catatan berbobot waktu di perangkat ini. |
| `learning.maxEntries` | number | `40` | Jumlah maksimum entri yang diingat. |
| `learning.maxAgeDays` | number | `30` | Buang entri yang lebih tua dari ini. |
| `learning.contextChars` | number | `2000` | Anggaran karakter yang disuntikkan ke dalam run. |
| `learning.path` | string | `~/.tapplack/learning.json` | Lokasi penyimpanan. |
| `skillCreation.enabled` | boolean | `false` | Izinkan agen menulis skill baru. |
| `skillCreation.verify` | boolean | `true` | Baca ulang dan parse skill setelah ditulis. |
| `skillCreation.dedupe` | boolean | `true` | Tolak skill yang isinya sama. |
| `delegation.enabled` | boolean | `false` | Izinkan agen memanggil subagen. |
| `delegation.maxDepth` | number | `1` | Kedalaman anak; `1` melarang cucu. |
| `delegation.maxCalls` | number | `4` | Panggilan subagen per run. |
| `delegation.skipSimple` | boolean | `true` | Lewati delegasi untuk chat, meta, pertanyaan, dan input samar. |
| `intervention.enabled` | boolean | `true` | Izinkan pertanyaan terbatas saat run. |
| `intervention.maxQuestions` | number | `2` | Pertanyaan per run. |
| `intervention.maxOptions` | number | `4` | Opsi per pertanyaan (maksimal 6). |
| `intervention.timeoutMs` | number | `7000` | Batas waktu sebelum jawaban default dipakai. |
| `intervention.defaultAnswer` | string | `"Continue with the safest default."` | Jawaban saat timeout atau input kosong. |
| `independentVerification` | boolean | `true` | Utamakan tinjauan oleh agen lain daripada pembuatnya. |

Atur dengan kunci bertitik, misalnya:

```bash
tapplack config set features.delegation.enabled true
tapplack config set features.learning.maxAgeDays 14
```

## `providers`

Peta yang dikunci berdasarkan id provider. Setiap entri:

| Bidang | Tipe | Makna |
| --- | --- | --- |
| `apiKey` | string | Kredensial (hilangkan untuk Ollama). Kosong berarti “pakai variabel lingkungan”. |
| `model` | string | Override model. |
| `baseUrl` | string | Override endpoint (provider yang kompatibel dengan OpenAI). |

Id dan default yang didukung:

| Id | Model default | Base URL default |
| --- | --- | --- |
| `gemini` | `gemini-2.5-flash` | Endpoint Google |
| `anthropic` | `claude-sonnet-5-5` | Endpoint Anthropic |
| `openai` | `gpt-4.1-mini` | `https://api.openai.com/v1` |
| `groq` | `llama-3.3-70b-versatile` | `https://api.groq.com/openai/v1` |
| `openrouter` | `meta-llama/llama-3.3-70b-instruct:free` | `https://openrouter.ai/api/v1` |
| `together` | `meta-llama/Llama-3.3-70B-Instruct-Turbo` | `https://api.together.xyz/v1` |
| `mistral` | `mistral-small-latest` | `https://api.mistral.ai/v1` |
| `deepseek` | `deepseek-chat` | `https://api.deepseek.com/v1` |
| `ollama` | `qwen2.5:7b-instruct` | `http://localhost:11434/v1` |

Id provider yang tidak dikenal ditolak saat dimuat.

## `agents`

Peta dari id agen ke pengaturan. Id harus cocok dengan `^[a-z][a-z0-9_-]*$`. Id bawaan adalah
`assistant`, `ceo`, `researcher`, `cto`, `senior_engineer`, `qa_reviewer`; id lain diperbolehkan dan
mendapat default aman (tanpa alat).

| Bidang | Tipe | Default | Makna |
| --- | --- | --- | --- |
| `title` | string | judul bawaan atau id | Nama tampilan. |
| `division` | string | `"General"` | Label organisasi. |
| `provider` | provider id | bawaan atau `defaultProvider` | Provider utama. |
| `fallback` | provider id[] | bawaan atau `[]` | Urutan fallback. |
| `model` | string | tidak diatur | Menggantikan model provider. |
| `temperature` | number | bawaan (0.1–0.4) | Suhu sampling. |
| `maxTokens` | number | bawaan (4096–8192) | Anggaran output per panggilan. |
| `tools` | tool name[] | bawaan atau `[]` | Alat yang diizinkan. |
| `reportsTo` | agent id \| `null` | bawaan | Bagan organisasi prompt. |
| `prompt` | string | prompt bawaan | Prompt sistem kustom. |
| `rules` | string | tidak diatur | Aturan tambahan yang ditambahkan. |
| `outputContract` | string | tidak diatur | Format output yang ditambahkan. |
| `enabled` | boolean | `true` | Set `false` untuk melewatinya dalam pipeline. |
| `contextBudget` | number | bawaan | Anggaran karakter untuk konteks mode multi. |
| `tokenBudget` | number | bawaan | Batas atas token keras per pemanggilan. |
| `skills` | string[] | `[]` | Id skill yang disematkan. |
| `skillMode` | enum | `"off"` | `off`, `manual`, `auto`. |
| `skillBudget` | number | bawaan | Anggaran karakter untuk instruksi skill. |
| `autoApply` | boolean | `true` | Jalankan efek samping tanpa persetujuan. |

### Default agen bawaan

| Id | Provider | Fallback | Suhu | Max token | Alat |
| --- | --- | --- | --- | --- | --- |
| `assistant` | `gemini` | anthropic, openrouter, groq, ollama | 0.2 | 8192 | Delapan semuanya. |
| `ceo` | `gemini` | anthropic, groq, openrouter | 0.3 | 4096 | Tidak ada. |
| `researcher` | `gemini` | openrouter, groq, mistral | 0.4 | 4096 | File + web. |
| `cto` | `anthropic` | gemini, openrouter, groq | 0.2 | 6144 | `read_file`, `list_dir`. |
| `senior_engineer` | `groq` | openrouter, deepseek, together, ollama | 0.15 | 8192 | Delapan semuanya. |
| `qa_reviewer` | `openrouter` | groq, gemini, mistral | 0.1 | 4096 | `read_file`, `list_dir`, `run_command`. |

### Nama alat

`read_file`, `write_file`, `delete_file`, `rename_file`, `list_dir`, `run_command`, `web_search`,
`web_fetch`.

### Mode skill

| Nilai | Efek pada pemuatan | Efek pada `autoApply` |
| --- | --- | --- |
| `off` | Tanpa skill. | Tidak berubah. |
| `manual` | Skill yang disematkan dimuat lebih dulu. | Menetapkan `false`. |
| `auto` | Katalog + alat `use_skill`. | Menetapkan `true`. |

## `skills`

Peta dari id skill ke pengaturan.

| Bidang | Tipe | Makna |
| --- | --- | --- |
| `name` | string | Nama tampilan. |
| `description` | string | Ditampilkan di katalog. |
| `instructions` | string | Markdown inline. |
| `path` | string | File atau direktori yang berisi `SKILL.md`. |
| `enabled` | boolean | Set `false` untuk mengabaikannya. |

Instruksi dibatasi 40.000 karakter. Skill yang ditemukan di bawah `.tapplack/skills/` digabung dengan
yang dideklarasikan; entri yang dideklarasikan menang.

## Validasi

| Aturan | Perilaku |
| --- | --- |
| Id provider | Harus salah satu dari sembilan. |
| Id agen | `^[a-z][a-z0-9_-]*$`. |
| Nama alat | Harus salah satu dari delapan. |
| `mode` | `single` atau `multi`. |
| `skillMode` | `off`, `manual`, `auto`. |
| `logLevel` | Level yang didukung. |
| Angka | Harus finite dan positif bila berlaku. |

Bidang yang tidak dikenal ditoleransi agar config yang lebih baru dapat dibaca oleh build yang lebih
lama; nilai tidak valid untuk bidang yang dikenal ditolak dengan menyebut key yang bermasalah.

## Terkait

- [Variabel lingkungan](/id/reference/environment/) — diprioritaskan di atas file ini.
- [Konfigurasi](/id/guides/configuration/) — alur kerja penyuntingan.
- [Agen](/id/guides/agents/), [Provider](/id/guides/providers/), [Skill](/id/guides/skills/).
