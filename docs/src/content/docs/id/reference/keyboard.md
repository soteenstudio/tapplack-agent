---
title: Pintasan keyboard
description: Setiap pengikatan tombol untuk sesi, bilah input, tab, editor config, dan menu.
---

TUI membaca tombol secara langsung, jadi pengikatan ini konsisten terlepas dari konfigurasi readline
shell Anda.

## Sesi dan tampilan

| Tombol | Aksi |
| --- | --- |
| <kbd>Tab</kbd> | Tampilan berikutnya. |
| <kbd>Shift+Tab</kbd> | Tampilan sebelumnya. |
| <kbd>1</kbd>–<kbd>6</kbd> | Lompat ke MAIN, EXECUTION, APPROVAL, LOGS, CONFIG, MENU. |
| <kbd>PgUp</kbd> | Gulir tampilan aktif ke atas (lebih lama). |
| <kbd>PgDn</kbd> | Gulir tampilan aktif ke bawah (lebih baru). |
| <kbd>Ctrl+G</kbd> | Buka menu. |
| <kbd>Ctrl+C</kbd> | Batalkan tugas yang berjalan; jika tidak, bersihkan input. |
| <kbd>Ctrl+D</kbd> | Kirim `/exit`. |
| <kbd>Esc</kbd> | Tutup daftar slash atau bersihkan saran. |

Urutan tampilan adalah MAIN → EXECUTION → APPROVAL → LOGS → CONFIG → MENU → MAIN.

## Bilah input

| Tombol | Aksi |
| --- | --- |
| <kbd>Enter</kbd> | Kirim, atau terima pelengkapan yang disorot. |
| <kbd>Shift+Enter</kbd> | Sisipkan baris baru. |
| <kbd>Alt+Enter</kbd> | Sisipkan baris baru (berfungsi hampir di semua tempat). |
| <kbd>Ctrl+J</kbd> | Sisipkan baris baru. |
| <kbd>Tab</kbd> | Lengkapi perintah slash atau terima saran. |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Pindah antar baris, lalu melalui riwayat. |
| <kbd>←</kbd> / <kbd>→</kbd> | Pindahkan kursor. |
| <kbd>Home</kbd> / <kbd>Ctrl+A</kbd> | Awal baris saat ini. |
| <kbd>End</kbd> / <kbd>Ctrl+E</kbd> | Akhir baris saat ini. |
| <kbd>Delete</kbd> | Hapus ke depan. |
| <kbd>Backspace</kbd> | Hapus ke belakang. |

Riwayat menyimpan 200 entri terakhir dan melewati duplikat berurutan. Atas dan bawah bergerak di
dalam draf multi-baris lebih dulu; riwayat dicapai dari baris pertama dan terakhir.

## Popup pelengkapan slash

Saat daftar saran terbuka:

| Tombol | Aksi |
| --- | --- |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Pindahkan sorotan. |
| <kbd>Tab</kbd> | Terima baris yang disorot. |
| <kbd>Enter</kbd> | Terima perintah sebagian, atau jalankan yang lengkap. |
| <kbd>Esc</kbd> | Tutup daftar tanpa menghapus baris. |

## Tab CONFIG

| Tombol | Aksi |
| --- | --- |
| <kbd>←</kbd> / <kbd>→</kbd> | Bagian sebelumnya / berikutnya (provider, agen, runtime). |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Baris sebelumnya / berikutnya. |
| <kbd>Enter</kbd> | Edit nilai yang dipilih. |
| <kbd>Esc</kbd> | Batalkan edit kolom, atau tinggalkan tab. |
| <kbd>s</kbd> | Simpan ke disk. |
| <kbd>r</kbd> | Muat ulang dari disk. |
| <kbd>q</kbd> | Kembali ke MAIN. |
| <kbd>Tab</kbd> / <kbd>Shift+Tab</kbd> | Ganti tampilan. |

Saat tab terbuka, bilah input menampilkan `(idle)`; hanya `s` yang menulis file.

## MENU

| Tombol | Aksi |
| --- | --- |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Pindahkan pilihan. |
| <kbd>Enter</kbd> | Buka tampilan yang dipilih. |
| <kbd>1</kbd>–<kbd>6</kbd> | Lompat langsung. |
| <kbd>Esc</kbd> | Tutup menu. |
| <kbd>Ctrl+C</kbd> | Tutup menu. |

## Prompt persetujuan

| Tombol | Aksi |
| --- | --- |
| `y` / `yes` / `a` / `auto` + <kbd>Enter</kbd> | Terapkan aksi persisnya. |
| `n` / apa pun selain itu + <kbd>Enter</kbd> | Biarkan tertunda untuk `/apply`. |

Default-nya adalah tidak.

## Fallback non-TTY

Saat TUI dinonaktifkan (`TAPPLACK_NO_TUI=1`, `TERM=dumb`, atau non-TTY), bilah input dan pengikatan
ini tidak berlaku. Penyuntingan baris ditangani oleh readline terminal, dan pelengkapan Tab untuk
perintah slash tetap berfungsi di terminal yang mendukungnya.

## Selanjutnya

- [Sesi interaktif](/id/guides/session/) — apa yang ditampilkan setiap tampilan.
- [Perintah slash](/id/reference/slash-commands/) — perintah yang dilengkapi tombol-tombol ini.
