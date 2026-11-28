# Buckshot Roulette Discord Bot — Spesifikasi v1

**Versi:** 1.0
**Tanggal:** 26 November 2026
**Status:** Rancangan — belum diimplementasikan

---

## 1. Ringkasan dan Ruang Lingkup

Mode game baru di bot yang sama: **Buckshot Roulette** — duel 1v1 berbasis giliran menggunakan shotgun dengan peluru hidup (*live*) dan kosong (*blank*), plus sistem item seperti game Buckshot Roulette karya Mike Klubnika.

Pemain berduel melawan **Dealer (bot)** atau **pemain lain** di thread Discord. Taruhan menggunakan chip dari ekonomi yang sudah ada.

### Termasuk v1

- Duel **1v1 melawan Dealer (bot AI)** atau **1v1 PvP melawan pemain lain**.
- Sistem shell: live & blank, dikocok acak tiap ronde.
- 9 item dengan efek persis seperti game aslinya (termasuk Burner Phone & Adrenaline pilih target).
- Urutan giliran pertama diacak **50/50** (`crypto.randomInt`).
- Taruhan chip (`bet`) sebelum duel dimulai.
- Ekonomi chip terintegrasi (saldo yang sama dengan `/poker`).
- Antarmuka tombol & select menu Discord.
- Thread tersendiri per sesi (untuk PvP, challenge dikirim di channel asal dulu; thread dibuat setelah lawan **Accept**).

### Ditunda

- Mode Double (double atau nothing mid-game).
- Leaderboard menang/kalah Buckshot.
- Turnamen Buckshot.

---

## 2. Konsep Inti

### 2.1 Alur Ronde (Round)

Satu **sesi** terdiri dari beberapa **ronde**. Tiap ronde punya shotgun dengan set shell baru.

```
Sesi dimulai (ante dibayar)
│
└── Ronde 1
    ├── Setup: jumlah shell dikocok (live + blank)
    ├── Item dibagikan ke pemain & dealer
    └── Giliran bergantian:
        ├── Pemain: pakai item → tembak diri / tembak dealer
        └── Dealer: AI pilih aksi → tembak diri / tembak pemain
            (loop sampai semua shell habis)
│
└── Ronde 2, 3, ... (HP carry-over, shell baru)
│
└── Sesi selesai: salah satu HP = 0
    └── Pemenang dapat chip
```

### 2.2 HP (Health Points)

| Kondisi | HP Awal |
|---|---|
| Ronde 1–2 | 2 HP |
| Ronde 3+ | 4 HP |

HP **carry-over** antar ronde dalam satu sesi. Shell hidup selalu -1 HP (kecuali kena Hand Saw: -2 HP).

### 2.3 Shell (Peluru)

Tiap ronde, shell dikocok acak ke dalam shotgun:

| Item | Jumlah |
|---|---|
| Live shells | 2–4 acak |
| Blank shells | 2–4 acak |
| **Total** | **min 2, max 8** |

Urutan shell **tetap** (FIFO) setelah dikocok — tidak dikocok ulang kecuali ronde baru.

> [!IMPORTANT]
> Jumlah live & blank masing-masing **diumumkan** ke kedua pemain di awal ronde.
> Urutan spesifik **tersembunyi** kecuali diungkap dengan item Magnifying Glass atau Phone.

### 2.4 Aturan Menembak Diri Sendiri (*Shoot Self*)

- Jika shell = **blank** → giliran **tetap milikmu** (bonus turn).
- Jika shell = **live** → kena damage, giliran pindah ke lawan.

---

## 3. Item

Tiap ronde, item dibagikan acak (maks 8 total per pihak per ronde, dari pool berikut). Tiap item sekali pakai.

### 3.1 Daftar Item

| ID | Nama | Efek |
|---|---|---|
| `magnifying_glass` | 🔍 Magnifying Glass | Lihat tipe shell terdepan saat ini (hanya kamu). |
| `beer` | 🍺 Beer | Eject shell terdepan (dibuang tanpa efek, tipe tidak diumumkan). |
| `cigarette` | 🚬 Cigarettes | Pulihkan 1 HP (tidak bisa melebihi HP maksimal ronde). |
| `handcuffs` | 🔒 Handcuffs | Lawan melewati giliran berikutnya (hanya sekali per penggunaan, tidak stackable). |
| `hand_saw` | 🪚 Hand Saw | Kalikan damage tembakan berikutmu menjadi 2 HP. Efek habis setelah 1 tembakan. |
| `inverter` | 🔄 Inverter | Balikkan tipe shell terdepan: live → blank, blank → live. |
| `medicine` | 💊 Expired Medicine | 50/50: heal 2 HP **atau** rugi 1 HP. |
| `adrenaline` | 💉 Adrenaline | Buka pilihan item milik lawan, curi 1 item yang dipilih, dan langsung gunakan. (Tidak bisa mencuri `adrenaline` lain). |
| `phone` | 📱 Burner Phone | Mengungkap posisi & tipe 1 shell acak dari sisa peluru saat ini secara privat ke pemakai (mis. *"Shell ke-3 dari sekarang: LIVE"*). |

### 3.2 Distribusi Item per Ronde

- Tiap pihak (pemain & dealer) mendapat **2–4 item acak** di awal ronde.
- Item tidak carry-over ke ronde berikutnya (habis = hilang).
- Item bisa duplikat dalam satu ronde.

### 3.3 Kapasitas Inventaris

- Maks **8 item** per pihak sekaligus (tidak mungkin penuh di v1 karena max 4/ronde, tapi dibatasi untuk safety).

---

## 4. Dealer AI

Dealer bukan pemain manusia — dikendalikan bot dengan prioritas sederhana:

### 4.1 Urutan Prioritas Dealer

1. **Gunakan Magnifying Glass** jika ada dan shell belum diketahui.
2. **Jika shell = live:**
   - Gunakan Hand Saw jika ada.
   - Tembak pemain.
3. **Jika shell = blank:**
   - Tembak diri sendiri (bonus turn).
4. **Jika shell tidak diketahui:**
   - Gunakan Magnifying Glass (jika belum).
   - Jika live > blank di sisa shell → tembak pemain.
   - Jika blank > live → tembak diri.
   - Jika sama → 50/50.
5. **Item lain:**
   - Handcuffs: pakai jika shell tidak diketahui dan pemain HP rendah.
   - Beer: pakai jika live:blank ratio tidak menguntungkan.
   - Cigarettes: pakai jika HP ≤ 1.
   - Inverter: pakai jika shell diketahui blank (ubah jadi live, lalu tembak pemain).
   - Medicine: pakai jika HP = 1 (gambling).
   - Adrenaline: pakai jika pemain punya Hand Saw atau Handcuffs.

> [!NOTE]
> AI tidak curang — tidak mengetahui urutan shell yang belum direveal.
> Dealer hanya "tahu" shell terdepan jika sudah pakai Magnifying Glass di giliran itu.

---

## 5. Ekonomi Chip

### 5.1 Ante (Taruhan Masuk)

Pemain memilih ante saat memulai sesi:

| Tier | Ante | Potensi Menang |
|---|---|---|
| Low | 50 chip | +50 chip |
| Mid | 200 chip | +200 chip |
| High | 500 chip | +500 chip |
| Degen | 1.000 chip | +1.000 chip |

Ante dikunci dari saldo pemain saat sesi dimulai. Dealer (bot) tidak punya chip — pot adalah dari pemain sendiri (menang = kembali 2×).

### 5.2 Settlement

| Kondisi | Pemain | Ledger |
|---|---|---|
| Pemain menang | +ante (balik modal + profit) | `buckshot_win` |
| Pemain kalah | -ante (sudah dipotong saat mulai) | `buckshot_loss` |
| Sesi dibatalkan (timeout/leave) | Refund ante penuh | `buckshot_refund` |

### 5.3 Ledger

Semua transaksi menggunakan tipe ledger baru:
- `buckshot_ante` — potongan ante saat sesi dimulai
- `buckshot_win` — kemenangan
- `buckshot_loss` — kekalahan (tidak ada entry tambahan, ante sudah dipotong)
- `buckshot_refund` — refund jika sesi cancel

---

## 6. Antarmuka Discord

### 6.1 Perintah Slash

```
/buckshot bet:<jumlah> [opponent:@user]
```

- Tanpa `opponent`: langsung buat thread & mulai duel **1v1 vs Dealer (AI)** (`bet` langsung dipotong).
- Dengan `opponent`: kirim pesan challenge di channel tempat slash command dijalankan; jika lawan klik **Accept Bet**, potong `bet` kedua pemain & buat thread duel.

### 6.2 Thread

Satu thread per sesi aktif, dibuat otomatis oleh bot. Thread dihapus 3 menit setelah sesi selesai.

### 6.3 Pesan Info Ronde (Ready Check) & Board Utama

Setiap ronde dimulai dengan **pesan Info Ronde** sementara sebelum masuk ke board utama:
- Menampilkan: nomor ronde, HP, komposisi shell (`X live, Y blank`), dan jumlah item yang dibagikan (tanpa merinci isi item lawan).
- Mempunyai tombol **Ready** (PvP: kedua pemain wajib klik Ready; vs AI: hanya pemain).
- Setelah kedua pihak Ready → **pesan Info Ronde dihapus**, lalu board utama muncul/diperbarui.

**Board Utama** (selalu di-edit, tanpa ephemeral selain warn/reveal privat):
- Menampilkan: Ronde ke-berapa, HP (`suit_heart` / `hp_empty`), baris duel 1v1 (`duel_p1_*  ━━━━  duel_p2_*`), inventaris kedua pemain (`item_*`), giliran aktif + timer, dan **1 turn terakhir** dengan format poin:
  - Poin atas: aksi & hasil tembakan terakhir.
  - Poin di bawahnya: seluruh item yang dipakai di turn tersebut beserta hasilnya.
- **Tidak** menampilkan sisa shell dan **tidak** menampilkan nomor turn (pemain mengingat sendiri dari Info Ronde, sesuai game aslinya).

### 6.4 Penahanan Turn Selama Animasi

Agar animasi tidak langsung tertimpa giliran berikutnya:
1. Saat tembakan terjadi, hasil & `state_version` langsung disimpan ke SQLite, lalu board di-edit ke GIF `shoot_self` / `shoot_enemy` dengan **semua tombol aksi dinonaktifkan (`disabled`)**.
2. Server menahan eksekusi di dalam queue per-sesi:
   - **BLANK:** tahan **~650ms** (sebelum frame ledakan), lalu timpa ke `idle`.
   - **LIVE:** tahan **~1.35s** (sampai frame ledakan selesai). Jika target `HP = 0`, tampilkan GIF `death` (**~900ms**) sebelum board hasil akhir / `revive`.
3. Giliran berikutnya (AI maupun pemain) dan timer 60 detik baru aktif **setelah** animasi selesai.

### 6.4 Tombol Aksi & Alur Use Item

| Tombol | Kondisi Muncul |
|---|---|
| `🔫 Shoot Dealer` | Giliran pemain |
| `🪞 Shoot Self` | Giliran pemain |
| `🎒 Use Item` | Giliran pemain (tetap tampil walau inventaris kosong) |

Alur `🎒 Use Item`:
1. Jika inventaris pemain kosong → balas **ephemeral warning** (`Inventaris item kamu kosong.`).
2. Jika punya item → balas **ephemeral** berisi **select menu** daftar item milik pemain.
3. Setelah memilih item:
   - **`💉 Adrenaline`**: jika dealer punya item selain `adrenaline`, update pesan ephemeral menjadi **select menu kedua** berisi item milik dealer untuk dicuri & langsung dipakai. Jika tidak ada yang bisa dicuri, tolak tanpa menghabiskan Adrenaline.
   - **`🔍 Magnifying Glass`** / **`📱 Burner Phone`**: tampilkan hasil reveal shell secara privat di pesan ephemeral; log board hanya mencatat item dipakai.
   - **Item lainnya**: jalankan efek, update board utama, dan konfirmasi singkat di ephemeral.

### 6.5 Reveal Shell

Ketika tembakan terjadi, shell direveal ke semua:
- `💥 LIVE — kena X damage!`
- `🌀 BLANK — klik kosong.`

### 6.6 Timeout

- Pemain tidak aksi dalam **60 detik** → otomatis `Shoot Self`.
- Jika 3 kali berturut-turut timeout → sesi cancel + refund ante.

---

## 7. State & Persistence

### 7.1 Tabel Database Baru

```sql
CREATE TABLE buckshot_sessions (
    id          INTEGER PRIMARY KEY,
    guild_id    TEXT NOT NULL,
    user_id     TEXT NOT NULL,
    channel_id  TEXT NOT NULL,
    thread_id   TEXT,
    board_msg_id TEXT,
    ante        INTEGER NOT NULL,
    status      TEXT NOT NULL DEFAULT 'active',
                -- active | finished | cancelled
    winner      TEXT,
                -- 'player' | 'dealer' | NULL
    state_json  TEXT NOT NULL,
                -- Serialized GameState (lihat §7.2)
    turn_deadline_at INTEGER,
    consecutive_timeouts INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
);
```

### 7.2 GameState JSON

```json
{
  "round": 1,
  "player_hp": 2,
  "dealer_hp": 2,
  "max_hp": 2,
  "shells": ["live", "blank", "live", "blank", "blank"],
  "shell_index": 0,
  "player_items": ["magnifying_glass", "hand_saw"],
  "dealer_items": ["beer", "cigarette"],
  "handcuffed": null,
  "saw_active": false,
  "current_turn": "player",
  "dealer_known_shell": false,
  "log": [
    "Ronde 1 dimulai. 3 live, 2 blank.",
    "Pemain pakai Magnifying Glass — shell: LIVE",
    "Pemain pakai Hand Saw",
    "Pemain menembak Dealer — LIVE! -2 HP"
  ]
}
```

### 7.3 Recovery

Saat bot restart, sesi `active` yang `turn_deadline_at`-nya sudah lewat → cancel + refund ante.

---

## 8. Validasi & Keamanan

- Tombol hanya valid untuk user yang punya sesi tersebut (`user_id` match).
- `state_version` (versi aksi) di tiap tombol — stale click ditolak.
- Item `adrenaline` tidak bisa mencuri dari inventaris kosong → ditolak dengan pesan.
- `handcuffs` tidak stackable — jika sudah aktif, pakai lagi tidak berefek (buang item saja).
- HP tidak bisa negatif (clamp ke 0).
- Ante di-lock dari balance **sebelum** sesi dimulai, dalam satu transaksi atomik.

---

## 9. Struktur File

```
buckshot/
├── core/
│   ├── game.js          — GameState, setup ronde, shell logic
│   ├── items.js         — Efek tiap item
│   └── dealer-ai.js     — Logika AI dealer
├── persistence/
│   └── sessions.js      — CRUD buckshot_sessions
└── discord/
    ├── commands.js       — /buckshot slash command
    ├── interactions.js   — Button & select menu handler
    └── messages.js       — Board rendering
```

Integrasi ke `poker/discord/bot.js`: daftarkan command dan handler baru. Tidak ada perubahan ke kode poker yang sudah ada.

---

## 10. Batasan v1

| Hal | Keputusan |
|---|---|
| Hanya vs Dealer (AI) | PvP ditunda |
| Double mechanic | Ditunda |
| HP awal ronde 3+ | 4 HP (sama dengan game asli) |
| Jumlah item per ronde | 2–4 (dari game asli) |
| Dealer AI | Simple rule-based, bukan probabilistic solver penuh |

---

## 11. Checklist Implementasi

- [ ] Schema `buckshot_sessions` di `database.js`
- [ ] `buckshot/core/game.js` — setup, shell logic, turn engine
- [ ] `buckshot/core/items.js` — 9 item effects
- [ ] `buckshot/core/dealer-ai.js` — AI priority tree
- [ ] `buckshot/persistence/sessions.js` — CRUD + recovery
- [ ] `buckshot/discord/commands.js` — `/buckshot`
- [ ] `buckshot/discord/interactions.js` — tombol & select menu
- [ ] `buckshot/discord/messages.js` — board render
- [ ] `bot.js` — daftarkan command & handler baru
- [ ] `tests/buckshot-game.test.js` — unit test game logic
- [ ] `tests/buckshot-items.test.js` — unit test tiap item
- [ ] `tests/buckshot-ai.test.js` — unit test AI decisions
