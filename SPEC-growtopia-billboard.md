# **Growtopia Billboard & Trade Negotiation System**

**Spesifikasi fungsional dan teknis — Draft v1.1**

## **1. Ringkasan**

`/gt-billboard` adalah fitur marketplace Discord untuk pemain Growtopia.

Pemain membuat iklan **BUY** atau **SELL**, memasukkan satu atau beberapa item, menentukan kuantitas, harga, atau paket barter, kemudian menerima penawaran dari pemain lain. Bot mengelola negosiasi privat sampai salah satu pihak menerima penawaran aktif.

Sistem mendukung:

- Pembayaran menggunakan WL, DL, dan BGL.
- Barter item dengan item.
- Barter item dengan currency.
- Pertukaran campuran antara beberapa item dan currency.
- Beberapa paket alternatif yang dapat dipilih buyer.
- Pembelian atau penawaran seluruh maupun sebagian listing.
- Metode transaksi `VENDING_MACHINE` atau `TRADE`.
- Pengaturan visibilitas world dan password secara bersamaan.
- Accept, counter-offer, reject, cancel, dan expiry.

Semua transaksi Vending Machine maupun Trade berlangsung di sebuah world Growtopia.

Bot adalah perantara komunikasi dan pencatat kesepakatan. Bot **bukan escrow**, tidak melakukan trade otomatis, dan tidak dapat menjamin barang atau pembayaran benar-benar diserahkan di dalam game.

### **Tujuan**

- Membuat billboard BUY/SELL multi-item.
- Menggunakan nama dan sprite item dari Growtopia Wiki.
- Mendukung harga `PER_ITEM`, `PER_WL`, dan `OPEN` secara independen untuk setiap listing.
- Mendukung pembayaran, barter, dan kombinasi keduanya.
- Mendukung paket alternatif.
- Mendukung penawaran seluruh atau sebagian item.
- Mendukung pertukaran satu item dengan beberapa item maupun sebaliknya.
- Mendukung pertukaran paket dengan paket.
- Mendukung accept, counter-offer, reject, cancel, dan expiry.
- Menyimpan riwayat negosiasi.
- Mengirim detail world/password sesuai pengaturan visibilitas setelah kesepakatan diterima.

## **2. Istilah dan definisi**

| Istilah             | Definisi                                                                                        |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| Billboard           | Iklan BUY atau SELL yang dibuat pengguna.                                                       |
| Owner               | Pembuat billboard.                                                                              |
| Counterparty        | Pengguna yang merespons billboard.                                                              |
| Listing             | Satu item dalam billboard, termasuk kuantitas dan ketentuan harga.                              |
| Package             | Satu opsi pertukaran lengkap yang disediakan owner.                                             |
| Alternative Package | Beberapa opsi pertukaran yang dapat dipilih salah satunya oleh counterparty.                    |
| Offer               | Penawaran pertukaran dari salah satu pihak.                                                     |
| Counter-offer       | Penawaran balasan yang mengganti komposisi atau ketentuan offer aktif.                          |
| Transaction         | Satu proses negosiasi dari sebuah billboard.                                                    |
| Exchange            | Pertukaran dua sisi: barang yang diberikan pihak pertama dan barang yang diberikan pihak kedua. |
| Component           | Satu komponen dalam pertukaran, berupa item atau currency.                                      |
| WL / DL / BGL       | World Lock / Diamond Lock / Blue Gem Lock.                                                      |
| Open Offer          | Harga atau komposisi pertukaran belum ditentukan; owner meminta penawaran.                      |

### **Definisi mode harga listing**

- **PER_ITEM:** harga untuk satu unit item, misalnya `5 WL/item`.
- **PER_WL:** jumlah unit item yang didapat untuk setiap 1 WL, misalnya `2 Dirt/WL`. Ini bukan `2 WL/item`.
- **OPEN:** tidak ada harga atau komposisi pertukaran acuan; counterparty mengajukan penawaran.

Mode harga listing hanya merupakan cara menampilkan ketentuan awal owner. Mode tersebut tidak membatasi sistem offer menjadi pembayaran currency saja.

UI wajib menampilkan satuan secara eksplisit. Jangan pernah menampilkan angka `2` tanpa label apakah itu `2 WL/item` atau `2 item/WL`.

### **Definisi metode transaksi**

- **VENDING_MACHINE:** transaksi dilakukan melalui vending machine yang berada di world.
- **TRADE:** transaksi dilakukan melalui trade window antar pemain di world.

Metode dipilih saat pembuatan billboard dan bersifat tetap selama billboard tersebut aktif.

## **3. Jenis billboard dan peran transaksi**

### **SELL**

Owner menawarkan item miliknya.

- Owner berperan sebagai seller.
- Counterparty berperan sebagai buyer.
- Buyer memilih item, quantity, dan paket yang diinginkan.
- Buyer mengajukan offer berupa currency, item, atau kombinasi keduanya.
- Seller menerima, menolak, atau melakukan counter-offer sesuai pengaturan.

### **BUY**

Owner ingin membeli item.

- Owner berperan sebagai buyer.
- Counterparty berperan sebagai seller.
- Counterparty menawarkan item yang dicari.
- Owner menilai offer dan dapat menerima, menolak, atau melakukan counter-offer.
- Pihak yang menyediakan barang atau melakukan transaksi menyediakan world tempat transaksi dilakukan.

Label BUY/SELL selalu dilihat dari sudut pandang owner billboard.

UI transaksi harus selalu menunjukkan:

- Siapa buyer.
- Siapa seller.
- Siapa memberikan item.
- Siapa memberikan currency.
- Komponen apa saja yang dipertukarkan.
- World tempat transaksi berlangsung.

Jangan hanya menggunakan label `buyer offer` atau `seller offer` tanpa konteks.

## **4. Membuat billboard**

Command utama:

```
/gt-billboard
```

Alur:

```
Pilih BUY atau SELL
        |
        v
Tambah satu atau beberapa item
        |
        v
Atur quantity dan mode harga setiap item
        |
        v
Atur paket pertukaran dan alternatif
        |
        v
Atur metode transaksi
        |
        v
Atur negosiasi dan visibilitas world
        |
        v
Preview
        |
        v
Publish
```

Owner dapat menambah, mengubah, atau menghapus listing sebelum publish.

### **Data listing**

| Field            | Wajib       | Keterangan                                                |
| ---------------- | ----------- | --------------------------------------------------------- |
| `item_id`        | Ya          | ID katalog internal.                                      |
| `item_name`      | Ya          | Nama item dari katalog Wiki.                              |
| `asset_type`     | Ya          | `item`, `seed`, atau `tree`.                              |
| `sprite_url`     | Ya\*        | URL sprite tervalidasi; jika tidak ada, gunakan fallback. |
| `quantity`       | Ya          | Stok atau jumlah yang dicari.                             |
| `pricing_mode`   | Ya          | `PER_ITEM`, `PER_WL`, atau `OPEN`.                        |
| `price_amount`   | Kondisional | Nilai harga atau rasio.                                   |
| `price_currency` | Kondisional | WL/DL/BGL untuk `PER_ITEM`.                               |
| `note`           | Tidak       | Catatan opsional.                                         |

### **Mode harga listing**

#### **A. PER_ITEM**

Harga untuk satu unit item.

```
Item: Dirt
Quantity: 100
Price: 5 WL / item
```

Jika buyer meminta 10 Dirt, nilai acuannya adalah 50 WL.

Harga dapat dinyatakan dalam WL, DL, BGL, atau denominasi yang dapat dikonversi. Untuk kalkulasi, simpan nilai ternormalisasi.

#### **B. PER_WL**

Harga menyatakan jumlah item yang didapat untuk setiap 1 WL.

```
Item: Dirt
Quantity: 100
Rate: 2 Dirt / 1 WL
```

Jika buyer membayar 10 WL, jumlah yang didapat adalah 20 Dirt. UI harus menampilkan `2 Dirt / 1 WL`, bukan hanya `2`.

#### **C. OPEN**

```
Item: Blue Gem Lock
Quantity: 20
Price: Open Offer
```

Owner tidak menentukan harga atau komposisi pertukaran. Counterparty mengajukan offer berupa currency, item, atau campuran keduanya.

Owner dapat menerima, menolak, atau melakukan counter-offer sesuai negotiation mode.

Satu billboard boleh mencampur ketiga mode harga pada listing yang berbeda.

### **Quantity dan stok**

- `quantity` adalah stok SELL atau jumlah yang ingin dibeli pada BUY.
- Quantity transaksi harus bilangan bulat positif.
- Counterparty tidak boleh meminta lebih dari sisa quantity.
- Offer yang baru masuk tidak langsung mengurangi stok.
- Saat offer diterima, sistem dapat melakukan reservasi stok agar tidak terjadi overselling.
- Reservasi harus memiliki expiry dan dapat dilepas jika transaksi batal atau kedaluwarsa.
- Gunakan transaksi database untuk mencegah dua transaksi mengambil stok yang sama.
- Untuk barter, quantity setiap komponen item harus divalidasi secara terpisah.

## **5. Representasi harga dan kalkulasi**

### **Normalisasi denominasi**

Simpan nilai currency sebagai integer dalam unit dasar WL, bukan teks bebas.

Konfigurasi denominasi:

- 1 WL = 1 WL.
- 1 DL = 100 WL.
- 1 BGL = 100 DL = 10.000 WL.

Jadikan rasio tersebut konfigurasi terpusat agar mudah diperbarui. Gunakan integer atau decimal yang aman, bukan floating point.

Contoh:

```
{
  "amount_wl": 150,
  "display": "1 DL + 50 WL"
}
```

### **PER_ITEM**

```
total = quantity × unit_price
```

### **PER_WL**

Jika rate adalah `N item / 1 WL`:

```
item_quantity = WL_amount × N
```

Jangan membulatkan jumlah item secara diam-diam. Jika pembagian tidak menghasilkan jumlah bulat, UI harus meminta jumlah yang valid atau menampilkan jumlah maksimum yang dapat dipenuhi.

### **Dua konsep yang wajib dipisahkan**

1. **Listing pricing mode:** `PER_ITEM`, `PER_WL`, `OPEN`. Ini adalah cara owner menentukan harga masing-masing listing.
2. **Offer composition:** susunan komponen pertukaran yang diajukan pihak lain.

Offer composition tidak terbatas pada `TOTAL` atau `PER_ITEM`. Offer dapat berupa beberapa item, beberapa jenis currency, atau kombinasi keduanya.

### **Exchange model**

Seluruh transaksi menggunakan model pertukaran dua sisi:

- `seller_gives`: seluruh komponen yang diberikan seller.
- `buyer_gives`: seluruh komponen yang diberikan buyer.

Setiap sisi dapat berisi satu atau lebih komponen.

Contoh:

```
{
  "seller_gives": [
    {
      "type": "item",
      "item_id": "diamond_lock",
      "quantity": 1
    }
  ],
  "buyer_gives": [
    {
      "type": "item",
      "item_id": "dirt",
      "quantity": 10
    },
    {
      "type": "item",
      "item_id": "grass",
      "quantity": 5
    },
    {
      "type": "currency",
      "currency": "WL",
      "amount": 20
    }
  ]
}
```

Dengan struktur ini, sistem dapat menangani:

- 1 item ↔ 1 item.
- 1 item ↔ beberapa item.
- 1 item ↔ beberapa item + WL.
- Beberapa item ↔ 1 item.
- Beberapa item ↔ beberapa item.
- Beberapa item + WL ↔ beberapa item + DL.
- Paket lengkap ↔ paket lainnya.
- Satu item ↔ beberapa jenis currency.
- Beberapa item ↔ kombinasi item dan currency.

**Pembayaran biasa juga merupakan bentuk exchange.** Contoh seller memberikan satu item dan buyer memberikan 50 WL. Tidak perlu membuat engine pembayaran dan engine barter yang terpisah.

### **Tipe komponen exchange**

Setiap komponen memiliki tipe:

| `component_type` | Data                                | Keterangan                                   |
| ---------------- | ----------------------------------- | -------------------------------------------- |
| `ITEM`           | `item_id`, `asset_type`, `quantity` | Item, seed, atau tree yang dikenali katalog. |
| `CURRENCY`       | `currency`, `amount`                | WL, DL, atau BGL.                            |

Semua quantity dan amount harus positif. Item harus merujuk ke katalog valid.

## **6. Pengaturan billboard**

### **Negotiation mode**

- `FLEXIBLE`: offer dan counter-offer diperbolehkan.
- `FIRM`: offer harus mengikuti ketentuan yang ditetapkan; counter-offer dinonaktifkan.

Aturan:

- Harga atau paket awal adalah acuan pada mode FLEXIBLE.
- Pada FLEXIBLE, counterparty boleh menawarkan nilai lebih rendah atau lebih tinggi.
- Owner boleh mengubah harga maupun komposisi exchange melalui counter-offer.
- Perubahan harga atau komposisi tidak pernah berlaku diam-diam; pihak lain harus menyetujuinya.
- Pada FIRM, counterparty hanya dapat menerima ketentuan atau membatalkan.
- Kombinasi `OPEN + FIRM` tidak valid karena OPEN tidak memiliki ketentuan yang bisa langsung diterima.
- Jika offer sama dengan ketentuan paket, tandai `MATCHED`; jangan meminta input yang sama lagi.
- `MATCHED` tidak otomatis berarti diterima. Pihak penerima tetap harus menekan Accept.

### **Alternative packages**

Owner dapat menyediakan beberapa paket alternatif pada billboard.

Setiap paket merupakan satu opsi pertukaran lengkap. Counterparty memilih salah satu paket, bukan menggabungkan semua paket secara otomatis.

Contoh:

```
Seller menawarkan:
1 Diamond Lock

Paket A:
Buyer memberikan 100 WL.

Paket B:
Buyer memberikan 10 Dirt + 5 Grass.

Paket C:
Buyer memberikan 1 Item A + 50 WL.
```

Aturan:

- Satu billboard dapat memiliki beberapa paket alternatif.
- Setiap paket memiliki daftar komponen `seller_gives` dan `buyer_gives`.
- Paket harus memiliki identitas unik.
- Counterparty hanya memilih satu paket untuk satu transaksi.
- Counterparty dapat mengajukan counter-offer terhadap paket yang dipilih jika mode FLEXIBLE.
- Counter-offer dapat mengubah quantity, item, currency, atau kombinasi komponen.
- Paket yang tidak dipilih tidak ikut dalam transaksi.
- Jika owner mengubah paket setelah billboard dipublikasikan, transaksi yang sudah berjalan tetap menggunakan snapshot lama.

### **Transaction method**

Metode transaksi dipilih saat pembuatan billboard.

Pilihan:

- `VENDING_MACHINE`
- `TRADE`

Keduanya berlangsung di world Growtopia.

Aturan:

- Metode wajib dipilih sebelum billboard dipublikasikan.
- Metode tidak dapat diubah selama negosiasi.
- Counter-offer tidak boleh mengganti metode transaksi.
- UI publik dan privat harus menampilkan metode transaksi.
- Instruksi transaksi harus menyesuaikan metode yang dipilih.

### **World configuration**

| Field              | Keterangan                   |
| ------------------ | ---------------------------- |
| `world_name`       | Nama world untuk transaksi.  |
| `world_password`   | Password jika ada.           |
| `world_visibility` | `PUBLIC` atau `HIDDEN`.      |
| `world_note`       | Instruksi tambahan opsional. |

World dan password menggunakan satu pengaturan visibilitas.

#### **PUBLIC**

- Nama world ditampilkan di billboard.
- Password ditampilkan jika world menggunakan password.
- Kredensial dapat dilihat oleh pengguna yang mengakses billboard.

#### **HIDDEN**

- Nama world dan password sama-sama disembunyikan.
- Keduanya baru dikirim secara privat setelah offer diterima.
- Tidak boleh ada informasi kredensial yang bocor pada embed publik, pesan publik, atau log.

World dan password tidak dapat diatur visibilitasnya secara terpisah.

Untuk BUY dan SELL, penerima kredensial adalah pihak yang perlu datang ke world pihak lawan. Jika kedua pihak perlu datang ke world yang sama, sistem harus memberikan informasi kepada pihak yang relevan.

Jika DM gagal, tandai pengiriman gagal dan berikan fallback privat yang aman.

## **7. Billboard publik**

Contoh:

```
          GROWTOPIA BILLBOARD
               SELL LISTING

Owner: @PlayerOne

🟫 Dirt
   Stock: 100
   Price: 5 WL / item

🌱 Dirt Seed
   Stock: 50
   Rate: 2 Seeds / WL

💎 Diamond Lock
   Stock: 10
   Price: Open Offer

Exchange:
- Currency
- Item barter
- Mixed exchange

Alternative Packages: 3

Method: Trade
World: Hidden
Negotiation: Flexible

[Make Offer] [Details]
```

Ketentuan:

- Gunakan embed dan custom emoji Discord jika tersedia.
- Jangan tampilkan password ketika `world_visibility` adalah `HIDDEN`.
- Jika `PUBLIC`, tampilkan nama world dan password jika ada.
- Jika emoji belum tersedia, gunakan fallback nama item atau gambar yang dapat diakses Discord.
- Setiap billboard memiliki ID unik.
- Edit pesan Discord tidak boleh mengubah identitas billboard di database.
- Tampilkan metode transaksi.
- Tampilkan jumlah paket alternatif jika tersedia.
- Jangan menampilkan detail paket yang bersifat privat jika owner memilih membatasi detailnya.

## **8. Offer builder**

### **Make Offer**

Saat tombol ditekan:

1. Validasi billboard masih ACTIVE.
2. Tolak owner yang mencoba merespons billboard sendiri.
3. Periksa transaksi aktif pengguna pada billboard tersebut.
4. Buka alur privat melalui DM atau ephemeral interaction.
5. Tampilkan listing yang masih tersedia.
6. Tampilkan paket alternatif jika tersedia.

DM tidak boleh menjadi satu-satunya jalur input karena pengguna dapat menonaktifkan DM. Gunakan ephemeral interaction sebagai fallback.

### **Pemilihan item**

Counterparty dapat memilih:

- Semua item.
- Sebagian item.
- Salah satu paket alternatif.
- Komposisi penawaran sendiri jika mode FLEXIBLE mengizinkan.

Untuk setiap item, counterparty menentukan quantity.

Contoh:

```
Dirt: 20 dari 100
Dirt Seed: 10 dari 50
Diamond Lock: tidak dipilih
```

### **Mode penawaran**

Sistem harus mendukung empat pola pemilihan:

| Pilihan | Item          | Cara menyusun offer                        |
| ------- | ------------- | ------------------------------------------ |
| 1       | Semua item    | Satu nilai total atau satu paket exchange. |
| 2       | Semua item    | Nilai atau komponen per listing.           |
| 3       | Sebagian item | Satu nilai total atau satu paket exchange. |
| 4       | Sebagian item | Nilai atau komponen per listing.           |

Empat pola tersebut merupakan cara memilih listing dan menyusun penawaran, bukan batasan komposisi exchange.

### **Contoh komposisi offer**

#### **A. Satu item dengan currency**

```
Seller gives:
- 1 Diamond Lock

Buyer gives:
- 100 WL
```

#### **B. Satu item dengan beberapa item**

```
Seller gives:
- 1 Diamond Lock

Buyer gives:
- 10 Dirt
- 5 Grass
```

#### **C. Satu item dengan item dan currency**

```
Seller gives:
- 1 Diamond Lock

Buyer gives:
- 1 Item A
- 50 WL
```

#### **D. Paket dengan satu item**

```
Seller gives:
- 10 Dirt
- 5 Grass
- 2 WL

Buyer gives:
- 1 Diamond Lock
```

#### **E. Paket dengan paket**

```
Seller gives:
- 1 Item A
- 10 Item B
- 20 WL

Buyer gives:
- 2 Item C
- 5 Item D
- 1 DL
```

### **Preview sebelum kirim**

Tampilkan:

- Billboard ID.
- Pihak buyer dan seller.
- Item dan asset type.
- Quantity per item.
- Paket yang dipilih, jika ada.
- Semua komponen `seller_gives`.
- Semua komponen `buyer_gives`.
- Harga acuan jika tersedia.
- Metode transaksi.
- World visibility.
- Negotiation mode.

Pengguna harus menekan tombol konfirmasi sebelum offer dikirim.

## **9. Negosiasi**

### **Offer pertama**

Owner menerima notifikasi privat:

```
           NEW TRADE OFFER

Billboard: #GT-001
From: @PlayerTwo

Exchange:

Seller gives:
- 1 Diamond Lock

Buyer gives:
- 10 Dirt
- 5 Grass
- 20 WL

Method: Trade
World: Hidden

[Accept] [Counter Offer] [Reject] [View Details]
```

Untuk billboard BUY, label buyer/seller dan arah pertukaran harus disesuaikan.

### **Accept**

- Pihak penerima menyetujui offer aktif.
- Sistem mengunci versi offer yang disetujui.
- Status transaksi langsung menjadi `COMPLETED`.
- Bot menyimpan snapshot kesepakatan.
- Bot mengirim ringkasan kepada kedua pihak.
- Bot mengirim informasi world sesuai visibilitas kepada pihak yang perlu datang ke world lawan.
- Negosiasi tidak dapat dilanjutkan setelah offer diterima.

`COMPLETED` berarti kesepakatan diterima di Discord, bukan bukti trade in-game selesai.

Tidak ada konfirmasi kedua atau tombol `Mark Completed` yang diwajibkan oleh sistem.

### **Counter Offer**

Pihak penerima dapat mengubah:

- Komposisi item.
- Quantity item.
- Jumlah currency.
- Jenis currency.
- Kombinasi item dan currency.
- Paket exchange secara keseluruhan.

Counter-offer hanya tersedia pada mode FLEXIBLE.

Setiap counter-offer membuat versi baru dan menonaktifkan tombol versi sebelumnya.

Counter-offer boleh menaikkan atau menurunkan nilai pertukaran.

Metode transaksi tidak dapat diubah melalui counter-offer.

### **Reject, Cancel, Expire**

- **Reject:** penawaran ditolak dan riwayat tetap disimpan.
- **Cancel:** pengirim dapat membatalkan offer sebelum diterima.
- **Expire:** offer kedaluwarsa setelah batas waktu konfigurasi.
- **Billboard ditutup:** transaksi yang belum disetujui mengikuti kebijakan penutupan; transaksi COMPLETED tetap tersimpan.

### **Harga atau komposisi sama**

Jika offer sama dengan ketentuan paket, tandai `MATCHED`.

Tidak perlu meminta penerima memasukkan komposisi yang sama lagi. Penerima dapat Accept atau Reject.

Pada FIRM, hanya Accept/Reject yang tersedia. Pada FLEXIBLE, Counter Offer tetap tersedia jika penerima ingin mengubah komposisi.

## **10. Aturan khusus BUY**

Contoh:

```
Owner mencari:
100 Dirt

Harga acuan:
5 WL / item

Metode:
Trade
```

Artinya owner ingin menerima Dirt dan memberikan kompensasi.

Counterparty yang memiliki Dirt dapat mengajukan:

- 5 WL per Dirt.
- Item lain sebagai barter.
- Item lain ditambah WL.
- Paket item dan currency lainnya.

UI wajib menyebutkan:

- Siapa menyerahkan item.
- Siapa menyerahkan currency.
- Quantity item.
- Komposisi exchange.
- World trade.
- Metode transaksi.

Arah `seller_gives` dan `buyer_gives` harus ditentukan berdasarkan peran aktual, bukan berdasarkan siapa yang membuat billboard.

## **11. Status dan lifecycle**

### **Billboard**

```
DRAFT -> ACTIVE -> PAUSED -> ACTIVE
                  |
                  +-> CLOSED
                  +-> EXPIRED
```

### **Transaction**

```
PENDING
  |
  +-> COUNTERED -> COUNTERED -> ...
  |       |             |
  |       +-> COMPLETED |
  |       +-> REJECTED  |
  |       +-> CANCELLED |
  |       +-> EXPIRED   |
  |
  +-> COMPLETED
  +-> REJECTED
  +-> CANCELLED
  +-> EXPIRED
```

### **Definisi status**

| Status      | Keterangan                                           |
| ----------- | ---------------------------------------------------- |
| `PENDING`   | Offer pertama menunggu respons.                      |
| `COUNTERED` | Offer telah dibalas dengan counter-offer.            |
| `COMPLETED` | Salah satu pihak menerima offer aktif.               |
| `REJECTED`  | Offer ditolak.                                       |
| `CANCELLED` | Offer dibatalkan pengirim atau sesuai aturan sistem. |
| `EXPIRED`   | Offer kedaluwarsa.                                   |

Tidak ada status `TRADE_REPORTED`, `MARK_COMPLETED`, atau `DISPUTED` sebagai bagian wajib dari lifecycle transaksi.

Sistem tidak mengklaim bahwa transaksi in-game sudah selesai.

## **12. Integrasi Growtopia Wiki**

### **Sumber katalog**

Kategori utama:

`https://growtopiawiki.com/w/Category:Item`

Crawler harus mengikuti pagination kategori sampai tidak ada halaman berikutnya. Pola halaman lanjutan menggunakan parameter `pagefrom`.

### **Ekstraksi**

Untuk setiap halaman:

- Ambil nama item.
- Identifikasi sprite yang sesuai.
- Ambil URL CDN.
- Validasi respons gambar.
- Jangan menganggap semua gambar halaman adalah sprite item.

### **Asset type**

Satu halaman dapat menyediakan:

- `item`
- `seed`
- `tree`

Seed dan tree dapat ditampilkan pada halaman item induk tanpa mempunyai halaman Wiki sendiri. Jangan membuat ID sprite dengan menghitung ID dari sprite item; ambil URL yang benar-benar ditemukan.

Contoh URL seed yang telah diamati:

`https://cdn.growtopiawiki.com/sprites/8695.png`

### **Validasi**

- Tolak halaman disambiguasi.
- Tolak namespace kategori, panduan, dan namespace non-item.
- Pastikan struktur halaman sesuai dengan halaman item.
- Pastikan sprite berasal dari representasi yang tepat, bukan gambar dekoratif.
- Halaman dengan gambar saja tidak otomatis dianggap item.

### **Format katalog**

```
{
  "name": "Bountiful White Doll's Eyes",
  "page": "https://growtopiawiki.com/w/Bountiful_White_Doll%27s_Eyes",
  "assets": {
    "item": {
      "sprite_url": "ITEM_SPRITE_URL"
    },
    "seed": {
      "sprite_url": "https://cdn.growtopiawiki.com/sprites/8695.png"
    },
    "tree": {
      "sprite_url": "TREE_SPRITE_URL"
    }
  }
}
```

URL placeholder harus diganti hasil ekstraksi aktual.

### **Custom emoji Discord**

- Download dan validasi sprite.
- Upload ke guild sebagai custom emoji.
- Simpan mapping `(item_id, asset_type) -> emoji_id`.
- Hindari upload duplikat.
- Jika slot emoji habis atau upload gagal, gunakan fallback.
- Validasi ukuran/format sesuai batas Discord yang berlaku.
- Periksa lisensi dan ketentuan penggunaan aset Wiki sebelum redistribusi.

### **Cache dan sinkronisasi**

- Initial sync mengambil seluruh daftar kategori dan memproses halaman.
- Simpan katalog lokal.
- Download sprite secara lazy/on-demand.
- Cache metadata, URL, dan file gambar.
- Sinkronisasi ulang berkala dengan request rate yang wajar.
- Terapkan timeout, retry terbatas, dan penanganan HTTP error.
- Jangan membuat request paralel tanpa batas.

## **13. Struktur database konseptual**

Skema berikut adalah rancangan logis; tipe data dan constraint final mengikuti database proyek.

### `items`

| Kolom        | Keterangan       |
| ------------ | ---------------- |
| `id`         | ID internal      |
| `name`       | Nama item        |
| `wiki_page`  | URL halaman Wiki |
| `created_at` | Waktu dibuat     |
| `updated_at` | Waktu diperbarui |

### `item_assets`

| Kolom            | Keterangan                 |
| ---------------- | -------------------------- |
| `id`             | ID internal                |
| `item_id`        | Relasi item                |
| `asset_type`     | `item`, `seed`, `tree`     |
| `sprite_url`     | URL CDN                    |
| `emoji_id`       | ID emoji Discord, nullable |
| `last_synced_at` | Waktu sinkronisasi         |

Unique: `(item_id, asset_type)`.

### `billboards`

| Kolom                      | Keterangan                  |
| -------------------------- | --------------------------- |
| `id`                       | ID billboard                |
| `owner_id`                 | Discord user ID             |
| `type`                     | `BUY` / `SELL`              |
| `status`                   | Status billboard            |
| `negotiation_mode`         | `FLEXIBLE` / `FIRM`         |
| `transaction_method`       | `VENDING_MACHINE` / `TRADE` |
| `world_name`               | Nama world                  |
| `world_visibility`         | `PUBLIC` / `HIDDEN`         |
| `has_password`             | Boolean                     |
| `world_password_encrypted` | Password terenkripsi        |
| `expires_at`               | Masa berlaku                |
| `revision`                 | Versi billboard             |
| `created_at`, `updated_at` | Timestamp                   |

### `billboard_listings`

| Kolom               | Keterangan                   |
| ------------------- | ---------------------------- |
| `id`                | ID listing                   |
| `billboard_id`      | Relasi billboard             |
| `item_id`           | Relasi item                  |
| `asset_type`        | `item`, `seed`, `tree`       |
| `quantity`          | Stok/jumlah dicari           |
| `pricing_mode`      | `PER_ITEM`, `PER_WL`, `OPEN` |
| `price_amount`      | Nilai harga/rasio            |
| `price_currency`    | WL/DL/BGL untuk PER_ITEM     |
| `reserved_quantity` | Quantity yang direservasi    |

### `alternative_packages`

Menyimpan paket alternatif yang ditawarkan owner.

| Kolom                      | Keterangan          |
| -------------------------- | ------------------- |
| `id`                       | ID paket            |
| `billboard_id`             | Relasi billboard    |
| `name`                     | Nama paket          |
| `description`              | Keterangan opsional |
| `position`                 | Urutan tampilan     |
| `status`                   | Status paket        |
| `created_at`, `updated_at` | Timestamp           |

Setiap paket merupakan satu opsi exchange yang berdiri sendiri.

### `package_components`

Menyimpan komponen pertukaran dari paket alternatif.

| Kolom            | Keterangan                     |
| ---------------- | ------------------------------ |
| `id`             | ID komponen                    |
| `package_id`     | Relasi paket                   |
| `side`           | `SELLER_GIVES` / `BUYER_GIVES` |
| `component_type` | `ITEM` / `CURRENCY`            |
| `item_id`        | ID item, nullable              |
| `asset_type`     | Tipe asset, nullable           |
| `currency`       | WL/DL/BGL, nullable            |
| `quantity`       | Jumlah item atau currency      |

Validasi:

- Jika `component_type = ITEM`, `item_id` dan `quantity` wajib.
- Jika `component_type = CURRENCY`, `currency` dan `quantity` wajib.
- Komponen harus memiliki satu jenis yang valid.
- Quantity harus bilangan bulat positif.

### `transactions`

| Kolom                      | Keterangan                     |
| -------------------------- | ------------------------------ |
| `id`                       | ID transaksi                   |
| `billboard_id`             | Billboard asal                 |
| `owner_id`                 | Owner billboard                |
| `counterparty_id`          | Pengguna yang merespons        |
| `buyer_id`                 | Pihak buyer                    |
| `seller_id`                | Pihak seller                   |
| `selected_package_id`      | Paket yang dipilih, nullable   |
| `transaction_method`       | Snapshot metode transaksi      |
| `status`                   | Status transaksi               |
| `current_offer_id`         | Offer aktif                    |
| `billboard_revision`       | Revision saat transaksi dibuat |
| `expires_at`               | Expiry                         |
| `created_at`, `updated_at` | Timestamp                      |

### `transaction_items`

Menyimpan item dan quantity yang dipilih pada transaksi.

| Kolom             | Keterangan               |
| ----------------- | ------------------------ |
| `id`              | ID                       |
| `transaction_id`  | Relasi transaksi         |
| `listing_id`      | Listing asal             |
| `item_id`         | Item                     |
| `asset_type`      | Tipe aset                |
| `quantity`        | Quantity yang diminta    |
| `agreed_quantity` | Quantity yang disepakati |

### `offers`

| Kolom                 | Keterangan                               |
| --------------------- | ---------------------------------------- |
| `id`                  | ID offer                                 |
| `transaction_id`      | Relasi transaksi                         |
| `version`             | Nomor versi                              |
| `created_by`          | Pembuat offer                            |
| `selected_package_id` | Paket yang menjadi dasar offer, nullable |
| `status`              | Status offer                             |
| `created_at`          | Waktu dibuat                             |
| `responded_at`        | Waktu direspons                          |

Setiap offer memiliki satu versi exchange lengkap.

### `offer_components`

Menggantikan ketergantungan `offer_items` lama pada harga per item saja.

| Kolom            | Keterangan                     |
| ---------------- | ------------------------------ |
| `id`             | ID komponen                    |
| `offer_id`       | Relasi offer                   |
| `side`           | `SELLER_GIVES` / `BUYER_GIVES` |
| `component_type` | `ITEM` / `CURRENCY`            |
| `item_id`        | ID item, nullable              |
| `asset_type`     | Tipe asset, nullable           |
| `currency`       | WL/DL/BGL, nullable            |
| `quantity`       | Jumlah item atau currency      |

Dengan struktur ini, setiap offer dapat menyimpan:

- Satu item melawan satu item.
- Satu item melawan banyak item.
- Banyak item melawan satu item.
- Banyak item melawan banyak item.
- Currency melawan item.
- Item dan currency melawan item dan currency.

Tidak diperlukan tabel khusus untuk setiap kombinasi barter.

### `transaction_events`

Append-only audit trail untuk:

- Billboard dibuat/diperbarui/ditutup.
- Paket alternatif dibuat/diperbarui/dipilih.
- Offer dibuat/dikirim.
- Counter-offer dibuat.
- Offer diterima/ditolak.
- Transaksi dibatalkan/kedaluwarsa.
- Stok direservasi/dilepas.
- Kredensial world dikirim/gagal dikirim.
- Transaksi ditandai COMPLETED.

## **14. Keamanan dan validasi**

- Enkripsi password world saat disimpan.
- Jangan tulis password ke log aplikasi.
- Jika visibilitas HIDDEN, jangan tampilkan nama world atau password pada pesan publik.
- Jika visibilitas PUBLIC, keduanya boleh ditampilkan.
- World dan password harus selalu mengikuti satu pengaturan visibilitas.
- Batasi akses kredensial hanya kepada pihak transaksi yang berwenang.
- Validasi semua input di backend.
- Periksa kepemilikan billboard sebelum edit/close.
- Owner tidak boleh merespons billboard sendiri.
- Cegah interaksi ganda dengan status dan versi offer.
- Gunakan transaksi database untuk status, stok, dan reservasi.
- Terapkan rate limit untuk billboard, offer, dan counter-offer.
- Gunakan Discord user ID, bukan username.
- Tombol dari offer lama harus ditolak.
- Validasi seluruh komponen exchange.
- Tolak quantity atau amount nol dan negatif.
- Tolak item yang tidak ada di katalog.
- Tolak currency selain WL, DL, atau BGL.
- Validasi agar komponen barter tidak melebihi stok yang tersedia.
- `COMPLETED` berarti kesepakatan diterima di Discord, bukan bukti trade selesai.

## **15. Discord UI**

| Komponen           | Fungsi                                |
| ------------------ | ------------------------------------- |
| Slash command      | Membuat/mengelola billboard           |
| Embed              | Tampilan billboard dan transaksi      |
| String Select Menu | Memilih item, paket, dan mode         |
| Button             | Accept, Counter Offer, Reject, Cancel |
| Modal              | Input harga, quantity, world, catatan |
| Ephemeral response | Interaksi privat                      |
| DM                 | Notifikasi dan ringkasan              |

Batasan implementasi:

- Daftar item panjang harus memakai pagination atau autocomplete.
- Jangan masukkan seluruh katalog ke satu select menu/modal.
- Gunakan alur interaksi bertahap.
- Custom ID komponen harus mengidentifikasi konteks dan versi.
- Tangani DM gagal dan interaction expired.
- Database adalah sumber kebenaran; jangan hanya menyimpan state di pesan Discord.
- Offer builder harus mendukung penambahan dan penghapusan beberapa komponen exchange.
- Paket alternatif harus ditampilkan sebagai pilihan, bukan digabungkan.
- UI harus membedakan sisi `SELLER_GIVES` dan `BUYER_GIVES`.
- UI harus selalu menampilkan metode transaksi yang sudah ditetapkan.

## **16. Commands**

| Command                  | Fungsi                                            |
| ------------------------ | ------------------------------------------------- |
| `/gt-billboard`          | Membuat billboard                                 |
| `/gt-billboard edit`     | Mengedit billboard sendiri                        |
| `/gt-billboard close`    | Menutup billboard                                 |
| `/gt-billboard pause`    | Menjeda billboard                                 |
| `/gt-billboard resume`   | Mengaktifkan kembali                              |
| `/gt-billboard view`     | Melihat detail                                    |
| `/gt-billboard my`       | Melihat billboard sendiri                         |
| `/gt-transaction view`   | Melihat transaksi                                 |
| `/gt-transaction cancel` | Membatalkan transaksi yang masih dapat dibatalkan |

Nama subcommand dapat disesuaikan dengan konvensi proyek.

## **17. Perubahan billboard dan snapshot**

- Owner dapat mengedit billboard aktif.
- Edit listing tidak boleh mengubah offer yang sudah dikirim secara diam-diam.
- Transaksi menyimpan snapshot item, quantity, harga, paket, metode transaksi, dan revision.
- Perubahan harga/stok listing tidak mengubah transaksi yang sudah berjalan.
- Kesepakatan yang sudah COMPLETED tetap memakai snapshot yang disetujui.
- Perubahan world/password setelah COMPLETED tidak mengubah kredensial yang sudah dikirim untuk kesepakatan tersebut.
- Perubahan metode transaksi hanya berlaku untuk billboard baru atau revisi yang belum memiliki transaksi aktif sesuai kebijakan sistem.
- Penutupan billboard tidak menghapus riwayat transaksi.

## **18. Error handling**

| Kondisi                       | Respons                               |
| ----------------------------- | ------------------------------------- |
| Item tidak ditemukan          | Minta pilih item valid                |
| Sprite tidak tersedia         | Fallback tanpa emoji                  |
| Billboard ditutup             | Tolak offer baru                      |
| Stok tidak cukup              | Minta kurangi quantity                |
| Harga tidak valid             | Jangan kirim offer                    |
| Komponen exchange tidak valid | Minta perbaiki komposisi              |
| Paket tidak tersedia          | Minta pilih paket lain                |
| Metode transaksi tidak valid  | Tolak publikasi                       |
| DM gagal                      | Beri fallback ephemeral               |
| Offer expired                 | Nonaktifkan aksi                      |
| Tombol versi lama             | Tolak sebagai stale interaction       |
| Owner mengubah listing        | Pertahankan snapshot transaksi        |
| Upload emoji gagal            | Gunakan fallback                      |
| Wiki/CDN down                 | Gunakan cache katalog                 |
| World/password tidak tersedia | Beri tahu pihak terkait secara privat |

## **19. Tahapan implementasi**

### **Phase 1 — Wiki Catalog**

- Crawl `Category:Item` dan pagination.
- Parse halaman item.
- Ekstrak nama dan sprite.
- Kenali asset `item`, `seed`, `tree`.
- Validasi halaman non-item.
- Simpan katalog lokal dan cache sprite.

**Selesai jika:** pencarian katalog menghasilkan nama dan sprite benar tanpa fetch Wiki pada setiap penggunaan.

### **Phase 2 — Billboard**

- `/gt-billboard`.
- BUY/SELL.
- Multi-item.
- Quantity.
- `PER_ITEM`, `PER_WL`, `OPEN`.
- Alternative packages.
- World configuration.
- Public/Hidden visibility.
- Transaction method: Vending Machine/Trade.
- Flexible/Firm.
- Publish, edit, pause, close.

**Selesai jika:** satu billboard dapat memuat beberapa listing, beberapa paket alternatif, dan metode transaksi yang tetap.

### **Phase 3 — Exchange Engine & Offer Builder**

- Model `seller_gives` dan `buyer_gives`.
- Komponen ITEM dan CURRENCY.
- Make Offer.
- Pilih semua/sebagian listing.
- Pilih paket alternatif.
- Quantity per item.
- Komposisi barter campuran.
- Kalkulasi currency.
- Preview exchange.
- Konfirmasi sebelum kirim.

**Selesai jika:** sistem dapat membuat dan menyimpan pertukaran satu item, banyak item, currency, dan kombinasi keduanya.

### **Phase 4 — Negotiation**

- Notifikasi privat.
- Accept, Counter Offer, Reject.
- Cancel, Expire.
- Versioning dan history.
- Counter-offer komposisi exchange.
- Proteksi interaksi ganda.

**Selesai jika:** negosiasi beberapa putaran berjalan tanpa menerima aksi dari offer lama dan dapat mengubah komposisi exchange dengan benar.

### **Phase 5 — Agreement & World Handoff**

- Kunci snapshot kesepakatan.
- Reservasi stok.
- Tandai COMPLETED setelah Accept.
- Kirim ringkasan kesepakatan.
- Kirim world secara privat jika HIDDEN.
- Tampilkan kredensial pada billboard jika PUBLIC.
- Enkripsi dan penanganan password.
- Tangani DM gagal.
- Lepas reservasi saat transaksi batal/expired.

**Selesai jika:** setelah Accept, transaksi langsung berstatus COMPLETED dan kedua pihak menerima ringkasan kesepakatan. Pihak yang perlu datang ke world memperoleh informasi world sesuai pengaturan visibilitas.

### **Phase 6 — Hardening**

- Audit keamanan.
- Uji race condition dan transaksi bersamaan.
- Uji batas komponen Discord.
- Uji kegagalan Wiki/CDN.
- Uji recovery database.
- Uji validasi komposisi barter.
- Uji alternatif paket.
- Dokumentasi.

## **20. Acceptance criteria**

1. Pengguna dapat membuat billboard BUY dan SELL.
2. Billboard mendukung banyak listing.
3. Setiap listing dapat memakai `PER_ITEM`, `PER_WL`, atau `OPEN` secara independen.
4. Setiap listing memiliki quantity.
5. Katalog menampilkan nama dan sprite.
6. Sistem membedakan sprite item, seed, dan tree.
7. Sistem mendukung pembayaran currency, barter item, dan kombinasi keduanya.
8. Sistem mendukung pertukaran satu item dengan beberapa item.
9. Sistem mendukung pertukaran beberapa item dengan satu item.
10. Sistem mendukung pertukaran paket dengan paket.
11. Sistem mendukung komponen item dan currency dalam satu exchange.
12. Owner dapat menyediakan beberapa paket alternatif.
13. Counterparty hanya memilih satu paket alternatif untuk satu transaksi.
14. Counterparty dapat memilih semua atau sebagian listing.
15. Counterparty dapat menentukan quantity per item.
16. Offer dapat berisi satu atau beberapa komponen di kedua sisi pertukaran.
17. Owner dapat accept, reject, atau counter-offer sesuai mode.
18. Flexible mengizinkan counter-offer yang mengubah harga maupun komposisi.
19. Firm tidak mengizinkan counter-offer.
20. Offer yang sama dengan paket acuan tidak memerlukan input ulang.
21. Offer dan counter-offer memiliki riwayat versi.
22. Offer lama tidak dapat diterima setelah digantikan.
23. Stok tidak dapat disepakati melebihi jumlah tersedia.
24. Metode transaksi wajib memilih Vending Machine atau Trade.
25. Metode transaksi tidak dapat berubah selama negosiasi.
26. Vending Machine dan Trade sama-sama menggunakan world sebagai lokasi transaksi.
27. World dan password memiliki pengaturan visibilitas bersama.
28. Jika PUBLIC, world dan password boleh terlihat pada billboard.
29. Jika HIDDEN, world dan password baru dibagikan setelah offer diterima.
30. Setelah Accept, status transaksi langsung menjadi COMPLETED.
31. Tidak diperlukan konfirmasi penyelesaian kedua.
32. Setelah persetujuan, bot mengirim ringkasan kepada kedua pihak.
33. Pihak yang perlu datang ke world menerima informasi world.
34. Riwayat tetap ada setelah billboard ditutup.
35. Kegagalan DM, Wiki, CDN, atau upload emoji tidak merusak transaksi.

## **21. Keputusan yang masih perlu dikunci**

Keputusan berikut belum ditentukan secara eksplisit dan tidak boleh diasumsikan saat implementasi:

1. **Makna PER_WL:** dokumen ini memakai `jumlah item per 1 WL` (contoh `2 Dirt/WL`). Pastikan sesuai maksud fitur.
2. **Quantity:** apakah wajib untuk semua listing, termasuk item yang dicari pada BUY. rekomendasi: jika tidak di isiny maka pakai default 1, dan ada var khusus bernama tons artinya ada banyak dan tidak ingin menyebutkan
3. **Partial stock:** apakah satu listing dapat dipenuhi oleh beberapa transaksi sampai stok habis. jika item dibeli sebagian dan berhasil terjual, maka item tersebut dihapus dari list pada billboard.
4. **Reservasi:** berapa lama stok ditahan setelah offer diterima. tidak ditahan, dan dikurangi ketika sampai accept.
5. **Alternative packages:** apakah paket alternatif hanya dibuat owner atau buyer juga boleh menyimpan beberapa opsi counter-offer sekaligus. kita buang saja fitur packages ini.
6. **FIRM + OPEN:** tetap tidak valid karena OPEN tidak memiliki ketentuan tetap yang bisa langsung diterima. 
7. **World handoff:** pihak mana yang menerima kredensial untuk setiap jenis billboard dan metode transaksi. buyer ketika kedua belah pihak sudah accept
8. **Vending Machine:** apakah perlu menyimpan koordinat/posisi vending atau cukup nama world dan instruksi. tidak, tetapi ada sistem note atau catatan baik di billboard atau saat tawar menawar
9. **Public credentials:** apakah billboard yang menampilkan password harus memberikan peringatan bahwa kredensial dapat dilihat semua orang yang mengakses billboard. tidak, karena passworld hanya lapisan keamanan ringan untuk mencegah orng yang tidak reservasi untuk membeli di world dan passworld hanya ada pada vending metode
10. **Partial transaction:** setelah sebagian stok disepakati, apakah billboard tetap ACTIVE dengan sisa stok atau otomatis ditutup setelah stok habis. ditutup saat habis semua

## **22. Prinsip desain**

- Billboard adalah iklan; transaction adalah negosiasi.
- Satu billboard dapat memiliki banyak listing.
- Mode harga adalah properti setiap listing, bukan pengaturan global.
- `PER_ITEM`, `PER_WL`, dan `OPEN` memiliki arti berbeda.
- Offer tidak dibatasi menjadi pembayaran currency.
- Satu exchange selalu terdiri dari sisi `SELLER_GIVES` dan `BUYER_GIVES`.
- Setiap sisi dapat berisi banyak item dan currency.
- Alternative packages adalah pilihan yang saling terpisah; buyer memilih salah satu.
- BUY/SELL menentukan peran transaksi.
- Metode transaksi hanya Vending Machine atau Trade dan keduanya berlangsung di world.
- Metode transaksi tetap setelah billboard dipublikasikan.
- World dan password selalu menggunakan pengaturan visibilitas yang sama.
- Accept langsung menjadikan transaksi COMPLETED di sisi sistem.
- COMPLETED adalah status persetujuan Discord, bukan bukti trade in-game selesai.
- Transaksi memakai snapshot agar edit billboard tidak mengubah kesepakatan lama.
- Bot mengelola komunikasi, bukan menjamin pertukaran item in-game.
- Katalog Wiki dan sprite di-cache.

**Versi revisi: v1.1.** Seluruh keputusan yang sudah kamu tetapkan sudah dimasukkan ke dalam rancangan di atas. Bagian 21 hanya menyisakan hal-hal yang memang belum kamu putuskan.