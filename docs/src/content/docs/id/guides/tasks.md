---
title: Menjalankan tugas
description: Run sekali jalan, REPL, intent gate, percobaan ulang, pembatalan, dan hasil tugas.
---

Tugas adalah permintaan konkret yang seharusnya menghasilkan karya — kode, file, rencana, atau
jawaban tertulis beserta artefak. Halaman ini membahas bagaimana tugas dikirim, diklasifikasikan,
dijalankan, dan dihentikan.

## Cara mengirimkan tugas

| Bentuk | Perilaku |
| --- | --- |
| `tapplack` | Sesi interaktif; tugas dikirim dari prompt. |
| `tapplack start "..."` | Tugas sekali jalan, lalu keluar. |
| `tapplack "..."` | Teks tanpa perintah dianggap sebagai tugas sekali jalan. |
| `tapplack start --force "..."` | Tugas sekali jalan, melewati intent gate. |

Run sekali jalan mencetak hasil lalu keluar. Run interaktif tetap terbuka dan dapat menjalankan
beberapa tugas dengan konteks yang terakumulasi.

## Intent gate

Sebelum memanggil provider, sebuah heuristik lokal mengklasifikasikan input. Ini lapisan pertama
yang murah: ia menghindari menjalankan alur kerja — dan membuang kuota free tier — untuk hal yang
tidak membutuhkannya.

| Jenis | Contoh | Yang terjadi |
| --- | --- | --- |
| `chat` | "hi", "thanks", "test" | Balasan lokal. Tanpa panggilan model. |
| `meta` | "what commands do you have?" | Jawaban lokal tentang Tapplack. |
| `vague` | "fix it" | Permintaan lokal untuk tugas yang spesifik. |
| `question` | "what does this project do?" | Satu panggilan model singkat, lalu jawaban. |
| `task` | "add a --strict flag and update tests" | Alur kerja yang dikonfigurasi dijalankan. |

Hasil triase ditampilkan sebelum tugas dijalankan. Jika gate memilih jalur non-tugas, direktori run
tidak dibuat.

Untuk melewati gate sepenuhnya:

```bash
tapplack start --force "summarize the files in workspace"
```

Gunakan `--force` bila Anda tahu permintaan itu sebuah pekerjaan tetapi kalimatnya terlalu singkat.

## Apa yang dilakukan sebuah run

Untuk sebuah tugas, orkestrator:

1. Membuat `runs/<run-id>/`.
2. Menjalankan agen atau pipeline yang dikonfigurasi (lihat [Alur kerja](/id/guides/workflows/)).
3. Men-stream aktivitas alat dan perubahan file ke sesi.
4. Menulis artefak per tahap dan `FINAL.md`.
5. Menulis `run.json` berisi total, waktu, dan insiden.
6. Mencetak ringkasan dengan penggunaan token dan path output.

Tata letak direktori run didokumentasikan di [Run dan artefak](/id/guides/runs/).

## Loop agen dan batas

Setiap panggilan agen berulang: kirim prompt ke provider, jalankan alat yang diminta, kembalikan
hasilnya, lalu ulangi sampai model berhenti meminta alat atau batas tercapai.

Batas berada di bawah `runtime` pada konfigurasi:

| Pengaturan | Default | Arti |
| --- | --- | --- |
| `maxToolRounds` | `8` | Putaran alat per pemanggilan agen. |
| `maxAgentCallsPerRun` | `24` | Total panggilan agen dalam satu run. |
| `requestTimeoutMs` | `120000` | Timeout per permintaan. |
| `maxTaskRetries` | `3` | Percobaan ulang otomatis untuk tugas yang gagal. |

Saat anggaran habis, agen mengembalikan hasil parsial alih-alih menggantung. Naikkan batas dengan
sengaja — batas ada agar loop tidak lepas kendali.

## Percobaan ulang dan failover

Ada dua lapisan percobaan ulang:

- **Percobaan ulang provider** — 429, 5xx, atau timeout dicoba ulang pada provider yang sama dengan
  backoff eksponensial, dikendalikan oleh `retryAttempts`, `retryBaseDelayMs`, dan `retryMaxDelayMs`.
- **Fallback provider** — saat percobaan ulang habis, provider berikutnya dalam rantai `fallback`
  agen dicoba.

Selain itu, `maxTaskRetries` memungkinkan orkestrator mencoba ulang tugas yang gagal. Setiap
kegagalan ditulis ke `runs/error-logs/` (atau `runtime.errorLogsDir`) agar penyebabnya tidak hilang.

Jika provider gagal total, agen memintanya mencoba pendekatan lain. Tindakan yang berulang kali gagal
tidak dijalankan ulang secara buta; tindakan dengan efek samping yang sudah diterapkan dalam satu
pemanggilan akan dilewati.

## Pembatalan

Tekan <kbd>Ctrl+C</kbd> selama run (atau kirim `SIGINT` ke run sekali jalan) untuk membatalkan
dengan rapi. Artefak parsial tetap ditulis, dan laporan akhir ditandai sebagai dibatalkan dengan
insiden tercatat. Saat tidak ada run aktif, <kbd>Ctrl+C</kbd> justru menghapus input saat ini.

## Hasil tugas dan riwayat

Sesi interaktif mencatat hasil setiap tugas — berhasil, gagal, atau menunggu persetujuan — beserta
alasannya. Gunakan `/history` untuk menampilkannya dan `/history clear` untuk mereset.

Hasil tersebut juga dibawa ke prompt berikutnya sebagai konteks. Artinya, tindak lanjut dapat merujuk
kegagalan sebelumnya dan meminta agen menyesuaikan diri. Artinya juga, sesi dengan riwayat panjang
mengirim konteks lebih banyak; mulailah sesi baru untuk pekerjaan yang tidak terkait.

## Sesi dan konteks

Sesi interaktif memelihara:

- transkrip di `runs/sessions/<session-id>.md`,
- konteks percakapan yang berjalan,
- riwayat hasil tugas.

Konteks dibatasi oleh batas token provider dan oleh `maxTokens` tiap agen. Jika sesi menjadi sangat
panjang atau melenceng, keluar dan mulai baru.

## Mengirim prompt yang terlihat seperti flag

Argumen yang diawali `-` dianggap sebagai opsi. Jika tugas Anda diawali tanda hubung, kirimkan
setelah `tapplack start --` agar tidak diuraikan sebagai opsi:

```bash
tapplack start -- "-not-a-flag is the literal text I want"
```

## Selanjutnya

- [Alur kerja](/id/guides/workflows/) — eksekusi agen tunggal vs multi-agen.
- [Persetujuan manusia](/id/guides/approval/) — mengapa tugas bisa berhenti dan menunggu.
- [Run dan artefak](/id/guides/runs/) — ke mana hasilnya pergi.
