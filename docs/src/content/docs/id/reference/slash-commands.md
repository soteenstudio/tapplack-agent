---
title: Perintah slash
description: Setiap perintah di dalam sesi, subperintahnya, dan kapan memakainya.
---

Perintah slash berfungsi di sesi interaktif. Ketik `/` dan Tab akan melengkapi perintah serta
subperintah. Apa pun yang bukan perintah slash dikirim ke gerbang intent sebagai tugas atau pertanyaan.

## Indeks perintah

| Perintah | Deskripsi | Subperintah |
| --- | --- | --- |
| `/help` | Daftar perintah. | — |
| `/status` | Perutean provider dan kesiapan. | — |
| `/config` | Buka editor interaktif, atau akses config secara non-interaktif. | `show`, `get`, `set`, `menu`, `skill`, `key`, `edit`, `init`, `path` |
| `/skills` | Daftar skill dan sematkan ke agen. | `list`, `show`, `attach`, `detach`, `mode`, `add`, `remove`, `help` |
| `/apply` | Terapkan atau kelola aksi gerbang manusia yang tertunda. | `status`, `cancel`, `help` |
| `/view` | Ganti halaman TUI. | `main`, `execution`, `approval`, `logs`, `config`, `menu` |
| `/logs` | Buka inspektur log atau gulirkan. | `top`, `bottom`, `up`, `down` |
| `/menu` | Menu tampilan/pintasan interaktif. | — |
| `/next` | Halaman TUI berikutnya. | — |
| `/prev` | Halaman TUI sebelumnya. | — |
| `/history` | Tampilkan hasil tugas. | `clear` |
| `/force` | Lewati gerbang intent dan jalankan tugas. | — |
| `/exit` | Keluar. | — |
| `/quit` | Keluar. | — |

## `/help`

Mencetak daftar perintah dan pengingat satu baris tentang gerbang intent serta pelengkapan Tab.

## `/status`

Mencetak tampilan perutean yang sama dengan `tapplack status`: agen aktif, rantai provider, dan
provider mana yang siap. Gunakan setelah mengganti provider atau memasukkan key.

## `/config`

Tanpa argumen, membuka editor interaktif. Di TUI layar penuh, ini beralih ke tab CONFIG; jika tidak,
ini membuka menu berbasis baris.

Bentuk non-interaktif diteruskan ke CLI:

```text
/config show
/config get agents.assistant
/config set mode multi
/config set agents.assistant.fallback anthropic,openrouter
/config key              (opens masked key entry in the menu)
/config edit             (opens the file in an editor)
/config init [--force]
/config path
```

Setelah perintah yang mengubah data, sesi memuat ulang config di memori sebelum tugas berikutnya.
`/config key` tanpa argumen dan `/config edit` dialihkan ke menu karena keduanya memerlukan status
terminal yang tidak dimiliki REPL.

## `/skills`

```text
/skills                          list skills, modes, and agent pins
/skills show <id>                print one skill
/skills attach <agent> <id>      pin
/skills detach <agent> <id>      unpin
/skills mode <agent> <mode>      off | manual | auto
/skills add <id> --path <p>      register a file/dir
/skills add <id> --instructions "..."
/skills remove <id>
/skills help
```

Mengatur `manual` juga mematikan `autoApply`; `auto` menyalakannya. Perubahan langsung ditulis ke
JSON global dan memuat ulang config sesi.

## `/apply`

```text
/apply           apply the pending action
/apply status    inspect it, with a preview
/apply cancel    discard it
/apply help
```

Jika tidak ada yang tertunda, perintah ini menjelaskan cara membuatnya (`autoApply: false`, lalu
jalankan tugas). Lihat [Persetujuan manusia](/id/guides/approval/).

## `/view`

```text
/view main
/view execution
/view approval
/view logs
/view config
/view menu
```

Setara dengan tombol angka dan tab. Lihat [Sesi interaktif](/id/guides/session/).

## `/logs`

```text
/logs            open the log view
/logs top        oldest line
/logs bottom     newest line
/logs up         scroll to older lines
/logs down       scroll to newer lines
```

Inspektur log mencakup level dan path log error sementara.

## `/menu`

Membuka menu modal: tampilan dan pintasan. Tombol panah memindahkan, Enter memilih, `1`–`6` melompat,
Esc menutup. <kbd>Ctrl+G</kbd> melakukan hal yang sama.

## `/next` dan `/prev`

Memutar urutan tampilan: MAIN → EXECUTION → APPROVAL → LOGS → CONFIG → MENU → MAIN.

## `/history`

```text
/history          show task outcomes (success / failed / pending + reason)
/history clear    reset the history
```

Hasil juga dibawa ke prompt berikutnya sebagai konteks.

## `/force`

```text
/force <task>
```

Menjalankan tugas sebagai pekerjaan, melewati gerbang intent. Gunakan saat tugas konkret dirumuskan
terlalu singkat dan jika tidak akan diklasifikasikan sebagai samar.

## `/exit` dan `/quit`

Meninggalkan sesi. Transkrip tetap tersimpan di `runs/sessions/`. <kbd>Ctrl+D</kbd> mengirim `/exit`.

## Perilaku pelengkapan

- Ketik `/` untuk melihat semua perintah.
- Ketik awalan seperti `/co` untuk menyaring.
- Setelah spasi, subperintah ditawarkan.
- <kbd>Tab</kbd> menerima baris yang disorot.
- <kbd>Enter</kbd> menjalankan perintah lengkap, atau menerima yang sebagian.
- <kbd>↑</kbd>/<kbd>↓</kbd> memindahkan sorotan.
- <kbd>Esc</kbd> menutup daftar tanpa menghapus baris.

## Selanjutnya

- [Perintah CLI](/id/reference/cli/) — perintah shell.
- [Pintasan keyboard](/id/reference/keyboard/) — setiap pengikatan tombol.
- [Sesi interaktif](/id/guides/session/) — tampilan secara detail.
