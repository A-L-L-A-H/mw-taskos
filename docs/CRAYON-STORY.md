# 🖍️ Buku Panduan Wali Kelas & Dongeng Kotak Crayon 24 Warna

> *Sebuah dongeng pengantar tidur (dan pengantar ngoding) tentang kenapa **TaskOS (`@moonwitness/plan-taskos`)** ada, diceritakan dengan bahasa yang bisa dipahami anak TK, orang dewasa, maupun AI agent yang lagi kebingungan.*

---

## 📖 Bab 1: Dongeng Kotak Crayon 24 Warna

Pada suatu sore yang cerah, ada seorang developer baik hati. Sebut saja namanya **Kak Budi**.

Kak Budi cuma pengin bikin satu aplikasi keren. Biar cepat selesai, Kak Budi mengundang **10 sampai 24 AI coding agent** buat bantuin kerja bareng di satu PC. Awalnya Kak Budi senang banget: *"Wah, kayak punya tim super banyak!"*

Tapi lima menit kemudian, ruang kelas (alias repo Git-nya) langsung berubah jadi **pasar malam**:

- **Si Merah** lagi asyik mewarnai file `login.ts`, eh **Si Biru** datang dari samping terus ikut-ikutan nyoret file yang sama. Jadilah gambar abstrak bernama *merge conflict*.
- **Si Kuning** pegang spidol paling penting, tapi malah ketiduran di pojok kelas sampai 20 menit. Teman-temannya gak bisa lanjut mewarnai karena spidolnya masih digenggam erat.
- **Si Hijau** tiba-tiba teriak, *"Bu Guru, gambarku udah selesai!"* — pas dicek, ternyata gambarnya masih bolong dan semua tesnya merah menyala.
- Kak Budi sendiri? Sudah lupa siapa lagi ngerjain apa, terminal mana yang masih hidup, dan mana yang cuma bengong.

Akhirnya Kak Budi menarik napas panjang, ambil secangkir kopi susu, lalu membuka **TaskOS: Buku Gambar 24 Crayon**.

Sejak hari itu, kelas kembali damai, rapi, dan seru.

---

## 🎨 Bab 2: Enam Aturan Main di Kelas Crayon

Biar 24 AI agent bisa kerja bareng tanpa bikin pusing kepala wali kelas, TaskOS punya **6 jurus utama**:

### 1. Buku Gambar & Halaman Tugas (*Cognitive WorkGraph & SQLite Brain*)
Daripada menyuruh 24 anak menggambar *"Bikin istana yang bagus ya!"* di satu kertas raksasa (pasti rebutan!), TaskOS memecah proyek besar menjadi **halaman-halaman buku gambar kecil** (*Waves* & *Micro-Tasks*, masing-masing cuma 1–3 file).

Semua catatan halaman, siapa pegang apa, dan urutan mana yang harus digambar duluan disimpan rapi di **SQLite Brain**—otak lokal di PC kamu sendiri, tanpa perlu kirim rahasia ke awan.

### 2. Mewarnai di Dalam Garis (*Strict Write-Ownership Isolation*)
Ini aturan paling saklek tapi paling sopan di kelas: **satu kertas cuma boleh diwarnai satu anak dalam satu waktu.**

Kalau Si Merah lagi pegang `auth.ts`, Si Biru dilarang keras nyoret `auth.ts` sampai Si Merah selesai dan menaruh crayon-nya kembali. Hasilnya? Nol drama rebutan file, nol coretan nyasar ke file tetangga.

### 3. Cek Rautan & Bagiin Crayon Otomatis (*`preflight` & `autopilot`*)
- **`plan-taskos preflight` (Cek Rautan & Garis Batas):** Sebelum jam pelajaran dimulai, wali kelas mengecek dulu—apakah ada file yang bakal tabrakan, apakah rautan (environment) aman, dan ada jebakan apa di depan.
- **`plan-taskos autopilot` (Bagiin Crayon Otomatis):** Wali kelas membagikan tugas yang sudah siap (*ready frontier*) ke agen yang tepat secara otomatis dan tertib. Gak perlu manggil satu-satu pakai toa.

### 4. Absen Kotak Crayon 24 Warna (*24 Coding Agent Live Telemetry & Radar*)
Di papan tulis Observatory, kamu punya **Radar 24 Crayon** secara *real-time*.

Kamu bisa langsung lihat:
- Siapa yang lagi rajin mewarnai (*working*),
- Siapa yang sudah selesai (*done*),
- Dan siapa yang kelamaan bengong sampai bel istirahat bunyi (*stale lease*). Kalau ada yang ketiduran sambil pegang crayon, TaskOS tinggal menepuk pundaknya sopan (*reap lease*) supaya crayon-nya bisa dipakai agen lain!

### 5. Stempel Bintang 100 (*DAG-Merkle Proofs*)
Di kelas ini, gak ada cerita *"Percaya aja Bu Guru, ini udah beres kok."*

Setiap agen yang mengaku selesai wajib melewati **ujian verifikasi** (*binary acceptance criteria* & test runner). Kalau lulus dan tesnya hijau semua, barulah TaskOS menempelkan **Stempel Bintang 100** secara kriptografis (**DAG-Merkle Proof Seal**). Stempel ini gak bisa dipalsukan—bukti nyata bahwa kerjaannya benar-benar rapi!

### 6. Pameran Kelas & Jam Istirahat (*Persona-5 Riot Observatory Stage & `CLASH!!`*)
Siapa bilang mantau kerjaan coding harus menatap tabel abu-abu yang bikin ngantuk?

TaskOS membungkus semua disiplin engineering tadi dalam **Riot Observatory Stage** bergaya Persona-5:
- Progres satu *wave* tampil sebagai **Boss HP** yang makin lama makin tipis setiap kali satu tugas kelar.
- Setiap kejadian penting muncul di **Live Manga Feed**.
- Dan begitu tugas tuntas & stempel bintang tersegel, panggung merayakannya dengan efek **All-Out Attack `CLASH!!`**! Kerja tetap serius, tapi ngeliatinnya terasa kayak lagi main RPG.

---

## 📘 Bab 3: Kamus Bahasa Robot → Bahasa Anak TK

Bingung sama istilah-istilah canggih di dunia AI & *software engineering*? Tenang, ini terjemahan resminya biar anak TK sampai CTO sama-sama langsung paham:

| Bahasa Robot (Teknis) | Bahasa Anak TK (Versi Buku Gambar) | Artinya di Dunia Nyata |
|---|---|---|
| **Cognitive WorkGraph** | **Buku Gambar Berurutan** | Peta tugas yang tahu halaman mana harus digambar duluan sebelum lanjut ke halaman berikutnya. |
| **Local SQLite Brain** | **Buku Absen & Catatan Wali Kelas** | Database lokal super ringan di PC kamu (`.plan/.brain/taskos.sqlite`), 100% offline & aman. |
| **Strict Write-Ownership** | **Mewarnai di Dalam Garis (Jangan Coret Kertas Teman)** | Satu file cuma boleh diedit satu AI agent dalam satu waktu biar gak bentrok. |
| **Claim & Exclusive Lease** | **Pinjam Crayon & Kertas ke Bu Guru** | Agen minta izin resmi sebelum mulai ngedit file tertentu. |
| **Stale Lease** | **Ketiduran Sambil Pegang Spidol** | Agen yang nge-hang atau lupa lapor sampai waktunya habis, sehingga izinnya perlu dilepas sopan. |
| **Heartbeat** | **Angkat Tangan: *"Masih Hadir, Bu!"*** | Sinyal berkala dari agen bahwa dia masih aktif bekerja dan gak hilang entah ke mana. |
| **DAG-Merkle Proof** | **Stempel Bintang 100 Anti-Palsu** | Bukti kriptografis bahwa tugas benar-benar sudah dites, lulus, dan terhubung rapi ke rantai bukti. |
| **`preflight`** | **Cek Rautan & Meja Sebelum Gambar** | Pengecekan awal buat melihat risiko, blast radius, dan potensi tabrakan sebelum eksekusi. |
| **`autopilot`** | **Bagiin Crayon Otomatis** | Mode otomatis buat membagikan tugas yang siap dikerjakan ke agen-agen yang tersedia. |
| **24-Agent Telemetry Radar** | **Absen Kotak Crayon 24 Warna** | Radar live untuk memantau hingga 24 coding agent sekaligus dari satu layar. |
| **Riot Stage & `CLASH!!`** | **Pameran Kelas & Bel Istirahat!** | Panggung visual bergaya Persona-5 dengan Boss HP dan selebrasi saat tugas beres. |
| **Universal `/swarm` & MCP** | **Bahasa Isyarat Semua Sekolah** | Standar terbuka supaya agen dari IDE/CLI mana pun (Cursor, Claude, Antigravity, Codex, dll.) bisa ikut main bareng. |
| **Single-Binary `.exe`** | **Tas Sekolah Isi Lengkap** | Cukup satu file aplikasi langsung jalan—gak perlu ribet install Docker atau setting server aneh-aneh. |

---

## 🚀 Bab 4: Siap Jadi Wali Kelas yang Santai?

Cukup tiga langkah sederhana untuk membuka buku gambar pertamamu:

1. **Siapkan kelas & absen semua IDE/agent di PC:**
   ```bash
   plan-taskos setup
   ```
2. **Buka panggung Observatory di browser:**
   ```bash
   plan-taskos serve --open
   ```
3. **Buka halaman buku gambar pertama:**
   ```bash
   plan-taskos init misi-pertama --title "Gambar Pertama"
   ```

Selamat mewarnai di dalam garis! 🖍️✨
