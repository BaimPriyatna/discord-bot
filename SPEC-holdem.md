# Texas Hold'em Discord Bot — Spesifikasi v1

**Versi:** 1.0  
**Tanggal:** 25 November 2026  
**Status:** Rancangan selesai, siap diimplementasikan

## 1. Ringkasan dan Ruang Lingkup

Bot Discord untuk bermain Texas Hold'em No-Limit di server Discord. Pemain membuat meja menggunakan `/start`, bergabung melalui tombol Join, dan bermain di thread khusus meja.

Semua chip bersifat virtual. Tidak ada pembelian chip menggunakan uang asli, Real Money Trading (RMT), maupun transfer chip antar-pemain.

### Termasuk v1

- Mode Cash Game.
- Banyak meja sekaligus per server.
- 2–6 pemain per meja.
- Ekonomi chip per server dengan klaim harian gratis.
- Aksi Check, Bet, Call, Raise, Fold, dan All-in.
- Main Pot dan Side Pot.
- Automatic Showdown.
- Buy-in, Rebuy, Top-up, Leave, dan recovery setelah bot restart.
- Antarmuka sepenuhnya berbahasa Inggris.

### Ditunda

- Mode Tournament (Tahap 4).
- Leaderboard dan statistik.
- Spectator.
- Jadwal turnamen.
- Mode sit-out untuk pemain AFK.
- Melanjutkan hand setelah restart.
- Aturan penuh untuk beberapa short all-in berturut-turut.

### Prinsip Rancangan

1. Kebenaran ekonomi chip lebih penting daripada fitur tambahan.
2. Setiap perpindahan chip dicatat secara atomik dan dapat diaudit.
3. Semua tenggat menggunakan timestamp absolut di database.
4. Pemain tidak boleh kehilangan chip karena bot restart.
5. Validasi transaksi dilakukan kembali saat aksi benar-benar diproses.

---

## 2. Ringkasan Keputusan

| Area | Keputusan |
|---|---|
| Stack | discord.js, JavaScript/Node.js |
| Proses | Satu proses bot |
| Database | SQLite dengan WAL |
| Ekonomi | Per server (guild-scoped) |
| Daily Claim | Rolling 24 jam, UTC, atomik |
| Starting Chips | 1.000 |
| Daily Reward | 200 |
| Pemain per meja | 2–6 |
| Meja aktif per pemain | Satu per server |
| Membuat meja | `/start` |
| Pembuat meja | Otomatis duduk dan menjadi host |
| Mulai | Host menekan Start atau meja otomatis dimulai saat penuh |
| Join | Hanya ketika meja berstatus `waiting` |
| Aturan | No-Limit Texas Hold'em |
| Input Bet/Raise | Raise To |
| Showdown | Otomatis, tanpa muck |
| Tampilan | Satu pesan board yang terus diedit |
| Log | 4–5 aksi terakhir di board |
| Bahasa UI | Inggris penuh |

---

## 3. Arsitektur dan Pustaka

### Struktur Project

```text
poker/
├── core/
│   ├── deck
│   ├── evaluator
│   ├── betting
│   ├── pot-manager
│   ├── hand-manager
│   └── player-manager
│
├── modes/
│   ├── cash-game/
│   │   ├── cash-table
│   │   ├── buy-in
│   │   ├── rebuy
│   │   └── cash-out
│   │
│   └── tournament/
│       └── (ditunda)
│
├── persistence/
│   ├── database
│   ├── transactions
│   └── recovery
│
└── discord/
    ├── commands
    ├── interactions
    └── messages
```

### Prinsip Arsitektur

- Core tidak mengetahui Discord maupun mode permainan.
- Mode permainan menggunakan core sebagai mesin aturan.
- Persistence menangani database, transaksi, dan recovery.
- Discord menangani command, tombol, modal, dan tampilan.

### Database

Menggunakan SQLite dengan WAL mode.

Ketentuan:
- Menggunakan satu proses bot.
- Transaksi penulisan menggunakan `BEGIN IMMEDIATE`.
- Foreign key wajib diaktifkan melalui `PRAGMA foreign_keys = ON`.
- Operasi ekonomi dan perubahan stack harus atomik.
- PostgreSQL dapat dipertimbangkan jika nantinya bot membutuhkan beberapa proses atau instance aktif.

### Format Data

- ID Discord disimpan sebagai `TEXT`, bukan JavaScript `Number`.
- Chip menggunakan bilangan bulat.
- Waktu menggunakan Unix timestamp UTC.
- Semua kolom chip memiliki batasan `CHECK >= 0`.

### Hand Evaluator

Pustaka utama: `@pokertools/evaluator`.

Pustaka pembanding untuk development: `poker-evaluator`.

Sebelum digunakan, verifikasi:
- Arah perbandingan peringkat.
- Penanganan hasil seri.
- Pemetaan nama kombinasi.
- Tanggal rilis terakhir paket di npm.

Tes silang dilakukan menggunakan ribuan kombinasi tangan 7 kartu.

Nama kombinasi yang ditampilkan:

1. High Card
2. Pair
3. Two Pair
4. Three of a Kind
5. Straight
6. Flush
7. Full House
8. Four of a Kind
9. Straight Flush
10. Royal Flush

Royal Flush dideteksi sendiri jika pustaka tidak membedakannya.

### Pengacakan Kartu

- Menggunakan Fisher–Yates.
- Sumber random menggunakan `crypto.randomInt`.
- Tidak boleh menggunakan `Math.random`.
- Setiap hand menggunakan dek baru berisi 52 kartu.
- Urutan dek disimpan di `hands.deck_order` untuk audit server.

### Izin Bot

Bot membutuhkan izin:
- Membuat thread publik.
- Mengirim pesan di thread.
- Mengelola thread.
- Mengirim pesan dan embed.

---

## 4. Ekonomi Chip

### Akun

Satu baris `users` untuk setiap pemain per server.

Akun dibuat ketika pemain pertama kali berinteraksi melalui:
- `/start`
- Tombol Join
- `/daily`

Ketika akun baru dibuat, pemain menerima `starting_grant`.

Konfigurasi awal setiap server:

| Pengaturan | Nilai |
|---|---:|
| Starting Chips | 1.000 |
| Daily Reward | 200 |

Nilai disimpan di tabel `guilds`.

Setiap server memiliki konfigurasi ekonomi sendiri. Perubahan konfigurasi tidak mengubah saldo pemain yang sudah ada.

### Dua Jenis Aset

1. **Account Balance:** saldo chip pemain di server.
2. **Table Stack:** chip pemain yang sedang berada di meja.

Alur perpindahan:

```text
Account Balance
      │
      ▼
    Buy-in
      │
      ▼
  Table Stack
      │
      ├── Rebuy
      ├── Top-up
      ├── Betting
      └── Cash-out
              │
              ▼
       Account Balance
```

Tidak ada transfer langsung antar-pemain.

Perpindahan chip antar-pemain hanya terjadi melalui hasil permainan.

### Sumber Chip Baru

Chip hanya dapat masuk melalui:

- `starting_grant`
- `daily_claim`

Tidak ada pembelian chip maupun transfer antar-pemain.

### Daily Claim

- Cooldown rolling 24 jam.
- Menggunakan waktu UTC.
- Update saldo hanya berjalan jika klaim terakhir kosong atau sudah melewati 24 jam.
- Jika tidak ada baris yang berubah, klaim ditolak.
- Update saldo dan ledger dilakukan dalam satu transaksi.
- Idempotency key menggunakan ID interaksi Discord.
- Respons publik menampilkan jumlah chip yang diterima atau sisa cooldown.
- Sisa cooldown menggunakan Discord relative timestamp.

### Ledger `chip_transactions`

Ledger bersifat append-only dan tidak pernah diubah atau dihapus.

| Tipe | account_delta | Keterangan |
|---|---:|---|
| starting_grant | + | Chip awal akun baru |
| daily_claim | + | Klaim harian |
| buy_in | − | Saat Join atau `/start` |
| rebuy | − | Pemain stack 0 mengisi ulang |
| top_up | − | Pemain berstack lebih dari 0 menambah chip |
| cash_out | + | Stack kembali ke saldo |
| recovery_refund | + | Refund stack setelah restart |

Invarian:

```text
users.balance = SUM(chip_transactions.account_delta)
```

Setiap transaksi menyimpan:
- `account_delta`
- `balance_after`
- `idempotency_key`
- `created_at`

### Idempotency Key

| Operasi | Kunci |
|---|---|
| Daily Claim | Discord interaction ID |
| Buy-in | Discord interaction ID |
| Rebuy | Discord interaction ID |
| Top-up | Discord interaction ID |
| Pembubaran meja | `dissolve:<table_player_id>` |
| Cash-out normal | `cashout:<table_player_id>` |
| Recovery | `recovery:<table_player_id>` |

Setiap kunci harus unik agar transaksi tidak dapat diterapkan dua kali.

---

## 5. Skema Database

### `guilds`

```sql
guilds(
    guild_id TEXT PRIMARY KEY,
    starting_chips INTEGER NOT NULL CHECK(starting_chips >= 0),
    daily_reward INTEGER NOT NULL CHECK(daily_reward >= 0),
    created_at INTEGER NOT NULL
)
```

### `users`

```sql
users(
    id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    discord_user_id TEXT NOT NULL,
    balance INTEGER NOT NULL CHECK(balance >= 0),
    last_daily_claim_at INTEGER,
    created_at INTEGER NOT NULL,

    UNIQUE(guild_id, discord_user_id)
)
```

### `chip_transactions`

```sql
chip_transactions(
    id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL,
    account_delta INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    table_id TEXT,
    idempotency_key TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
)
```

### `tables`

```sql
tables(
    id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    table_number INTEGER NOT NULL,
    thread_id TEXT,
    board_message_id TEXT,
    creator_user_id TEXT NOT NULL,

    mode TEXT NOT NULL,
    status TEXT NOT NULL,

    small_blind INTEGER NOT NULL,
    big_blind INTEGER NOT NULL,
    min_buy_in INTEGER NOT NULL,
    max_buy_in INTEGER NOT NULL,
    max_players INTEGER NOT NULL,

    turn_timeout_sec INTEGER NOT NULL,
    blind_mode TEXT NOT NULL,

    waiting_expires_at INTEGER NOT NULL,
    intermission_ends_at INTEGER,

    created_at INTEGER NOT NULL,
    started_at INTEGER,
    closed_at INTEGER,

    UNIQUE(guild_id, table_number)
)
```

`status`:
- `waiting`
- `playing`
- `closed`

Nomor meja menggunakan penomoran terpisah untuk setiap guild. Nomor tidak digunakan kembali selama record meja dengan nomor tersebut masih ada.

### `table_players`

```sql
table_players(
    id TEXT PRIMARY KEY,
    table_id TEXT NOT NULL,
    user_id TEXT NOT NULL,

    seat INTEGER NOT NULL,
    stack INTEGER NOT NULL CHECK(stack >= 0),

    status TEXT NOT NULL,
    left_reason TEXT,

    rebuy_deadline_at INTEGER,

    joined_at INTEGER NOT NULL,
    left_at INTEGER,

    UNIQUE(table_id, seat),
    UNIQUE(table_id, user_id)
)
```

Status:
- `seated`
- `leaving`
- `left`

Indeks parsial:

```sql
CREATE UNIQUE INDEX idx_one_active_table_per_user
ON table_players(user_id)
WHERE status = 'seated';
```

Indeks ini menegakkan satu meja aktif per pemain per server karena `users.id` sudah terikat ke satu guild.

Status `leaving` tidak dihitung sebagai pemain yang masih duduk sehingga pemain dapat masuk meja lain.

Jika pemain Leave ketika meja masih `waiting`, baris `table_players` dihapus setelah refund berhasil.

### `hands`

```sql
hands(
    id TEXT PRIMARY KEY,
    table_id TEXT NOT NULL,

    hand_number INTEGER NOT NULL,
    dealer_seat INTEGER NOT NULL,

    small_blind INTEGER NOT NULL,
    big_blind INTEGER NOT NULL,

    phase TEXT NOT NULL,
    status TEXT NOT NULL,

    community_cards TEXT,
    deck_order TEXT,

    current_seat INTEGER,
    turn_deadline_at INTEGER,

    state_version INTEGER NOT NULL DEFAULT 0,

    started_at INTEGER NOT NULL,
    completed_at INTEGER,

    UNIQUE(table_id, hand_number)
)
```

Status:
- `in_progress`
- `completed`
- `voided`

Fase:
- `preflop`
- `flop`
- `turn`
- `river`
- `showdown`

### `hand_players`

```sql
hand_players(
    id TEXT PRIMARY KEY,
    hand_id TEXT NOT NULL,
    table_player_id TEXT NOT NULL,

    hole_cards TEXT,
    starting_stack INTEGER NOT NULL,

    status TEXT NOT NULL,

    total_contributed INTEGER NOT NULL DEFAULT 0,
    won_amount INTEGER NOT NULL DEFAULT 0,

    hand_name TEXT,

    UNIQUE(hand_id, table_player_id)
)
```

Status:
- `active`
- `folded`
- `all_in`

### `bets`

```sql
bets(
    id TEXT PRIMARY KEY,
    hand_id TEXT NOT NULL,
    hand_player_id TEXT NOT NULL,

    sequence INTEGER NOT NULL,
    phase TEXT NOT NULL,

    action TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK(amount >= 0),

    interaction_id TEXT UNIQUE,
    created_at INTEGER NOT NULL,

    UNIQUE(hand_id, sequence)
)
```

Jenis aksi:
- `post_sb`
- `post_bb`
- `check`
- `bet`
- `call`
- `raise`
- `fold`
- `all_in`

### Catatan Database

Semua hubungan antartabel harus menjaga konsistensi guild. Gunakan composite foreign key atau pemeriksaan setara untuk mencegah referensi lintas-guild.

---

## 6. Konfigurasi Meja

| Pengaturan | Default |
|---|---:|
| Mode | Cash Game |
| Small Blind | 10 |
| Big Blind | 20 |
| Min Buy-in | 200 |
| Max Buy-in | 2.000 |
| Max Players | 6 |
| Turn Timeout | 30 detik |
| Blind Mode | Fixed |
| Waiting Timeout | 600 detik |
| Minimum Intermission | 10 detik |
| Rebuy Window | 30 detik |

### Opsi `/start`

| Opsi | Default |
|---|---:|
| `small_blind` | 10 |
| `big_blind` | 20 |
| `min_buy_in` | 200 |
| `max_buy_in` | 2.000 |
| `max_players` | 6 |
| `turn_timeout` | 30 detik |

Semua opsi bersifat opsional.

Validasi:

- `small_blind` harus integer lebih dari 0.
- `big_blind` harus integer dan lebih besar dari `small_blind`.
- `min_buy_in` harus integer dan minimal sebesar `big_blind`.
- `max_buy_in` harus integer dan minimal sebesar `min_buy_in`.
- `max_players` harus integer 2–6.
- `turn_timeout` harus integer 10–120 detik.

Validasi dilakukan di backend sebelum meja dibuat.

---

## 7. Siklus Hidup Meja

Status meja:

```text
waiting → playing → closed
```

### Transisi

| Transisi | Pemicu | Guard dan Aksi |
|---|---|---|
| Buat → waiting | `/start` sukses | Buy-in valid, pembuat otomatis duduk dan menjadi host |
| waiting → playing | Host menekan Start | Minimal 2 pemain |
| waiting → playing | Meja penuh | Jumlah pemain mencapai maksimum |
| waiting → closed | Host menekan Leave | Semua stack di-refund |
| waiting → closed | Waiting timeout | Semua stack di-refund |
| playing → closed | Pemain tersisa kurang dari 2 | Semua stack di-cash-out |
| playing → closed | Recovery restart | Semua stack di-refund |

### Waiting

- Host otomatis menjadi pemain pertama.
- Pemain lain dapat Join melalui tombol.
- Join hanya diperbolehkan ketika status meja `waiting`.
- Meja otomatis dimulai saat penuh.
- Tidak ada countdown sebelum Start.

Batas waktu menunggu adalah 600 detik sejak meja dibuat.

Jika waktu habis sebelum meja dimulai:
- Meja ditutup.
- Semua pemain menerima refund penuh.
- Ledger menggunakan `cash_out`.
- Pesan board diperbarui.
- Tombol dinonaktifkan.
- Thread ditutup.

### Host Leave

Jika host Leave ketika meja masih `waiting`:
- Meja langsung dibubarkan.
- Semua pemain menerima refund penuh.
- Ledger menggunakan `cash_out`.
- Idempotency key menggunakan `dissolve:<table_player_id>`.
- Status meja berubah menjadi `closed`.
- Pesan board diperbarui menjadi pemberitahuan pembubaran.
- Thread ditutup.

Hak khusus host berakhir setelah permainan dimulai.

Setelah itu, host menjadi pemain biasa dan mengikuti aturan Leave normal.

### Playing

Meja tetap berstatus `playing` selama masih ada hand atau jeda antar-hand.

Meja otomatis ditutup jika pemain yang masih duduk kurang dari dua orang.

Semua stack pemain yang masih duduk dikembalikan ke saldo akun melalui `cash_out`.

---

## 8. Siklus Hidup Hand

Alur hand:

```text
starting
   │
   ▼
betting
   │
   ├── preflop
   ├── flop
   ├── turn
   └── river
   │
   ▼
showdown
   │
   ▼
settled
```

Hand juga dapat berakhir dengan `settled` tanpa showdown jika hanya tersisa satu pemain yang belum Fold.

`voided` hanya digunakan ketika recovery setelah restart.

### Starting

1. Dealer berputar searah jarum jam.
2. Small Blind dan Big Blind ditentukan.
3. Blind dipasang.
4. Dek 52 kartu diacak.
5. Setiap pemain menerima dua hole cards.

Jika stack pemain tidak cukup untuk memasang blind secara penuh, seluruh stack yang tersedia dipasang sebagai All-in.

### Betting

Urutan street:

1. Preflop.
2. Flop — tiga kartu komunitas.
3. Turn — satu kartu komunitas.
4. River — satu kartu komunitas.

Bot menunggu aksi pemain menggunakan:
- `current_seat`
- `turn_deadline_at`

### Run-out

Jika semua pemain yang belum Fold sudah All-in, betting dihentikan dan kartu komunitas yang tersisa dibuka sampai showdown.

Jika hanya satu pemain masih memiliki chip dan tidak ada taruhan yang harus disamai, betting juga dilewati dan board dibuka sampai showdown.

### Settled Tanpa Showdown

Jika tinggal satu pemain yang belum Fold:
- Pemain tersebut memenangkan pot.
- Tidak ada kartu hole yang dibuka.
- Hand langsung diselesaikan.

### Showdown

Semua pemain berstatus `active` atau `all_in` yang masih berhak atas pot membuka kedua hole cards secara otomatis.

Pemain Fold tidak membuka kartu.

### Transaksi Penyelesaian

Penyelesaian hand harus dilakukan dalam satu transaksi database.

Urutan:

1. Kembalikan uncalled bet.
2. Hitung Main Pot dan Side Pot.
3. Evaluasi kombinasi kartu.
4. Tentukan pemenang setiap pot.
5. Terapkan pembagian pot dan odd chip rule.
6. Perbarui stack pemain.
7. Perbarui `won_amount` dan `hand_name`.
8. Ubah status hand menjadi `completed`.
9. Cash-out pemain berstatus `leaving`.
10. Atur deadline Rebuy untuk pemain dengan stack 0.
11. Atur deadline intermission.

Untuk pemain berstack 0:

```text
rebuy_deadline_at = now + 30 seconds
```

Untuk meja:

```text
intermission_ends_at = now + 10 seconds
```

### Invarian Chip

Sebelum transaksi settlement berhasil, sistem wajib memeriksa:

```text
Total stack sebelum settlement
=
Total stack setelah settlement
```

Perubahan stack selama hand harus nol di luar distribusi pot dan pengembalian uncalled bet.

Selain itu:

```text
Total kontribusi
=
Total chip yang dikembalikan + total pot yang didistribusikan
```

Jika pemeriksaan gagal:
- Transaksi dibatalkan.
- Database melakukan `ROLLBACK`.
- Galat dicatat untuk audit.
- Tidak boleh ada settlement parsial.

Cash-out dilakukan setelah pemeriksaan konservasi chip dan tetap berada dalam transaksi settlement yang sama.

Selama hand berlangsung, `table_players.stack` tidak diubah. Karena itu, hand yang terputus dapat dibatalkan tanpa koreksi stack.

---

## 9. Aturan Betting — No-Limit Hold'em

### Blind dan Giliran

Tiga pemain atau lebih:
- Small Blind berada di kiri Dealer.
- Big Blind berada setelah Small Blind.
- Preflop dimulai dari pemain aktif di kiri Big Blind.
- Flop, Turn, dan River dimulai dari pemain aktif pertama di kiri Dealer.

Heads-up:
- Dealer menjadi Small Blind.
- Dealer bertindak lebih dulu preflop.
- Big Blind bertindak lebih dulu setelah flop.

Pemain Fold dan All-in dilewati ketika menentukan giliran.

### Taruhan Minimum

Setelah flop:
- Minimum Bet sebesar Big Blind.

Preflop:
- Big Blind dianggap sebagai taruhan yang sudah ada.
- Aksi berikutnya adalah Raise, bukan Bet.

Minimum Raise:
- Kenaikan minimal sebesar kenaikan penuh terakhir pada betting round tersebut.

Contoh Big Blind 20:

```text
Big Blind: 20
A raises to: 60
Minimum next raise: 100
```

Input Bet/Raise menggunakan `Raise To`, yaitu total taruhan pemain pada putaran tersebut.

Batas atas adalah seluruh stack yang tersedia.

### All-in

- Pemain dapat All-in kapan saja.
- Jika stack tidak cukup untuk Call penuh, All-in menjadi Call dengan seluruh sisa stack.
- All-in yang melebihi taruhan yang harus disamai diperlakukan sebagai Raise.
- Raise tersebut mengikuti aturan minimum raise dan short all-in.

Short all-in:
- Sah jika pemain tidak mampu melakukan full raise.
- Tidak membuka kembali taruhan bagi pemain yang sudah bertindak.
- Tidak mengubah ukuran minimum raise berikutnya.
- Beberapa short all-in berturut-turut tidak pernah membuka kembali taruhan bagi pemain yang sudah bertindak pada v1.

Pemain All-in tidak dihitung sebagai pemain aktif untuk menentukan apakah masih ada keputusan betting, tetapi tetap berhak atas pot sesuai kontribusinya.

### Aksi yang Diizinkan

| Kondisi | Aksi |
|---|---|
| Tidak ada taruhan yang harus disamai | Check, Bet, All-in, Fold |
| Ada taruhan yang harus disamai | Fold, Call, Raise, All-in |
| Stack tidak cukup untuk Call penuh | Fold atau All-in |
| Taruhan tidak dibuka kembali | Fold, Call, All-in sebagai Call |

Fold selalu tersedia.

Check tidak tersedia ketika terdapat taruhan yang harus disamai.

### Penyelesaian Betting Round

Putaran selesai jika:

1. Semua pemain aktif sudah bertindak dan kontribusinya sama dengan taruhan tertinggi.
2. Semua pemain aktif melakukan Check ketika tidak ada taruhan.
3. Tinggal satu pemain yang belum Fold.

Jika Full Raise membuka kembali betting untuk pemain yang sudah bertindak, mereka harus mendapatkan kesempatan bertindak lagi.

Short all-in tidak membuka kembali betting untuk pemain yang sudah bertindak.

### Big Blind Option

Jika semua pemain hanya Call preflop, Big Blind tetap memiliki kesempatan untuk:
- Check.
- Raise.

Putaran tidak selesai sebelum Big Blind menggunakan opsi tersebut.

### Timeout Giliran

Timeout default adalah 30 detik.

Jika tidak ada aksi:
- Otomatis Check jika Check sah.
- Otomatis Fold jika sedang menghadapi taruhan.

Pemain AFK tidak otomatis dikeluarkan dari meja.

Aksi timeout diproses melalui antrean per meja dan tetap menjalani validasi state terbaru.

### Showdown dan Pot

- Kombinasi terbaik menggunakan 7 kartu.
- Main Pot dan Side Pot dihitung secara terpisah.
- Pemain All-in hanya dapat memenangkan pot yang sesuai dengan kontribusinya.
- Uncalled bet dikembalikan sebelum pot dihitung.
- Pot seri dibagi rata.

### Odd Chip Rule

Jika terdapat chip sisa yang tidak dapat dibagi rata:
- Chip diberikan kepada pemenang yang paling dekat di kiri Dealer.
- Jika ada lebih dari satu chip sisa, pembagian dilakukan satu per satu searah jarum jam.
- Aturan diterapkan secara terpisah untuk setiap Main Pot dan Side Pot.

---

## 10. Jeda Antar-Hand, Rebuy, Top-up, dan Leave

### Jeda Antar-Hand

Setelah hasil hand ditampilkan, terdapat jeda minimum 10 detik.

Hand berikutnya dimulai ketika:
1. Jeda minimum selesai.
2. Semua pemain berstack 0 sudah memutuskan Rebuy atau keluar karena tenggat.
3. Minimal dua pemain masih memiliki stack lebih dari 0.

Jika syarat jumlah pemain tidak terpenuhi, meja ditutup.

Jendela Rebuy 30 detik berjalan bersamaan untuk semua pemain berstack 0.

Tidak perlu menunggu 40 detik. Jika semua pemain berstack 0 sudah mengambil keputusan lebih awal, hand berikutnya dapat dimulai setelah jeda minimum 10 detik.

### Add Chips

Satu tombol digunakan untuk Rebuy maupun Top-up.

Mode ditentukan berdasarkan stack pemain ketika tombol ditekan.

| Mode | Syarat | Nominal |
|---|---|---|
| Rebuy | Stack = 0 | 200–2.000 |
| Top-up | Stack > 0 | Minimal 1, maksimal 2.000 dikurangi stack |

Nominal maksimum dan minimum mengikuti konfigurasi meja.

Sumber chip adalah saldo akun pemain pada server yang sama.

Ledger:
- Rebuy menggunakan `rebuy`.
- Top-up menggunakan `top_up`.

Keduanya hanya tersedia di antara hand.

### Validasi Modal Add Chips

Status meja dan fase hand wajib diperiksa ulang ketika modal dikirim.

Membuka modal ketika meja masih dalam intermission tidak menjamin transaksi diterima.

Jika hand berikutnya sudah dimulai sebelum modal dikirim:
- Transaksi ditolak.
- Tidak ada chip yang dipotong.
- Pemain menerima pesan privat.

Semua pemeriksaan saldo, status meja, fase hand, dan pembaruan ledger dilakukan secara atomik.

### Rebuy Timeout

Jika pemain berstack 0 tidak melakukan Rebuy sampai deadline:
- Pemain otomatis keluar.
- Status menjadi `left`.
- Tidak ada ledger karena stack pemain sudah 0.

### Leave

#### Di Antara Hand

Leave berlaku langsung:
- Stack dikembalikan ke saldo akun.
- Ledger menggunakan `cash_out`.
- Status pemain menjadi `left`.

#### Saat Hand Berjalan dan Sudah Fold

Leave berlaku langsung tanpa konfirmasi.

#### Saat Hand Berjalan dan Masih Aktif

Leave berarti Fold lalu keluar.

Proses:
1. Bot meminta konfirmasi privat.
2. Pemain memilih Confirm Leave atau Cancel.
3. Backend memeriksa ulang kondisi hand saat konfirmasi dikirim.
4. Jika masih aktif, pemain melakukan Fold.
5. Status pemain menjadi `leaving`.
6. Cash-out dilakukan saat hand selesai.

Kondisi khusus:
- Jika hand sudah selesai, Leave diproses seperti Leave biasa.
- Jika pemain sudah di-Fold oleh timer, pemain langsung keluar.
- Jika pemain sudah All-in, Leave ditolak sampai hand selesai.

Pemain berstatus `leaving` tidak dihitung sebagai `seated`, sehingga dapat bergabung ke meja lain.

Jika pemain yang Leave sedang mendapat giliran:
- Giliran berpindah.
- Jika hanya satu pemain tersisa yang belum Fold, hand langsung selesai.

---

## 11. Antarmuka Discord

### Slash Command

Semua slash command menggunakan respons publik, kecuali interaksi yang memang harus privat.

| Command | Fungsi |
|---|---|
| `/start` | Membuat meja dan membuka modal Buy-in |
| `/daily` | Mengklaim chip harian |
| `/balance` | Menampilkan saldo akun pada server |
| `/help` | Panduan singkat permainan |

Semua command menggunakan bahasa Inggris.

### Respons Privat

Ephemeral response digunakan untuk:
- Semua modal.
- View Cards.
- Pesan kesalahan transaksi.
- Peringatan klik di luar giliran.
- Konfirmasi Leave.

### Tombol per Fase

| Fase | Tombol |
|---|---|
| Waiting | Join, Leave, Start |
| Betting — baris 1 | Fold, Check atau Call, Bet atau Raise, All-in, View Cards |
| Betting — baris 2 | Leave |
| Jeda / hasil hand | Add Chips, Leave |
| Closed | Tanpa tombol |

Ketentuan:
- Start hanya tersedia untuk host.
- Start aktif jika pemain minimal 2.
- Join dinonaktifkan jika meja penuh.
- Check dan Call tidak pernah muncul bersamaan.
- Bet dan Raise menyesuaikan kondisi betting round.
- Label Call menampilkan nominal yang harus disamai.
- Tombol aksi hanya berlaku untuk pemain yang sedang mendapat giliran.
- Pemain lain menerima pesan privat jika mencoba melakukan aksi di luar giliran.

### Board Lobby

```text
♠️ TEXAS HOLD'EM — TABLE #01 (Waiting)

Mode: Cash Game | Host: Player A
Blinds: 10/20 | Buy-in: 200–2,000
Max players: 6 | Turn timer: 30s

PLAYERS (3/6)
1. Player A (host) — 500 chips
2. Player B — 420 chips
3. Player C — 1,000 chips

Table closes <countdown> if not started

[ Join ] [ Leave ] [ Start ]
```

### Board Permainan

Satu pesan board terus diedit selama permainan.

```text
♠️ TEXAS HOLD'EM — TABLE #01 — HAND #12

Pot: 200 chips | Current bet: 120 chips

COMMUNITY CARDS
[ A♠ ] [ K♥ ] [ 8♦ ] [ ? ] [ ? ]

PLAYERS
▶ Player B — 420 chips
  Player A — 500 chips
  Player C — 0 chips (All-in)
  Player D — Folded

CURRENT TURN: Player B <countdown>

RECENT ACTIONS
Player A: Call 20
Player B: Raise to 60
Player C: All-in 120

[ Fold ] [ Call 120 ] [ Raise ] [ All-in ] [ View Cards ]
[ Leave ]
```

Daftar pemain juga memuat:
- Dealer Button (`D`).
- Small Blind (`SB`).
- Big Blind (`BB`).
- Stack.
- Taruhan pada betting round saat ini.
- Status Active, Folded, atau All-in.
- Indikator giliran.

### Log Aksi

Board menampilkan maksimal 4–5 aksi terakhir.

- Log diperbarui setiap ada aksi penting.
- Entri terlama digantikan ketika kapasitas penuh.
- Log di-reset ketika hand baru dimulai.
- Riwayat lengkap tetap disimpan di database.
- Tidak ada pesan log terpisah di thread.

### Countdown

Countdown menggunakan Discord relative timestamp:

```text
<t:UNIX_TIMESTAMP:R>
```

Sumber waktu berasal dari:
- `waiting_expires_at`
- `turn_deadline_at`
- `intermission_ends_at`
- `rebuy_deadline_at`

Board tidak perlu diedit setiap detik.

### Board Hasil Hand

```text
♠️ TEXAS HOLD'EM — TABLE #01 — HAND #12

COMMUNITY CARDS
[ A♠ ] [ K♥ ] [ 8♦ ] [ 3♣ ] [ J♦ ]

SHOWDOWN
Player A — [ A♥ ][ Q♠ ] — Pair
Player B — [ K♣ ][ K♦ ] — Three of a Kind
Player D — Folded

RESULT
Uncalled bet 40 returned to Player C
Player B wins 420 (Main Pot)
Player A wins 60 (Side Pot)

STACKS
Player A — 560
Player B — 840
Player D — 380

Next hand <countdown>

[ Add Chips ] [ Leave ]
```

Jika semua pemain lain Fold:
- Bagian Showdown dihilangkan.
- Tidak ada kartu yang dibuka.
- Hanya pemenang dan hasil pot yang ditampilkan.

Contoh:

```text
Player B wins 120 — everyone else folded.
```

### Pesan Privat View Cards

Menampilkan:
- Dua hole cards milik pemain.
- Nama kombinasi poker yang sedang terbentuk.
- Stack pemain.
- Jumlah yang harus disamai (`amount to call`).

Pemain hanya dapat melihat kartunya sendiri.

Tombol dapat ditekan kapan saja, termasuk oleh pemain yang sudah Fold.

Jika tidak ada hand aktif, bot menjawab bahwa belum ada kartu.

### Modal

#### Buy-in

| Properti | Nilai |
|---|---|
| Judul | Buy-in Table #01 |
| Label | Buy-in amount (balance: 1,500) |
| Nilai awal | `min_buy_in` |

Validasi:
- Bilangan bulat.
- Minimal dan maksimal mengikuti konfigurasi meja.
- Tidak melebihi saldo akun.
- Meja masih `waiting`.
- Meja belum penuh.
- Pemain belum duduk di meja lain.

Digunakan oleh `/start` dan Join.

#### Bet / Raise

| Properti | Nilai |
|---|---|
| Judul | Bet or Raise to |
| Label | Total bet |
| Nilai awal | Minimum sah |

Label dapat menampilkan batas minimum dan maksimum.

Validasi:
- Bilangan bulat.
- Memenuhi minimum Bet atau Raise.
- Tidak melebihi stack yang tersedia.
- Jika sama dengan seluruh stack yang tersedia, otomatis diperlakukan sebagai All-in.
- Memenuhi aturan Raise Reopening.

#### Add Chips

| Properti | Nilai |
|---|---|
| Judul | Add Chips |
| Mode | Rebuy atau Top-up |
| Nilai awal | Minimum yang diizinkan |

Validasi mengikuti ketentuan Rebuy dan Top-up pada Bagian 10.

### Batasan Modal Discord

- Judul dan label modal maksimal 45 karakter.
- Saldo dibaca dari database saat tombol ditekan.
- Saldo dapat ditampilkan di label atau judul modal.
- Nilai modal tetap dianggap tidak tepercaya.
- Validasi wajib dilakukan kembali saat modal dikirim.
- Pemisah ribuan menggunakan koma.

### Contoh Pesan Kesalahan

```text
It's not your turn.
You're not seated at this table.
Not enough balance.
Buy-in must be between 200 and 2,000.
You're already seated at another table.
This table has already started.
This table is full.
You're all-in. You can leave after this hand.
This action is no longer valid.
Only the host can start the table.
```

---

## 12. Konkurensi, Timer, dan Recovery

### Konkurensi

Semua kejadian pada satu meja diproses melalui antrean per meja.

Kejadian meliputi:
- Klik tombol.
- Pengiriman modal.
- Timer habis.
- Perubahan status meja.
- Settlement hand.

Ketentuan:
- Satu meja memproses satu kejadian pada satu waktu.
- Meja berbeda dapat berjalan paralel.
- Setiap kejadian menjalani validasi state terbaru.
- Perubahan database dilakukan dalam transaksi atomik.

### Perlindungan Klik Basi

Setiap tombol membawa:
- ID meja.
- `state_version`.

Jika versi tidak cocok dengan versi terbaru di database, klik ditolak.

`hands.state_version` naik setiap kali state hand berubah.

### Respons Discord

Karena batas respons interaksi Discord adalah 3 detik:
- Bot segera melakukan defer atau acknowledgement.
- Proses dijalankan melalui antrean.
- Board diedit setelah proses selesai.

### Edit Board

- Edit dilakukan berurutan.
- Tidak boleh ada dua edit bersamaan pada board yang sama.
- Edit yang menumpuk dapat digabung menjadi satu render terbaru.
- Board selalu dirender berdasarkan state database.

### Timer

Semua timer menggunakan timestamp absolut:

| Timer | Kolom |
|---|---|
| Waiting | `tables.waiting_expires_at` |
| Intermission | `tables.intermission_ends_at` |
| Turn | `hands.turn_deadline_at` |
| Rebuy | `table_players.rebuy_deadline_at` |

Per meja hanya tenggat terdekat yang dipasang sebagai timer.

Ketika timer aktif:
1. Kejadian dimasukkan ke antrean meja.
2. Tenggat diperiksa kembali.
3. State terbaru dibaca.
4. Aksi dijalankan jika tenggat masih berlaku.

### Recovery Setelah Bot Restart

Saat bot menyala kembali:

1. Pindai seluruh tenggat di database.
2. Tenggat yang sudah lewat langsung diproses.
3. Tenggat yang belum lewat dipasang ulang menggunakan sisa waktunya.
4. Meja `waiting` dilanjutkan dengan sisa waktu.
5. Tombol Join dan Leave mengenali meja melalui ID yang tertanam pada custom ID tombol, bukan data memori.
6. Meja `playing` menjalani recovery khusus.

### Recovery Meja Playing

Hand berstatus `in_progress`:
- Diubah menjadi `voided`.
- Stack tidak berubah karena stack persisten hanya diperbarui saat settlement.
- Meja ditutup.
- Stack pemain dikembalikan ke saldo akun.

Refund:
- Menggunakan ledger `recovery_refund`.
- Idempotency key `recovery:<table_player_id>`.
- Pemain berstatus `leaving` ikut di-cash-out.
- Semua perubahan dilakukan secara atomik.

Recovery yang dijalankan berulang tidak boleh menggandakan refund.

### Recovery Waiting

Meja `waiting` tidak ditutup hanya karena bot restart.

Meja tetap dapat digunakan dengan sisa waktu yang tersimpan di `waiting_expires_at`.

Jika tenggat sudah lewat, meja dibubarkan dan seluruh pemain menerima refund.

---

## 13. Rencana Implementasi dan Pengujian

### Urutan Implementasi

**Tahap 1 — Core Engine**
- Deck.
- Hand evaluator.
- Betting engine.
- Pot manager.
- Hand manager.
- Unit test dan property test.

**Tahap 2 — Cash Game dan Ekonomi**
- Skema database.
- Account system.
- Ledger.
- `/daily`.
- Buy-in.
- Rebuy.
- Top-up.
- Cash-out.
- Join, Leave, dan Start.
- Board Discord.

**Tahap 3 — Persistence dan Recovery**
- Antrean per meja.
- Timer absolut.
- State version.
- Recovery waiting.
- Recovery playing.
- Idempotent refund.

**Tahap 4 — Tournament**
- Mode Tournament.
- Equal starting stacks.
- Blind meningkat setiap lima hand.
- Aturan buy-in dan prize pool ditentukan pada tahap ini.

**Tahap 5 — Fitur Lanjutan**
- Statistik.
- Riwayat permainan.
- Leaderboard.
- Spectator.
- Jadwal turnamen.

### Pengujian Wajib

#### Evaluator

- Tes silang evaluator utama terhadap `poker-evaluator`.
- Minimal ribuan tangan 7 kartu.
- Termasuk kombinasi seri.
- Verifikasi urutan kekuatan tangan.

#### Pot dan Chip

- Tes kekekalan chip.
- Main Pot.
- Side Pot.
- Multiple All-in.
- Uncalled Bet.
- Odd Chip.
- Pembagian pot seri.

#### Ledger

- Saldo harus sama dengan jumlah seluruh `account_delta`.
- Idempotency key menolak transaksi ganda.
- Refund tidak boleh terjadi dua kali.
- Buy-in dan cash-out harus atomik.

#### Konkurensi

- Dua klik bersamaan tidak boleh menggandakan buy-in.
- Join bersamaan tidak boleh melampaui kapasitas meja.
- Pemain tidak dapat masuk dua meja sekaligus.
- Klik dengan state version lama harus ditolak.
- Modal yang dikirim setelah hand dimulai harus ditolak.

#### Recovery

- Restart saat hand berjalan.
- Restart saat intermission.
- Restart saat waiting.
- Waiting timeout saat bot mati.
- Rebuy timeout saat bot mati.
- Refund tidak boleh ganda.

#### Aturan Betting

- Minimum Bet.
- Minimum Raise.
- Short All-in.
- Raise Reopening.
- Big Blind Option.
- Heads-up.
- Urutan giliran.
- Timeout otomatis Check/Fold.
- Run-out.
- Settlement tanpa showdown.

---

**Akhir Spesifikasi v1.0**

Seluruh keputusan rancangan v1 telah dimasukkan ke dokumen utama. Dokumen ini menjadi acuan implementasi dan pengujian Texas Hold'em Discord Bot.