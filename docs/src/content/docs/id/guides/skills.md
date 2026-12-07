---
title: Skill
description: Pasang paket skill Markdown, temukan, dan ikat ke agen dalam mode off, manual, atau auto.
---

Skill adalah paket instruksi Markdown. Ia menambahkan panduan yang dapat dipakai ulang — gaya
internal, daftar periksa, prosedur domain — ke agen tanpa mengedit prompt.

## Dari mana skill berasal

Tapplack menemukan skill dari disk dan dari konfigurasi. Sumber yang lebih akhir menimpa sumber
sebelumnya:

1. `~/.tapplack/skills/<id>/SKILL.md` (level pengguna)
2. `<cwd>/.tapplack/skills/<id>/SKILL.md` (level proyek)
3. `<workspace>/.tapplack/skills/<id>/SKILL.md` (level workspace)
4. Entri `skills.<id>` di konfigurasi (inline atau berbasis file)

File skill yang rusak dilewati, bukan fatal, sehingga satu paket pihak ketiga yang buruk tidak
dapat menjatuhkan CLI. Instruksi dibatasi 40.000 karakter.

## Format SKILL.md

Buat direktori bernama sesuai id skill, berisi `SKILL.md`:

```text
~/.tapplack/skills/pdf/
  SKILL.md
```

```markdown
# pdf

Use this skill when the task involves reading or writing PDF files.

- Prefer `pdftotext` for extraction.
- Never rasterize unless asked.
- Report page counts explicitly.
```

Id harus cocok dengan `^[a-z][a-z0-9_-]*$`. Nama direktori adalah id.

## Mode skill

Setiap agen memiliki `skillMode`:

| Mode | Perilaku | Konsekuensi |
| --- | --- | --- |
| `off` | Tidak ada skill yang dimuat. | Paling bersih, paling murah. |
| `manual` | Hanya skill yang disematkan yang dimuat awal ke prompt. | Dapat diprediksi dan murah. Menyetel ini juga menyetel `autoApply: false`. |
| `auto` | Model melihat katalog dan memanggil alat `use_skill` saat dibutuhkan. | Nyaman, tetapi setiap pemuatan adalah putaran alat tambahan dan bisa lebih mahal. Menyetel ini juga menyetel `autoApply: true`. |

Keterkaitan ini disengaja:

- **manual** berarti manusia mengurasi apa yang diketahui agen di awal, dan efek samping menunggu
  manusia untuk menerapkannya.
- **auto** berarti agen memilih skill sendiri, sehingga ia juga dipercaya menerapkan tindakan
  sendiri.

Anda dapat menimpa `autoApply` setelah menyetel mode jika butuh kombinasi berbeda.

## Mengelola skill dari CLI

Perintah tingkat atas:

```bash
tapplack skills                       # list skills and bindings
tapplack skills show <id>             # print instructions
tapplack skills attach <agent> <id>   # pin to an agent
tapplack skills detach <agent> <id>   # unpin
tapplack skills mode <agent> <mode>   # off | manual | auto
tapplack skills add <id> --path <p>   # register a file/dir
tapplack skills remove <id>           # remove a declared skill
```

Di dalam sesi, operasi yang sama tersedia sebagai `/skills ...`. Lihat
[Perintah slash](/id/reference/slash-commands/).

## Mendaftarkan skill di konfigurasi

Inline:

```json
{
  "skills": {
    "commit": {
      "description": "Conventional commit messages",
      "instructions": "Use conventional commits. Subject in imperative mood, <= 72 chars.",
      "enabled": true
    }
  }
}
```

Berbasis file:

```json
{
  "skills": {
    "pdf": {
      "description": "PDF handling rules",
      "path": "~/.tapplack/skills/pdf",
      "enabled": true
    }
  }
}
```

`path` dapat menunjuk ke file `SKILL.md` atau direktori yang memuatnya.

## Mengikat skill ke agen

Penyematan menaruh id skill pada agen dan menyetel `skillMode` ke `manual` (mematikan `autoApply`):

```bash
tapplack skills attach assistant pdf
tapplack skills attach assistant commit
```

Atau edit JSON-nya:

```json
{
  "agents": {
    "assistant": {
      "skills": ["pdf", "commit"],
      "skillMode": "manual"
    }
  }
}
```

Dalam mode manual, instruksi setiap skill yang disematkan dimuat awal. Jaga daftarnya pendek dan
relevan; paket besar menghabiskan konteks pada setiap panggilan.

## Mode auto

```bash
tapplack skills mode assistant auto
```

Dalam mode auto, agen melihat katalog skill yang tersedia dan memuatnya dengan alat `use_skill` saat
menilai relevan. Ini fleksibel, tetapi memakan putaran tambahan dan bisa kurang dapat diprediksi.
Cocok bila agen menghadapi tugas yang beragam dan Anda tidak ingin menyematkan banyak skill.

## Memeriksa hasilnya

```bash
tapplack skills            # table of skills, modes, and pins
tapplack skills show pdf   # exact instructions the agent sees
tapplack config show       # masked config, including agents' skill bindings
```

Tabel skill menandai mode dan skill tersemat tiap agen, sehingga Anda dapat memastikan pengaturan
efektif sebelum run.

## Pembuatan skill mandiri

Nonaktif secara default. Dengan `features.skillCreation.enabled: true`, agen boleh memanggil
`create_skill` dengan nama, deskripsi, dan instruksi. Draf di-parse, duplikat ditolak jika `dedupe`
aktif, dan file yang ditulis di `~/.tapplack/skills/<id>/SKILL.md` dibaca ulang serta di-parse lagi
sebelum skill diterima. Skill yang sempit dan jelas lebih aman daripada aturan umum dari satu kasus.
Lihat [File konfigurasi](/id/reference/config/).

## Berbagi skill

Skill adalah Markdown biasa, sehingga dapat ditinjau dan diberi versi seperti kode. Untuk penggunaan
tim, commit di bawah `<project>/.tapplack/skills/` agar semua orang mendapat paket yang sama. Untuk
penggunaan pribadi, simpan di `~/.tapplack/skills/`.

Hindari menaruh rahasia di skill; isinya dikirim ke provider sebagai bagian dari prompt.

## Selanjutnya

- [Agen](/id/guides/agents/) — tempat skill diikat.
- [Konfigurasi](/id/guides/configuration/) — alur kerja JSON.
- [Persetujuan manusia](/id/guides/approval/) — keterkaitan manual/auto dalam praktik.
