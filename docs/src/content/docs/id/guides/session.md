---
title: Sesi interaktif
description: Gunakan TUI layar penuh — tab, bilah input, log, editor konfigurasi, dan menu.
---

Menjalankan `tapplack` tanpa tugas akan membuka sesi interaktif. Di terminal sungguhan ia memakai
TUI layar penuh; run yang dipipa atau non-TTY beralih ke output tambahan biasa.

## Memulai sesi

```bash
tapplack            # interactive
tapplack start      # same thing
```

Saat startup, sesi mencetak header berisi workspace, path konfigurasi, mode, perutean provider, dan
agen yang aktif. Transkrip sesi baru dibuat di bawah `runs/sessions/`.

## TUI sekilas

Viewport-nya tetap. Pembaruan melukis ulang layar yang sama alih-alih menggulir, sehingga output
tidak pernah menumpuk. Dari atas ke bawah Anda melihat:

1. Banner atau bilah tab ringkas.
2. Tampilan aktif.
3. Bilah status: provider, model, token, fase eksekusi, dan path error sementara terbaru.
4. Bilah input, selalu di baris yang sama.
5. Bilah petunjuk.

Saat terminal terlalu kecil untuk banner, banner dihilangkan dan bilah tab ringkas dipertahankan,
sehingga konten tidak pernah terdorong keluar layar.

## Tab

| Tab | Isinya |
| --- | --- |
| **MAIN** | Obrolan dan output tugas. Di sinilah Anda mengetik. |
| **EXECUTION** | Aktivitas alat dan runner perintah secara langsung. |
| **APPROVAL** | Tindakan gerbang manusia yang pending, beserta pratinjaunya. |
| **LOGS** | Inspektur log dan error sementara yang dapat digulir. |
| **CONFIG** | Editor di dalam terminal untuk provider, agen, runtime, dan fitur. |
| **MENU** | Pemilih pintasan / tampilan. |

Pindah tab dengan <kbd>Tab</kbd> dan <kbd>Shift+Tab</kbd>, atau lompat langsung dengan
<kbd>1</kbd>–<kbd>6</kbd>. Anda juga dapat memakai `/view <tab>`, `/next`, dan `/prev`.

## Mengetik dan menyunting

Bilah input adalah editor baris sungguhan, bukan penerusan readline, sehingga output dari tugas lain
tidak pernah merusak apa yang sedang Anda ketik.

| Tombol | Aksi |
| --- | --- |
| <kbd>Enter</kbd> | Mengirim baris (atau menerima perintah slash yang disorot). |
| <kbd>Shift+Enter</kbd> / <kbd>Alt+Enter</kbd> | Menyisipkan baris baru. |
| <kbd>Tab</kbd> | Melengkapi perintah slash atau menerima saran yang disorot. |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Berpindah antar baris, lalu menelusuri riwayat input. |
| <kbd>←</kbd> / <kbd>→</kbd> | Memindahkan kursor. |
| <kbd>Home</kbd> / <kbd>Ctrl+A</kbd> | Awal baris saat ini. |
| <kbd>End</kbd> / <kbd>Ctrl+E</kbd> | Akhir baris saat ini. |
| <kbd>Ctrl+J</kbd> | Menyisipkan baris baru. |
| <kbd>Backspace</kbd> / <kbd>Delete</kbd> | Menghapus di sekitar kursor. |
| <kbd>PgUp</kbd> / <kbd>PgDn</kbd> | Menggulir tampilan aktif. |
| <kbd>Ctrl+G</kbd> | Membuka menu. |
| <kbd>Ctrl+C</kbd> | Membatalkan tugas yang berjalan, membatalkan penyuntingan konfigurasi, atau membersihkan input. |
| <kbd>Ctrl+D</kbd> | Mengirim `/exit` dan keluar. |
| <kbd>Esc</kbd> | Menutup daftar slash atau membersihkan saran. |

Riwayat menyimpan 200 entri terakhir dan melewati duplikat yang berurutan.

## Pelengkapan slash

Ketik `/` dan daftar saran akan muncul. <kbd>↑</kbd>/<kbd>↓</kbd> memindahkan sorotan,
<kbd>Tab</kbd> menerima, <kbd>Enter</kbd> menjalankan perintah yang lengkap atau menerima yang
sebagian, dan <kbd>Esc</kbd> menutup daftar tanpa membersihkan teks Anda. Subperintah juga
dilengkapi, misalnya `/config se` → `/config set `.

<figure class="tui-window">
  <figcaption>
    <span class="tui-window__title">tapplack — /help</span>
  </figcaption>
  <a class="tui-window__link" href="/images/tui/session-help.png" target="_blank" rel="noreferrer">
    <img
      src="/images/tui/session-help.png"
      alt="Daftar saran perintah slash terbuka di atas bilah input, menampilkan /help dan perintah terkait."
      width="1108"
      height="544"
      decoding="async"
    />
  </a>
</figure>

Lihat [Perintah slash](/id/reference/slash-commands/) untuk katalog lengkapnya.

## Tab CONFIG

Tab CONFIG adalah editor untuk file JSON global, dikelompokkan menjadi **providers**, **agents**,
**runtime**, dan **features**. Bagian features memuat pengaturan pembelajaran, pembuatan skill,
delegasi, dan intervensi, termasuk `features.skillCreation.enabled`,
`features.delegation.enabled`, `features.delegation.maxCalls`, dan
`features.intervention.enabled`.

| Tombol | Aksi |
| --- | --- |
| <kbd>←</kbd> / <kbd>→</kbd> | Berpindah antar bagian. |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Berpindah antar baris. |
| <kbd>Enter</kbd> | Menyunting nilai yang dipilih. |
| <kbd>Esc</kbd> | Membatalkan penyuntingan field, atau meninggalkan tab. |
| `s` | Menyimpan ke disk. |
| `r` | Memuat ulang dari disk. |
| `q` | Kembali ke MAIN. |

Selama tab terbuka, bilah input menampilkan `(idle)`. Penyuntingan sebenarnya terjadi di editor
field, dan hanya `s` yang menulis file. Pengaturan yang diubah di sini berlaku pada tugas berikutnya
atau saat REPL memuat ulang konfigurasinya.

Untuk pembuatan skrip dan penyuntingan kunci bertitik, gunakan `tapplack config` — lihat
[Konfigurasi](/id/guides/configuration/).

## Log dan inspeksi error

Tab LOGS menyimpan buffer melingkar dari semua yang dipancarkan sesi, dengan level (`debug`, `info`,
`warn`, `error`, `success`).

- Gulir dengan <kbd>PgUp</kbd>/<kbd>PgDn</kbd> atau `/logs up`, `/logs down`.
- Lompat ke ujung dengan `/logs top` dan `/logs bottom`.
- Gunakan `/logs` untuk membuka tab.

Saat terjadi kegagalan provider atau alat, diagnostik disimpan di bawah `runs/error-logs/` (atau
`runtime.errorLogsDir`) dan bilah status menampilkan path-nya. Baris log menyertakan path tersebut
sehingga Anda dapat membukanya nanti.

## Menu

<kbd>Ctrl+G</kbd> atau `/menu` membuka pemilih modal berisi tampilan dan pintasan. Bergerak dengan
tombol panah dan tekan <kbd>Enter</kbd>, atau tekan <kbd>1</kbd>–<kbd>6</kbd> untuk melompat.
<kbd>Esc</kbd> menutupnya.

## Perilaku non-TTY

TUI layar penuh hanya aktif jika semua kondisi berikut terpenuhi:

- stdin dan stdout adalah TTY,
- `TAPPLACK_NO_TUI` bukan `1`,
- `TERM` bukan `dumb`.

Jika tidak, perintah tetap berfungsi, tetapi output ditambahkan sebagai snapshot alih-alih melukis
ulang viewport. Inilah yang Anda dapatkan di CI, saat memipa output, atau di dalam beberapa terminal
IDE. Untuk memaksanya nonaktif:

```bash
TAPPLACK_NO_TUI=1 tapplack
```

Warna dan Unicode juga menurun dengan mulus. Setel `NO_COLOR` untuk menonaktifkan warna,
`TAPPLACK_ASCII=1` untuk memaksa output ASCII, atau `TAPPLACK_UNICODE=1` untuk memaksa Unicode.

## Memori sesi

Setiap sesi interaktif menulis transkrip Markdown ke `runs/sessions/<session-id>.md`. Dalam satu
sesi, giliran sebelumnya dan hasil tugas dibawa ke prompt berikutnya sebagai konteks, sehingga
pertanyaan lanjutan seperti "now add tests" merujuk pada pekerjaan sebelumnya. `tapplack` baru
memulai sesi baru.

## Selanjutnya

- [Menjalankan tugas](/id/guides/tasks/) — apa yang terjadi setelah Anda menekan Enter.
- [Pintasan papan ketik](/id/reference/keyboard/) — tabel tombol lengkap.
- [Perintah slash](/id/reference/slash-commands/) — setiap perintah dan subperintah.
