---
title: Tapplack Agent
description: Dokumentasi penggunaan Tapplack Agent — pusat perintah terminal untuk tugas perangkat lunak berbantuan AI.
template: splash
hero:
  tagline: Pusat perintah terminal untuk tugas perangkat lunak. Satu agen yang dapat dikonfigurasi secara default, alur kerja multi-agen saat Anda memintanya, alat nyata di dalam workspace yang terbatas, dan artefak Markdown/JSON yang benar-benar bisa Anda baca.
  actions:
    - text: Pasang
      link: /id/start/install/
      icon: right-arrow
      variant: primary
    - text: Mulai cepat
      link: /id/start/quickstart/
      icon: rocket
      variant: minimal
---

<p class="tapplack-lead">
Tapplack Agent berjalan di terminal Anda. Anda menjelaskan sebuah tugas, lalu ia merencanakan dan
menjalankannya dengan sekumpulan alat kecil yang dapat diaudit, kemudian menulis hasilnya ke
<code>runs/</code>. Semuanya dikonfigurasi dari satu file JSON di
<code>~/.tapplack/config.json</code> — provider, agen, model, skill, batas, dan apakah suatu
tindakan memerlukan persetujuan Anda.
</p>

<div class="tapplack-grid">
  <a class="tapplack-card" href="/id/start/install/">
    <span class="tapplack-card__kicker">01 · MULAI</span>
    <strong>Pasang dan tautkan</strong>
    <span>Dapatkan CLI di mesin Anda, tambahkan kunci provider, dan pastikan semuanya berjalan.</span>
  </a>
  <a class="tapplack-card" href="/id/start/quickstart/">
    <span class="tapplack-card__kicker">02 · MULAI</span>
    <strong>Tugas pertama</strong>
    <span>Jalankan sesi interaktif, kirim sebuah tugas, dan temukan artefak yang dihasilkan.</span>
  </a>
  <a class="tapplack-card" href="/id/guides/tasks/">
    <span class="tapplack-card__kicker">03 · PANDUAN</span>
    <strong>Menjalankan tugas</strong>
    <span>Run sekali jalan, REPL, gerbang intent, percobaan ulang, dan pembatalan.</span>
  </a>
  <a class="tapplack-card" href="/id/guides/workflows/">
    <span class="tapplack-card__kicker">04 · PANDUAN</span>
    <strong>Alur kerja multi-agen</strong>
    <span>Ubah asisten tunggal menjadi alur kerja berurutan CEO → CTO → engineer → QA.</span>
  </a>
  <a class="tapplack-card" href="/id/guides/approval/">
    <span class="tapplack-card__kicker">05 · PANDUAN</span>
    <strong>Persetujuan manusia</strong>
    <span>Tahan penulisan file dan perintah sampai Anda meninjau dan menerapkan tindakan yang tepat.</span>
  </a>
  <a class="tapplack-card" href="/id/reference/cli/">
    <span class="tapplack-card__kicker">06 · REFERENSI</span>
    <strong>CLI dan konfigurasi</strong>
    <span>Setiap perintah, perintah slash, kunci konfigurasi, variabel lingkungan, dan pintasan.</span>
  </a>
</div>

<div class="tapplack-install">

```bash
npm install -g @tapplack-ai/tapplack-agent
tapplack config key gemini
tapplack start "create a small CLI that validates JSON files"
```

</div>

<p class="tapplack-note">
Baru di sini? Baca <a href="/id/start/install/">Pasang</a>, lalu <a href="/id/start/quickstart/">Mulai cepat</a>.
Untuk model mental di balik agen, alat, dan run, baca <a href="/id/start/concepts/">Cara kerjanya</a>.
</p>
