---
title: Alur kerja
description: Pahami eksekusi agen tunggal vs multi-agen, urutan pipeline, brief, dan sintesis akhir.
---

Tapplack memiliki dua mode eksekusi. Mode single adalah default dan cukup untuk sebagian besar
pekerjaan. Mode multi mengubah run menjadi pipeline berurutan, di mana setiap agen menerima brief
dari tahap sebelumnya.

## Mode single

```json
{
  "mode": "single",
  "singleAgent": "assistant"
}
```

Orkestrator memanggil satu agen dengan tugas penuh. Agen itu merencanakan, memanggil alat, dan
menghasilkan hasil. Satu artefak tahap ditulis, ditambah `FINAL.md` dan `run.json`.

Ini mode termurah dan paling dapat diprediksi. `assistant` default memiliki kumpulan alat lengkap,
sehingga dapat membaca, menulis, menghapus, mengganti nama, mendaftar, menjalankan perintah,
mencari, dan mengambil.

Ganti agen dengan:

```bash
tapplack config set singleAgent docs_writer
```

## Mode multi

```json
{
  "mode": "multi",
  "workflowOrder": ["ceo", "cto", "senior_engineer", "qa_reviewer"],
  "finalAgent": "ceo"
}
```

Orkestrator menjalankan `workflowOrder` secara berurutan, lalu `finalAgent` jika diatur. Urutan
default adalah `ceo → cto → senior_engineer → qa_reviewer`, dengan `ceo` melakukan sintesis di akhir.

Aktifkan dengan:

```bash
tapplack config set mode multi
```

:::caution[Biaya dan waktu]
Run multi-agen melakukan beberapa panggilan per tugas dan bisa lebih mahal daripada run agen
tunggal. Gunakan saat Anda menginginkan perspektif perencanaan, teknik, dan tinjauan yang berbeda —
bukan sebagai default.
:::

## Bagaimana tahap bekerja sama

Setiap tahap menerima:

- **Tugas asli** dan posisinya dalam pipeline.
- **Sebuah brief** yang diturunkan dari rencana tahap pertama. Tahap CEO default meminta brief riset
  dan brief teknik, yang dipakai tahap-tahap berikutnya.
- **Konteks terkumpul** dari tahap sebelumnya, dipangkas sesuai anggaran agen penerima.

Output suatu tahap ditambahkan ke konteks yang diteruskan. Jika suatu tahap mendeklarasikan tindakan
dengan efek samping yang butuh persetujuan, seluruh pipeline berhenti di titik itu.

## Keputusan perencanaan

Tahap pertama dapat menghentikan pipeline dengan satu baris pada outputnya:

```text
ACTION: answer
```

atau

```text
ACTION: clarify
```

- `ACTION: answer` — tugas adalah pertanyaan yang bisa dijawab agen langsung; berhenti setelah tahap
  ini.
- `ACTION: clarify` — permintaan terlalu kabur; berhenti dan bertanya daripada menebak.
- `ACTION: build` — pekerjaan nyata menyusul; lanjutkan melalui pipeline.

Agen pertama kustom yang tidak mengeluarkan baris `ACTION` diperlakukan sebagai `build`.

Perencana juga dapat mendeklarasikan apakah riset eksternal diperlukan. Jika tidak, tahap
`researcher` dalam `workflowOrder` dilewati daripada dijalankan tanpa hasil.

## Pembatalan dan kegagalan

Agen dapat menghentikan pekerjaan dengan:

```text
TASK STATUS: aborted
```

diikuti alasan singkat. Pipeline berhenti di tahap itu dan mencatat hasilnya. Ini lebih disukai
daripada gagal diam-diam.

Jika suatu tahap melempar error atau selesai dengan kesalahan, orkestrator mencoba ulang tahap itu
hingga `maxTaskRetries` kali, dengan meneruskan path log error ke percobaan ulang agar agen dapat
membaca penyebabnya dan menyesuaikan. Jika percobaan ulang habis, tahap dicatat sebagai dilewati
beserta alasan kegagalan, dan pipeline berhenti daripada melanjutkan di atas fondasi yang rusak.

## Sintesis akhir

`finalAgent` menerima konteks terkumpul dari setiap tahap yang selesai dan menghasilkan laporan
akhir. Ini opsional; setel ke `null` untuk berakhir dengan output tahap terakhir.

```bash
tapplack config set finalAgent ceo
tapplack config set finalAgent ""   # disable synthesis
```

## Aktif/nonaktif per agen

Agen dapat dinonaktifkan tanpa menghapusnya:

```json
{ "agents": { "researcher": { "enabled": false } } }
```

Agen yang dinonaktifkan dilewati dalam pipeline. Berguna untuk tahap yang mahal atau opsional.

## Merancang pipeline

Pipeline yang baik bergerak dari luas ke spesifik:

| Tahap | Tanggung jawab | Alat tipikal |
| --- | --- | --- |
| Perencana | Tentukan tindakan, tulis brief. | Tidak ada. |
| Peneliti | Selesaikan hal yang tidak diketahui dari luar. | File, web. |
| Insinyur | Implementasikan. | Kumpulan alat lengkap. |
| Peninjau | Verifikasi dan uji. | Baca, daftar, jalankan. |
| Finalis | Sintesis. | Tidak ada atau hanya baca. |

Jaga kumpulan alat tiap tahap tetap sempit. Perencana seharusnya tidak menjalankan perintah;
peninjau seharusnya tidak menulis ulang kode. Ini membuat run dapat diaudit dan membatasi dampak
dari kesalahan.

## Kontrol biaya

| Kontrol | Lokasi |
| --- | --- |
| `maxAgentCallsPerRun` | Membatasi total panggilan; default `24`. |
| `maxTokens` per agen | Membatasi output setiap panggilan. |
| `maxTaskRetries` | Membatasi percobaan ulang tahap; default `3`. |
| Lebih sedikit tahap | Hapus atau nonaktifkan agen opsional. |

Loop pada satu agen tidak dapat membuat sisa pipeline kelaparan; batas panggilan dibagi dan
diperiksa sebelum setiap delegasi.

## Contoh lengkap

```json
{
  "mode": "multi",
  "workflowOrder": ["ceo", "researcher", "senior_engineer", "qa_reviewer"],
  "finalAgent": "ceo",
  "agents": {
    "ceo": {
      "provider": "gemini",
      "fallback": ["anthropic"],
      "tools": []
    },
    "researcher": {
      "provider": "gemini",
      "tools": ["read_file", "list_dir", "web_search", "web_fetch"]
    },
    "senior_engineer": {
      "provider": "anthropic",
      "fallback": ["groq", "openrouter", "ollama"],
      "tools": ["read_file", "write_file", "delete_file", "rename_file", "list_dir", "run_command"],
      "autoApply": false
    },
    "qa_reviewer": {
      "provider": "openrouter",
      "tools": ["read_file", "list_dir", "run_command"]
    }
  }
}
```

Di sini insinyur harus meminta izin sebelum menulis atau menjalankan apa pun (`autoApply: false`),
sementara perencanaan dan tinjauan sama sekali tidak memakai efek samping.

## Delegasi subagen

Nonaktif secara default, seperti mode multi. Dengan `features.delegation.enabled: true`, agen
pengelola boleh memanggil `delegate` dengan id agen, tugas, dan konteks opsional. `maxDepth` melarang
cucu dan `maxCalls` membatasi panggilan subagen per run. Penulisan memakai kunci bersama sehingga dua
pekerja tidak bisa menimpa file yang sama; setiap subagen mencatat ke scope sendiri dan artefak
`sub-<depth>-<agent>.md`. Jika `skipSimple` aktif, chat, meta, pertanyaan, dan input samar tidak
menawarkan alat ini.

## Verifikasi independen

Dengan `features.independentVerification` aktif, utamakan peninjau selain pembuatnya. `qa_reviewer`
bawaan adalah verifikator independen dalam mode multi: ia membaca berkas sungguhan dan menjalankan
perintah sungguhan, bukan mempercayai ringkasan tahap sebelumnya.

## Selanjutnya

- [Agen](/id/guides/agents/) — definisikan para pekerja.
- [Persetujuan manusia](/id/guides/approval/) — hentikan pipeline dengan aman.
- [Run dan artefak](/id/guides/runs/) — bagaimana tahap dicatat.
