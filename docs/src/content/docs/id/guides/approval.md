---
title: Persetujuan manusia
description: Tinjau penulisan file dan perintah, terapkan tindakan yang persis, lalu lanjutkan tugas dengan aman.
---

Persetujuan manusia adalah katup pengaman untuk efek samping. Saat diaktifkan, agen tidak dapat
menulis file atau menjalankan perintah sampai Anda meninjau tindakan yang persis dan memilih untuk
menerapkannya.

## Apa yang dibatasi

Hanya dua alat yang dibatasi:

- `write_file`
- `run_command`

`delete_file` dan `rename_file` dibatasi di dalam workspace, tetapi tidak dibatasi secara terpisah.
Alat baca dan alat web tidak pernah memerlukan persetujuan. Jika Anda perlu kontrol yang lebih ketat,
hapus alat tersebut dari agen sepenuhnya.

## Mengaktifkan persetujuan

Persetujuan dikendalikan oleh `autoApply` pada setiap agen. Nilai bawaannya `true`, yang berarti efek
samping langsung dijalankan.

Setel ke `false`:

```bash
tapplack config set agents.assistant.autoApply false
```

Atau dalam JSON:

```json
{
  "agents": {
    "assistant": { "autoApply": false }
  }
}
```

Menyetel `skillMode` agen ke `manual` juga menyetel `autoApply: false`, dan `auto` mengembalikannya ke
`true`. Timpa setelahnya jika Anda memerlukan kombinasi yang berbeda.

Dengan `TAPPLACK_NO_TUI` atau dalam run non-TTY, gerbang tetap berfungsi; ia meminta input di stdin.

## Apa yang terjadi di gerbang

1. Agen meminta `write_file` atau `run_command`.
2. Tindakan dicegat sebelum eksekusi, bukan sesudahnya.
3. Run berhenti dan tindakan tertunda dicatat dengan id agen, alat, argumen, dan alasan.
4. Tab APPROVAL terbuka (atau prompt dicetak).
5. Pratinjau ditampilkan: diff untuk penulisan, perintah persis untuk eksekusi.
6. Anda memilih:
   - **apply** — jalankan tindakan persis ini sekarang.
   - **keep pending** — biarkan untuk nanti dengan `/apply`.

Menerapkan **tidak** menjalankan ulang agen. Ini hanya menjalankan tindakan yang telah ditinjau.
Itulah yang membuat gerbang ini dapat dipercaya: hal yang Anda setujui adalah hal yang dijalankan.

## Prompt persetujuan

<figure class="tui-window">
  <figcaption>
    <span class="tui-window__title">tapplack — approval</span>
  </figcaption>
  <a class="tui-window__link" href="/images/tui/approval-gate.png" target="_blank" rel="noreferrer">
    <img
      src="/images/tui/approval-gate.png"
      alt="Tab APPROVAL menampilkan tindakan write_file yang diblokir dan prompt untuk menerapkannya atau membiarkannya tertunda."
      width="1108"
      height="544"
      decoding="async"
    />
  </a>
</figure>

```text
Apply this exact action? [y/N]:
```

- `y` / `yes` / `a` / `auto` — terapkan.
- Apa pun selain itu — biarkan tertunda dan kembali ke prompt.

Bawaannya adalah tidak. Saat Anda membiarkannya tertunda, sesi menyimpan tugas asli agar dapat
dilanjutkan nanti.

## Mengelola tindakan tertunda

Di dalam sesi:

| Perintah | Efek |
| --- | --- |
| `/apply` | Tampilkan dan terapkan tindakan tertunda. |
| `/apply status` | Periksa tindakan tertunda tanpa menerapkannya. |
| `/apply cancel` | Buang tindakan tersebut. |
| `/apply help` | Cara penggunaan. |

Tab APPROVAL menampilkan informasi yang sama. Setelah penerapan berhasil, tugas asli dilanjutkan
dengan tindakan yang diterapkan tercatat, sehingga agen tidak mengulanginya.

## Kegagalan penerapan

Jika tindakan yang disetujui itu sendiri gagal — kesalahan penulisan, perintah dengan kode keluar
bukan nol — kesalahan diteruskan kembali ke agen dengan instruksi jelas untuk mencoba pendekatan
lain. Agen mendapat beberapa putaran untuk beradaptasi (hingga 10) sebelum tugas ditandai gagal.
Kegagalan penerapan tidak dianggap sebagai jalan buntu langsung.

## Mengapa tidak menjalankan ulang agen?

Menjalankan ulang dapat:

- mengulangi pekerjaan sebelumnya,
- menghasilkan tindakan berbeda dari yang Anda tinjau,
- menerapkan sesuatu yang tidak Anda setujui.

Sebagai gantinya, pipeline menyimpan tindakan tertunda, menjalankan tindakan itu persis, lalu
melanjutkan dengan tugas asli dan daftar tindakan yang diterapkan sebagai konteks.

## Persetujuan dalam run multi-agen

Persetujuan yang tertunda menjeda seluruh pipeline, tidak peduli tahap mana yang memintanya. Artefak
tahap mencatat tindakan tertunda, dan `FINAL.md` diganti dengan laporan `PENDING HUMAN APPLYMENT`
yang jelas. Menerapkan akan melanjutkan dari tugas dengan semua tahap yang selesai dalam konteks.

## Penyiapan yang disarankan

| Situasi | Setelan |
| --- | --- |
| Eksperimen lokal tepercaya | `autoApply: true` |
| Proyek nyata, pekerjaan banyak baca | `autoApply: false` |
| Agen tinjau kode | Tanpa alat tulis sama sekali |
| CI tanpa pengawasan | Tanpa prompt persetujuan; batasi alat saja |

Untuk run tanpa pengawasan, jangan mengandalkan prompt yang tidak akan dijawab siapa pun. Hapus alat
yang menimbulkan efek samping dari agen, atau jaga workspace tetap sekali pakai.

## Mengombinasikan dengan skill

Mode skill `manual` menonaktifkan penerapan otomatis secara desain: manusia mengurasi pengetahuan dan
meninjau tindakan. Mode skill `auto` mengaktifkan penerapan otomatis: agen memilih pengetahuan dan
menerapkan tindakan. Gunakan kombinasi yang sesuai dengan seberapa besar Anda mempercayai agen untuk
tugas itu.

## Pertanyaan terbatas

Agen boleh mengajukan satu pertanyaan terbatas lewat `ask_user` saat tidak bisa memverifikasi sendiri
sebuah keputusan. `maxQuestions`, `maxOptions`, dan `timeoutMs` menjaganya tetap singkat; jawaban
kosong atau timeout memakai `defaultAnswer`. Di pipe, CI, atau run yang dimulai dengan
`tapplack start --unattended "..."`, default dipakai segera dan tidak ada yang menunggu manusia.
Utamakan membaca kode dan dokumentasi daripada bertanya. Lihat [File konfigurasi](/id/reference/config/).

## Selanjutnya

- [Keamanan dan izin](/id/guides/safety/) — batas yang ditegakkan.
- [Konfigurasi](/id/guides/configuration/) — setel `autoApply` dan bidang terkait.
- [Run dan artefak](/id/guides/runs/) — bagaimana tindakan tertunda dicatat.
