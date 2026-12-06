---
title: Run dan artefak
description: Ke mana hasil pergi, apa isi setiap file, dan cara membaca sebuah run.
---

Setiap tugas mendapat direktori run. Artefak berupa Markdown dan JSON biasa, sehingga mudah dibaca,
di-diff, diarsipkan, dan diurai.

## Tata letak

```text
runs/
  <run-id>/
    FINAL.md
    run.json
    01-<agent>.md
    01-<agent>.json
    02-<agent>.md
    02-<agent>.json
    ...
  sessions/
    <session-id>.md
  error-logs/
    ...
```

`run-id` adalah stempel waktu ditambah sufiks acak pendek, misalnya
`2026-12-06T09-14-22-1a2b`. Tahap diberi nomor sesuai urutan eksekusi.

## FINAL.md

Baca ini lebih dulu. Isinya:

- Id run, mode, waktu mulai dan selesai.
- Panggilan agen, total token (masuk/keluar/total), dan total latensi tahap.
- Tabel buku besar tahap: peran, provider, model, token, milidetik, status.
- Insiden apa pun (kegagalan, pembatalan, fallback).
- Isi laporan akhir.

Nilai status adalah `OK`, `ERROR`, atau `SKIPPED`. Tahap yang dilewati menyertakan alasannya, misalnya
anggaran percobaan ulang yang habis atau perencana yang menyatakan tidak perlu riset.

Saat efek samping menunggu persetujuan, `FINAL.md` diganti dengan laporan `PENDING HUMAN APPLYMENT`
yang menjelaskan agen, alat, argumen, dan alasan.

Saat run dibatalkan, laporan diganti dengan `RUN ABORTED`, insidennya, jumlah tahap yang selesai, dan
direktori artefak.

## run.json

Bentuk terstruktur dari run yang sama. Berguna untuk dasbor dan skrip. Isinya:

| Bidang | Arti |
| --- | --- |
| `runId` | Pengenal run. |
| `task` | Teks tugas asli. |
| `mode` | `single` atau `multi`. |
| `startedAt`, `finishedAt` | Stempel waktu ISO. |
| `stages` | Catatan per tahap (lihat di bawah). |
| `finalReport` | Teks akhir. |
| `totals` | `agentCalls`, `inputTokens`, `outputTokens`, `totalTokens`, `latencyMs`. |
| `incidents` | Deskripsi kegagalan yang dapat dibaca manusia. |
| `artifactsDir` | Path absolut ke direktori run. |
| `reportPath` | Path ke `FINAL.md`. |
| `pendingApproval` | Tindakan tertunda, jika ada, jika tidak `null`. |
| `errorLogPaths` | Log kesalahan sementara yang dirujuk run ini. |

## Artefak tahap

Setiap tahap memiliki file Markdown dan JSON:

- `NN-<agent>.md` — catatan tahap yang dapat dibaca: judul, metadata, jejak alat, dan keluaran.
- `NN-<agent>.json` — `AgentRunRecord` mentah, termasuk jejak provider dan alasan selesai.

Markdown mencakup:

- peran, provider, dan model,
- latensi, putaran alat, percobaan,
- alasan selesai dan skill yang digunakan,
- jejak alat (OK/ERR plus argumen),
- catatan `SKIPPED` bila berlaku,
- keluaran tahap.

Ini adalah tempat terbaik untuk melihat *mengapa* suatu tahap gagal: lihat `finishReason`,
`providerTrail`, dan jejak alat secara bersamaan.

## Jejak provider

Catatan tahap menyimpan urutan percobaan provider. Tahap yang beralih fallback menunjukkan setiap
percobaan yang gagal dan provider yang akhirnya menjawab. Ini membuat failover terlihat, bukan
tersembunyi.

## Sesi

Sesi interaktif menambahkan transkrip ke `runs/sessions/<session-id>.md`. File diawali header lalu
pasangan `## User` / `## Tapplack` per giliran. Ini adalah catatan percakapan yang dapat dibaca, bukan
file status yang dapat diputar ulang.

## Log kesalahan

Kegagalan yang terjadi di luar catatan normal suatu tahap — pemanggilan yang melempar, kegagalan
rantai provider — ditulis ke `runs/error-logs/`, atau ke `runtime.errorLogsDir` bila disetel.

Path diteruskan ke percobaan ulang agar agen dapat membaca akar masalah dan beradaptasi. Bilah status
dan inspektur log menampilkan path terbaru. File ini mungkin berisi jejak tumpukan dan konteks
permintaan; perlakukan sebagai sensitif.

## Ke mana file pergi

| Keluaran | Lokasi |
| --- | --- |
| Artefak run | `runtime.runsDir` (bawaan `./runs`). |
| File yang ditulis agen | `runtime.workspaceDir` (bawaan `./workspace`). |
| Transkrip sesi | `<runsDir>/sessions/`. |
| Log kesalahan | `runtime.errorLogsDir` atau `<runsDir>/error-logs/`. |

Kedua direktori dibuat saat startup jika belum ada.

## Membaca run dari shell

PowerShell:

```powershell
Get-ChildItem runs | Sort-Object LastWriteTime -Descending | Select-Object -First 5
Get-Content runs\<run-id>\FINAL.md
```

Bash:

```bash
ls -t runs | head
less runs/<run-id>/FINAL.md
```

Untuk mengekstrak total dengan Node:

```bash
node -e "const r=require('./runs/<run-id>/run.json');console.log(r.totals)"
```

## Retensi dan pembersihan

Run tidak pernah dihapus otomatis. Run menumpuk, termasuk keluaran besar dan log kesalahan. Pangkas
dengan sengaja:

```bash
rm -rf runs/2026-11-*
```

Simpan `run.json` dan `FINAL.md` jika Anda memerlukan jejak audit dan buang isi per tahap. Jangan
commit `runs/`; repositori mengabaikannya secara bawaan.

## Selanjutnya

- [Pemecahan masalah](/id/guides/troubleshooting/) — diagnosis run yang gagal.
- [Alur kerja](/id/guides/workflows/) — mengapa sebuah run memiliki banyak tahap.
- [Keamanan dan izin](/id/guides/safety/) — apa yang mungkin ada dalam artefak tersebut.
