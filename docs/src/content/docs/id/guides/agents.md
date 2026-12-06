---
title: Agen
description: Definisikan agen, tetapkan provider dan alat, atur anggaran, dan bentuk bagan organisasi.
---

Agen adalah pekerja bernama dengan rantai provider, model, alat, anggaran, dan prompt sendiri. Id
bawaan adalah default yang dapat Anda timpa; Anda juga dapat menambahkan agen yang sepenuhnya baru.

## Agen bawaan

| Id | Judul | Divisi | Provider | Alat |
| --- | --- | --- | --- | --- |
| `assistant` | Tapplack Assistant | General | `gemini` | Kedelapan alat. |
| `ceo` | Chief Executive Officer | Executive | `gemini` | Tidak ada. |
| `researcher` | Market & Tech Researcher | Research | `gemini` | File dan web. |
| `cto` | Chief Technology Officer | Engineering | `anthropic` | Hanya baca. |
| `senior_engineer` | Senior Engineer | Engineering | `groq` | Kedelapan alat. |
| `qa_reviewer` | QA Reviewer | Quality | `openrouter` | Baca, daftar, jalankan. |

Dalam mode single, hanya `singleAgent` yang berjalan — defaultnya `assistant`. Agen lain berguna saat
Anda mengaktifkan mode multi, dan selalu tersedia sebagai contoh referensi.

## Bidang agen

Agen berada di bawah `agents.<id>`:

```json
{
  "agents": {
    "assistant": {
      "title": "Tapplack Assistant",
      "division": "General",
      "provider": "gemini",
      "fallback": ["anthropic", "openrouter", "ollama"],
      "temperature": 0.2,
      "maxTokens": 8192,
      "tools": ["read_file", "write_file", "list_dir", "run_command"],
      "reportsTo": null,
      "skills": [],
      "skillMode": "off",
      "autoApply": true
    }
  }
}
```

| Bidang | Tipe | Arti |
| --- | --- | --- |
| `title` | string | Nama tampilan yang dipakai di laporan dan prompt. |
| `division` | string | Label organisasi yang dipakai di prompt. |
| `provider` | id provider | Provider utama. |
| `fallback` | id provider[] | Urutan fallback. |
| `model` | string | Timpaan model opsional. |
| `temperature` | number | Suhu sampling. |
| `maxTokens` | number | Anggaran token output per panggilan. |
| `tools` | nama alat[] | Alat yang boleh dipanggil agen ini. |
| `reportsTo` | id agen atau null | Dipakai untuk mendeskripsikan bagan organisasi di prompt. |
| `skills` | id skill[] | Skill yang disematkan. |
| `skillMode` | `off` \| `manual` \| `auto` | Cara skill dimuat. |
| `autoApply` | boolean | Apakah alat dengan efek samping berjalan tanpa persetujuan. |

Id yang tidak dikenal diperbolehkan selama cocok dengan `^[a-z][a-z0-9_-]*$`. Agen tanpa alat
eksplisit tidak mendapat alat kecuali Anda memberikannya; itulah default yang aman.

## Menambahkan agen kustom

Tambahkan entri di bawah `agents`, lalu rujuk dari `singleAgent` atau `workflowOrder`:

```json
{
  "mode": "single",
  "singleAgent": "docs_writer",
  "agents": {
    "docs_writer": {
      "title": "Documentation Writer",
      "division": "Docs",
      "provider": "anthropic",
      "fallback": ["gemini", "openrouter"],
      "temperature": 0.3,
      "maxTokens": 6144,
      "tools": ["read_file", "write_file", "list_dir"],
      "reportsTo": null
    }
  }
}
```

Beralih ke agen itu:

```bash
tapplack config set singleAgent docs_writer
```

Atau edit filenya langsung dengan `tapplack config edit`.

## Memilih alat

Berikan kumpulan alat terkecil yang cukup untuk pekerjaan itu.

| Tujuan | Alat yang disarankan |
| --- | --- |
| Tinjauan hanya baca | `read_file`, `list_dir` |
| Menulis dan merombak kode | `read_file`, `write_file`, `delete_file`, `rename_file`, `list_dir`, `run_command` |
| Riset | `read_file`, `list_dir`, `web_search`, `web_fetch` |
| Memverifikasi build dan tes | `read_file`, `list_dir`, `run_command` |

`run_command` sangat kuat meskipun masuk daftar putih; jauhkan dari agen yang hanya merencanakan
atau meninjau. Lihat [Keamanan dan izin](/id/guides/safety/).

## Anggaran dan temperature

`maxTokens` membatasi output setiap panggilan. `temperature` mengendalikan variasi: lebih rendah
untuk kode dan tinjauan, sedikit lebih tinggi untuk curah gagasan. Keduanya per agen, sehingga
peninjau murah dan insinyur mahal dapat hidup berdampingan.

Agen berhenti saat mencapai `maxTokens` atau anggaran putaran alat, lalu mengembalikan apa pun yang
sudah ada. Menaikkan `maxTokens` tidak menaikkan batas konteks provider itu sendiri.

## Organisasi dan prompt

`title`, `division`, dan `reportsTo` dipakai untuk mendeskripsikan posisi agen dalam organisasi saat
prompt dibangun. `reportsTo` diresolusikan ke judul induknya bila memungkinkan. Ini membentuk nada
dan tanggung jawab; ini tidak menegakkan izin. Izin berasal dari `tools` dan `autoApply`, yang
ditegakkan di kode.

## Timpaan lingkungan per agen

Setiap agen punya prefiks lingkungan: `ROLE_<ID>` dengan karakter non-alfanumerik diganti garis
bawah. Untuk `senior_engineer` menjadi `ROLE_SENIOR_ENGINEER`. Timpaannya meliputi:

```bash
ROLE_SENIOR_ENGINEER_PROVIDER=anthropic
ROLE_SENIOR_ENGINEER_MODEL=claude-sonnet-5-5
ROLE_SENIOR_ENGINEER_FALLBACK=openrouter,ollama
ROLE_SENIOR_ENGINEER_SKILLS=pdf,commit
ROLE_SENIOR_ENGINEER_SKILL_MODE=auto
ROLE_SENIOR_ENGINEER_AUTO_APPLY=0
```

Nilai ini menang atas file JSON. Berguna untuk run sekali pakai tanpa mengedit konfigurasi.

## Memeriksa agen

```bash
tapplack config show                     # masked summary, including agents
tapplack config get agents.assistant      # read one agent (JSON)
tapplack status                           # provider routing per active agent
```

Di dalam sesi, `/config` membuka editor interaktif dan `/status` menampilkan routing.

## Prompt agen

Agen bawaan memiliki prompt default yang kaya. Agen kustom tanpa prompt khusus tetap menerima prompt
dasar yang dapat dikonfigurasi, dibangun dari judul, divisi, dan garis pelaporannya. Prompt sistem
juga memuat daftar alat dan skill yang aktif.

## Selanjutnya

- [Alur kerja](/id/guides/workflows/) — bagaimana beberapa agen berjalan berurutan.
- [Skill](/id/guides/skills/) — lampirkan paket instruksi.
- [Persetujuan manusia](/id/guides/approval/) — kendalikan efek samping per agen.
