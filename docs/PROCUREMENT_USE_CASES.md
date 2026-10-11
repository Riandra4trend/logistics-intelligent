# Use Case: Procurement & Replenishment Cerdas

Dokumen ini mengusulkan use case untuk memperkuat modul network (PRD bagian I–L) di tiga hal:

1. **Demand berbobot**: kebutuhan harian gudang/merchant punya bobot sendiri, misalnya Sabtu–Minggu lebih
   tinggi, Desember (Nataru) dan Lebaran jauh lebih tinggi. Bobot ini dihitung dengan rumus statistik dari data
   historis.
2. **Auto-notify ke gudang pusat**: kalau sisa stok di gudang/merchant diperkirakan tidak cukup sampai kiriman
   berikutnya, sistem langsung membuat permintaan kirim ke gudang pusat.
3. **Pemilihan gudang pengirim**: untuk merchant A, B, C, sistem menentukan gudang mana yang paling efisien
   mengirim, berdasarkan jarak jalan, stok yang tersedia dan kapasitas gudang.

Istilah: **merchant** = lokasi tujuan (`Site.kind` = `store` atau `dark_store`). **Gudang** = lokasi sumber
(`dc`, `central_warehouse`, `cross_dock`). **Gudang pusat** = `central_warehouse`, atau DC regional kalau jaringan
klien tidak punya gudang pusat terpisah.

> **Status:** UC-01 sampai UC-07 dan KPI §6 sudah diimplementasikan. Ringkasan, perbedaan dari usulan, dan jawaban
> default untuk pertanyaan terbuka ada di [§9](#9-status-implementasi). Bagian 1 di bawah menggambarkan kondisi
> *sebelum* implementasi.

---

## 1. Kondisi sistem sekarang & gap

| Area | Sudah ada | Gap | Lokasi kode |
| --- | --- | --- | --- |
| Pola harian (Sabtu/Minggu) | LightGBM memakai rata-rata hari yang sama 4 minggu terakhir (`dow`), jadi efek akhir pekan sudah tertangkap | Bobot tidak terlihat oleh user, sehingga tidak bisa dijelaskan "kenapa Sabtu dikirim lebih banyak" | `services/network/forecast.py` `_features` |
| Musim bulanan (Desember) | Tidak ada | History hanya **112 hari** (`HISTORY_DAYS`), jadi model tidak pernah melihat Desember tahun lalu | `forecast.py:25` |
| Event (Lebaran, Nataru) | Flag kalender `lebaran`, `public_holiday`, `school_holiday` | (a) Kalau 112 hari terakhir tidak mengandung Lebaran, fitur `lebaran` selalu 0 saat training, jadi LightGBM tidak bisa belajar efeknya. (b) Fallback memakai pengali statis: Natal (`public_holiday`) **×0,90** dan libur sekolah Desember **×0,95**, artinya forecast Desember justru **turun**. (c) Flag Lebaran menggabungkan H-7 sampai H+3 menjadi satu, padahal sebelum Lebaran demand naik dan sesudahnya turun. (d) Belum ada Nataru (pra-Natal sampai Tahun Baru), Idul Adha, Imlek, cuti bersama. | `forecast.py:28`, `calendar_id.py` |
| Efek per region | Pengali sama untuk semua region | Saat Lebaran, demand di Jakarta turun (orang mudik) sementara di Bandung/Jateng naik. Saat Nataru, Bandung naik karena wisatawan. | `calendar_id.py` |
| Monitor stok habis | Filter `below_cover_days` di API inventory | Memakai **rata-rata datar 28 hari**, tidak melihat lonjakan di depan. Tidak ada job periodik dan tidak ada notifikasi otomatis. | `inventory.py` `avg_daily_demand`, `services/scheduler.py` |
| Replenishment | Rencana harian (forecast + safety stock − stok), rute truk, approval | Hanya dibuat saat dipanggil `POST /replenishment/plans`, untuk merchant yang hari itu jadwal kirimnya. Tidak ada kiriman darurat di luar jadwal. | `replenishment.py` |
| Pilih gudang sumber | `StoreAssignment` statis, atau gudang terdekat menurut haversine | Tidak melihat stok di gudang lain. Kalau gudang asal kurang, stok **dijatah** (rationing), padahal DC lain mungkin punya. | `replenishment.py` `_source_for` |
| Transfer antar lokasi | `suggest_transfers` (store↔store, dark↔dark) | Memakai rata-rata 28 hari, maksimal 30 km garis lurus, tidak ada DC↔DC, dan dipicu manual | `planning.py` `suggest_transfers` |
| Procurement ke supplier | `Site.kind = "supplier"` | Belum ada model PO, lead time supplier atau MOQ (lihat catatan LG-FR-96 di README) | — |
| Alert | Engine alert + dedup | `Alert.depot_id` wajib diisi, padahal site network bukan depot | `models/tracking.py:117` |

---

## 2. Fondasi statistik: demand berbobot

### 2.1 Rumus forecast

Demand harian merchant *j* untuk SKU *s* di tanggal *t* dipecah menjadi level dasar dikali bobot (dekomposisi
multiplikatif, keluarga Holt-Winters):

```
μ_t = L × w_hari(t) × w_bulan(t) × Π_e w_event(e, offset_t) × w_gajian(t) × uplift_promo(t)
```

| Komponen | Arti | Contoh |
| --- | --- | --- |
| `L` | Level dasar: rata-rata harian setelah semua bobot dihilangkan | 20 unit/hari |
| `w_hari` | Bobot hari dalam minggu, jumlah 7 bobot = 7 | Sabtu 1,30, Minggu 1,20, Selasa 0,85 |
| `w_bulan` | Bobot bulan, jumlah 12 bobot = 12 | Desember 1,15 |
| `w_event(e, k)` | Bobot event *e* pada hari ke-*k* relatif terhadap tanggal event (H-14 … H+7) | Lebaran H-3 = 1,6, H+1 = 0,5 |
| `w_gajian` | Tanggal 25 sampai tanggal 2 | 1,10 |
| `uplift_promo` | Dari tabel `promotions` (sudah ada) | 1,3 |

Event yang tanggalnya bergeser setiap tahun (Lebaran, Idul Adha, Imlek) **harus** diukur relatif terhadap tanggal
event (`offset = tanggal − tanggal_event`), bukan per bulan. Lebaran maju sekitar 11 hari setiap tahun, jadi
"bobot Maret" tahun lalu tidak berlaku untuk tahun ini.

### 2.2 Cara menghitung bobot dari data historis

Gunakan data minimal 1 tahun, idealnya 2–3 tahun, untuk bobot bulan dan event. Bobot hari cukup dari 8–12 minggu.

```
Langkah 1. Bersihkan data
   - Buang hari stock-out (sudah ditandai SalesHistory.stockout; sales_matrix sudah menjadikannya NaN).
   - Pisahkan hari promo (efeknya dihitung lewat uplift_promo).

Langkah 2. Baseline tanpa efek hari
   base_t = rata-rata bergerak terpusat 7 hari (CMA-7) dari y_t

Langkah 3. Bobot hari (dari hari-hari non-event)
   w_hari(d) = median{ y_t / base_t : weekday(t) = d }
   lalu normalisasi agar Σ_d w_hari(d) = 7

Langkah 4. Bobot bulan (dari hari-hari non-event, agar efek Nataru tidak terhitung dua kali)
   z_t = y_t / w_hari(t)                                  ← sudah tanpa efek hari
   w_bulan(m) = rata-rata_tahun[ mean(z di bulan m) / mean(z setahun) ]
   lalu normalisasi agar Σ_m w_bulan(m) = 12

Langkah 5. Bobot event per offset
   ŷ_t = L_t × w_hari(t) × w_bulan(t)                    ← forecast tanpa event
   w_event(e, k) = median_tahun[ y_{tgl_e + k} / ŷ_{tgl_e + k} ],  k ∈ [−14, +7]

Langkah 6. Shrinkage (karena event hanya terjadi sekali setahun)
   w* = 1 + n / (n + k0) × (ŵ − 1)        n = jumlah kejadian, k0 ≈ 2–3
   Contoh: ŵ = 1,60 dari 2 tahun data, k0 = 2  →  w* = 1 + 2/4 × 0,60 = 1,30

Langkah 7. Level dasar (exponential smoothing)
   L_t = α × y_t / (w_hari × w_bulan × w_event × …) + (1 − α) × L_{t−1},   α ≈ 0,1–0,3
```

**Pooling hierarki.** Bobot per merchant × SKU terlalu bising (satu SKU di satu toko bisa terjual 3 unit per
hari). Hitung bobot di level **kategori × region**, lalu terapkan ke level `L` masing-masing merchant × SKU. Bobot
per merchant dipakai hanya kalau datanya cukup, digabung dengan shrinkage seperti langkah 6.

### 2.3 Ketidakpastian

Stok habis atau tidak ditentukan oleh sebaran demand, bukan hanya rata-ratanya.

```
σ_t   = CV × μ_t        CV dari residual historis (y/μ − 1) per kategori,
                         atau dari LightGBM: σ_t ≈ (q90 − q10) / 2,563  (sudah dipakai di replenishment.py)
μ_T   = Σ_{t∈T} μ_t     total demand selama periode T
σ_T   = √( Σ_{t∈T} σ_t² )     hari dianggap independen; jangan pakai √T × σ karena μ_t berbeda tiap hari
```

Untuk barang lambat (μ_t kurang dari sekitar 5 unit/hari), distribusi Normal tidak akurat. Pakai Poisson, atau
Negative Binomial kalau varians lebih besar dari mean (`scipy.stats.nbinom`).

Kalau lead time pengiriman juga tidak pasti (rata-rata `LT`, simpangan `σ_LT` hari):
`σ² = Σ σ_t² + μ_harian² × σ_LT²`.

### 2.4 Hubungan dengan LightGBM yang sudah ada

LightGBM tetap menjadi model utama. Bobot statistik dipakai untuk tiga hal:

1. **Target yang disesuaikan event**: LightGBM dilatih pada `y_t / w_event(t)`, lalu prediksinya dikalikan
   `w_event` tanggal target. Dengan begitu efek Lebaran dan Nataru dipelajari dari data multi-tahun, walaupun
   jendela training LightGBM tetap 112 hari (murah untuk 5.000 toko × 30 SKU).
2. **Fallback** `_seasonal` memakai bobot hasil belajar, menggantikan `CAL_MULT` yang statis.
3. **Penjelasan**: notifikasi bisa menulis *"Sabtu ×1,30, Desember ×1,15, pra-Natal ×1,20"*, sehingga
   gudang pusat paham kenapa sistem meminta kiriman.

---

## 3. Alur keseluruhan

```mermaid
flowchart LR
  INV[Snapshot stok WMS/POS] --> RISK[UC-02 Hitung risiko stok habis]
  FC[UC-01 Forecast berbobot] --> RISK
  RISK -->|P ≥ 50%| REQ[UC-03 Permintaan kirim darurat]
  RISK -->|20–50%| TOPUP[Tambah qty di rencana reguler berikutnya]
  REQ --> SRC[UC-04 Pilih gudang pengirim]
  SRC -->|ada gudang yang sempat| TRIP[Rute truk: plan_trips yang sudah ada]
  SRC -->|tidak ada yang sempat| XFER[UC-05 Transfer dari merchant/gudang terdekat]
  TRIP --> NOTIF[Notifikasi gudang pusat + merchant]
  FC --> PRE[UC-06 Pre-build stok sebelum musim puncak]
  FC --> PO[UC-07 Purchase Order ke supplier]
```

---

## 4. Use case

### UC-01 — Bobot musiman & kalender event

| | |
| --- | --- |
| **Aktor** | Demand planner, sistem (job mingguan) |
| **Trigger** | Job mingguan (Minggu malam), atau planner mengubah kalender event |
| **Prasyarat** | `SalesHistory` minimal 1 tahun untuk bobot bulan/event; kalender event tahun berjalan sudah diisi |

**Alur utama**
1. Sistem menghitung `w_hari`, `w_bulan` dan `w_event(e, k)` per kategori × region (langkah 1–7 di §2.2).
2. Sistem menyimpan bobot beserta jumlah observasi `n` dan nilai sebelum shrinkage, supaya bisa diaudit.
3. Planner melihat kurva bobot per event (H-14 … H+7) dan bisa meng-override per region, misalnya "Lebaran di
   Bandung naik 40%".
4. Forecast harian memakai bobot terbaru (§2.4).

**Alur alternatif**
- Data kurang dari 1 tahun: pakai bobot default per event dari tabel (lihat di bawah), ditandai `source = default`.
- Event baru (misalnya promo 12.12 baru diikuti tahun ini): planner mengisi uplift manual, lalu sistem
  mengoreksinya setelah event selesai.

**Kalender event yang perlu ditambah** (`calendar_id.py`)

| Event | Jendela | Arah umum (perlu diverifikasi dengan data) |
| --- | --- | --- |
| `lebaran_pre` | H-14 … H-1 | Naik tajam (sembako, minuman, kue) |
| `lebaran_day` | H … H+2 | Turun (toko tutup, orang bersilaturahmi) |
| `lebaran_post` | H+3 … H+7 | Pulih bertahap |
| `nataru` | ±18 Des … 1 Jan | Naik, terutama di kota wisata (Bandung) |
| `christmas_eve`, `new_year_eve` | 24 Des, 31 Des | Puncak harian |
| `idul_adha` | H-3 … H | Naik untuk kategori tertentu |
| `imlek` | H-7 … H | Naik di region tertentu |
| `cuti_bersama` | Sesuai SKB pemerintah | Seperti libur panjang |

**Perbaikan langsung (tanpa menunggu data multi-tahun)**: jangan pakai `public_holiday = 0,90` untuk 25 Desember
dan `school_holiday = 0,95` untuk libur Desember. Ganti dengan event `nataru`, dan isi default > 1 sampai data
menunjukkan sebaliknya.

**Kriteria terima**
- Backtest pada Desember dan Lebaran tahun lalu: WAPE dan bias forecast pada jendela event lebih baik dari model
  sekarang. Bias (kurang forecast) di jendela event harus mendekati 0.
- Setiap forecast bisa menampilkan rincian bobot yang dipakai.

---

### UC-02 — Monitor risiko stok habis per merchant × SKU

| | |
| --- | --- |
| **Aktor** | Sistem (scheduler), kepala toko/merchant, planner gudang pusat |
| **Trigger** | (a) Snapshot stok baru masuk lewat `POST /network/inventory`, (b) periodik setiap 30–60 menit, (c) forecast diperbarui |
| **Prasyarat** | Forecast harian (UC-01) dan jadwal kirim (`DeliverySchedule`) tersedia |

**Rumus**

```
A       = on_hand + in_transit yang tiba sebelum T − reserved          (stok yang bisa dijual)
T       = hari-hari dari sekarang sampai kiriman reguler berikutnya tiba
μ_T     = Σ μ_t ,   σ_T = √(Σ σ_t²)

P(habis sebelum T)   = 1 − Φ( (A − μ_T) / σ_T )
Perkiraan hari habis = hari pertama t di mana A − Σ_{≤t} μ < 0
Perkiraan kekurangan = σ_T × [ φ(k) − k × (1 − Φ(k)) ],   k = (A − μ_T)/σ_T   (fungsi loss Normal)
Nilai lost sales     = perkiraan kekurangan × margin per unit
```

**Aturan severity** (ambang bisa diatur per kelas ABC SKU)

| Level | Kondisi | Tindakan |
| --- | --- | --- |
| `CRITICAL` | P ≥ 50%, **atau** perkiraan hari habis lebih awal dari lead time kirim reguler | UC-03: permintaan kirim darurat |
| `WARNING` | 20% ≤ P < 50% | Qty ditambahkan ke rencana reguler berikutnya, notifikasi informasi |
| `OK` | P < 20% | — |

**Alur utama**
1. Ambil stok, forecast μ_t dan σ_t, serta jadwal kirim berikutnya untuk setiap merchant × SKU.
2. Hitung P, hari habis, perkiraan kekurangan dan nilai lost sales.
3. Simpan ke tabel risiko, lalu buka atau perbarui alert dengan kunci `stockout_risk:{site}:{sku}` (dedup).
4. Tampilkan antrean risiko di dashboard network, diurutkan menurut nilai lost sales.

**Alur alternatif**
- **Stok basi** (`is_stale`, misalnya snapshot toko lebih dari batas): jangan pesan otomatis. Buat alert
  `stock_data_stale` dan minta merchant konfirmasi stok fisik.
- **Hysteresis**: alert baru ditutup kalau P turun di bawah ambang − 5 poin persen, supaya tidak muncul dan hilang
  berulang kali.

**Contoh perhitungan: Merchant A, mi instan (1 karton = 24 pcs)**

Snapshot Kamis 17 Des 2026 malam: stok A = **75 pcs**. Kiriman reguler berikutnya tiba Senin 21 Des pagi, jadi
T = Jumat, Sabtu, Minggu. Level dasar L = 20 pcs/hari, Desember ×1,15, pra-Natal (18–24 Des) ×1,20, CV = 0,25.

| Hari | w_hari | μ_t = 20 × w_hari × 1,15 × 1,20 | σ_t = 0,25 × μ_t | Sisa stok (perkiraan) |
| --- | --- | --- | --- | --- |
| Jum 18 Des | 1,00 | 27,6 | 6,9 | 47,4 |
| Sab 19 Des | 1,30 | 35,9 | 9,0 | 11,5 |
| Min 20 Des | 1,20 | 33,1 | 8,3 | **−21,6 → habis hari Minggu** |
| **Total** | | **μ_T = 96,6** | **σ_T = 14,0** | |

```
P(habis sebelum Senin) = 1 − Φ((75 − 96,6) / 14,0) = 1 − Φ(−1,54) = 93,8%      → CRITICAL
P(habis sebelum Minggu) = 15,4%
Perkiraan kekurangan   = 14,0 × 1,567 ≈ 22 pcs
```

Bandingkan dengan perhitungan sekarang (rata-rata datar 28 hari ≈ 19 pcs/hari): days of cover = 75 / 19 =
**3,9 hari**, terlihat aman. Tidak ada alert, dan toko kosong hari Minggu, tepat di akhir pekan sebelum Natal.

---

### UC-03 — Auto-notify & permintaan kirim darurat ke gudang pusat

| | |
| --- | --- |
| **Aktor** | Sistem, planner gudang pusat (approver), merchant (penerima) |
| **Trigger** | UC-02 menghasilkan risiko `CRITICAL` |
| **Prasyarat** | Tidak ada permintaan terbuka untuk merchant × SKU yang sama |

**Rumus jumlah kiriman** (order-up-to, service level 95% → z = 1,645)

```
T'  = dari perkiraan kiriman darurat tiba sampai kiriman reguler berikutnya tiba
Q   = μ_T' + z × σ_T' − A
Q   = bulatkan ke atas ke kelipatan case_pack, dibatasi (shelf_capacity − on_hand − in_transit)
```

Contoh Merchant A (kiriman darurat tiba Jumat pagi, jadi T' = T):
`Q = 96,6 + 1,645 × 14,0 − 75 = 44,7 pcs → 2 karton = 48 pcs`. Setelah kiriman ini, P(habis) turun dari 93,8%
menjadi **3%**.

**Alur utama**
1. Sistem membuat `ReplenishmentRequest` (status `requested`, `urgency = critical`) berisi Q, alasan, rincian
   bobot dan batas waktu (`needed_by` = perkiraan jam habis − buffer).
2. UC-04 memilih gudang pengirim.
3. **Auto-approve** kalau nilai ≤ batas (misalnya Rp 5 juta per permintaan) dan SKU tidak sedang dikontrol
   alokasinya. Kalau tidak memenuhi, status `pending_approval`.
4. Notifikasi ke gudang pusat lewat tiga jalur: alert di control tower, event WebSocket
   `replenishment_request.created`, dan WhatsApp/email ke PIC gudang (template baru di `notifications.py`).
   Contoh isi:
   > *Merchant A, mi instan: stok 75 pcs, diperkirakan habis Minggu 20 Des (peluang 94%). Sabtu ×1,30,
   > Desember ×1,15, pra-Natal ×1,20. Usul kirim 2 karton dari DC Gedebage sebelum Jumat 10:00.*
5. **Batching**: permintaan darurat dikumpulkan per gudang setiap cut-off (misalnya tiap 2 jam), lalu dirutekan
   bersama dengan `plan_trips` (sudah ada). Satu truk untuk beberapa merchant, bukan satu truk per alert.
6. Setelah disetujui: stok sumber di-reserve dan `in_transit` merchant ditambah (sama seperti `approve()` di
   `replenishment.py`), lalu alert UC-02 tertutup sendiri karena A naik.

**Alur alternatif**
- Tidak di-ack dalam X menit: eskalasi ke manajer gudang.
- Gudang pusat kekurangan stok: UC-04 mencari gudang lain.
- Tidak ada gudang yang bisa tiba sebelum `needed_by`: UC-05 (transfer dari merchant/gudang terdekat), atau
  tawarkan barang substitusi (`Sku.substitutes` sudah ada).
- Ditolak planner: alasan disimpan dan dipakai untuk mengevaluasi ambang alert.

**Kriteria terima**
- Minimal 80% kejadian stok habis didahului alert `CRITICAL` setidaknya selama lead time kirim darurat (recall).
- Tidak ada dua permintaan terbuka untuk merchant × SKU yang sama.
- Setiap permintaan menyimpan rincian rumus dan bobot (audit).

---

### UC-04 — Pemilihan gudang pengirim paling efisien

| | |
| --- | --- |
| **Aktor** | Sistem (rencana malam dan permintaan darurat), planner |
| **Trigger** | `ReplenishmentRequest` baru (UC-03), atau rencana replenishment harian |
| **Input** | Kebutuhan tiap merchant `d_j`, stok siap kirim tiap gudang `ATP_i`, biaya `c_ij`, waktu tempuh `t_ij`, kapasitas gudang |

**Komponen biaya & batasan**

```
ATP_i      = on_hand − reserved − safety_stock_gudang_i
             (gudang tidak boleh menghabiskan stok pengamannya sendiri, kecuali untuk permintaan CRITICAL)
km_ij      = jarak jalan dari routing.matrix (OSRM profil truk), bukan haversine × 1,3
c_ij       = tarif_per_case_km × km_ij + handling_i              (per case)
F_ij       = biaya tetap satu drop (muat, bongkar, administrasi)
p_j        = penalti tidak terpenuhi = nilai lost sales per case (dari UC-02)
Waktu:     siap_i + t_ij ≤ needed_by_j   (kalau tidak memenuhi, rute i→j tidak boleh dipakai)
Suhu:      gudang i harus punya zona suhu SKU (dry / chilled / frozen)
Stabilitas: penalti kalau sumber ≠ "home DC" dari StoreAssignment (seperti CHANGE_PENALTY di assignment.py)
```

**Pilihan model**

| Level | Model | Rumus | Kelebihan | Kekurangan | Solver |
| --- | --- | --- | --- | --- | --- |
| 0 | **Greedy terdekat** (kondisi sekarang) | Untuk setiap merchant, ambil dari gudang terdekat yang masih punya stok | Sederhana, cepat | Urutan merchant memengaruhi hasil; merchant pertama menghabiskan stok yang lebih dibutuhkan merchant lain | — |
| 1 | **Transportation problem / Min-Cost Flow** | `min Σ c_ij x_ij + Σ p_j u_j` dengan `Σ_i x_ij + u_j = d_j`, `Σ_j x_ij ≤ ATP_i`, `x ≥ 0` | Optimal, milidetik untuk ribuan merchant | Boleh memecah satu merchant ke beberapa gudang (lebih banyak drop) | OR-Tools `SimpleMinCostFlow` |
| 2 | **Fixed-charge transportation (MILP)** | Level 1 + `Σ F_ij y_ij`, `x_ij ≤ d_j y_ij`, kapasitas gudang `Σ_j cases_ij ≤ throughput_i`, opsional `Σ_i y_ij ≤ 1` (single source) | Memperhitungkan biaya drop dan kapasitas gudang, lebih mendekati biaya nyata | Lebih lambat (detik), tetapi cukup untuk rencana malam | OR-Tools CP-SAT / SCIP (sudah terpasang) |
| 3 | **Multi-Depot VRP** | Alokasi gudang dan rute truk dioptimasi bersama | Biaya paling akurat | Stok per gudang tidak dimodelkan langsung di VRP, perlu iterasi alokasi → rute → perbarui biaya | PyVRP 0.14 (sudah terpasang, mendukung banyak depot) |

**Contoh: 3 gudang, 3 merchant, 1 SKU (dalam case)**

| Jarak jalan (km) | Merchant A | Merchant B | Merchant C | Stok siap kirim |
| --- | --- | --- | --- | --- |
| Gudang Pusat (GP) | 12 | 25 | 30 | 200 |
| DC Gedebage (G1) | 5 | 8 | 22 | 60 |
| DC Cimahi (G2) | 18 | 28 | 6 | 40 |
| **Kebutuhan** | 50 | 40 | 30 | |

Tarif Rp 120 per case-km (`COST_PER_CASE_KM` di `assignment.py`), biaya drop Rp 25.000:

| Model | Alokasi | Biaya angkut | Drop | Total |
| --- | --- | --- | --- | --- |
| Greedy terdekat (urutan A→B→C) | A←G1 50 · B←G1 10 + GP 30 · C←G2 30 | Rp 151.200 | 4 | Rp 251.200 |
| Min-Cost Flow (Level 1) | A←G1 20 + GP 30 · B←G1 40 · C←G2 30 | **Rp 115.200** | 4 | Rp 215.200 |
| Fixed-charge MILP (Level 2) | A←GP 50 · B←G1 40 · C←G2 30 | Rp 132.000 | 3 | **Rp 207.000** |

Kenapa greedy kalah: A memang paling dekat ke G1 (5 km), tetapi A punya alternatif yang cukup dekat (GP 12 km).
B tidak punya alternatif dekat (GP 25 km). Stok G1 yang terbatas lebih berharga dipakai untuk B. Model optimasi
menghitung **opportunity cost** ini, sedangkan greedy tidak. Setelah biaya drop dihitung, MILP memilih satu gudang
per merchant: biaya angkutnya sedikit lebih tinggi, tetapi totalnya **18% lebih murah** dari greedy.

Catatan: biaya per case-km adalah pendekatan, karena satu truk melayani beberapa merchant dalam satu rute. Rute
sebenarnya tetap dibuat oleh `plan_trips` per gudang. Tarif bisa dikalibrasi dari data `TruckTrip` (biaya ÷ case
÷ km) per gudang.

**Rekomendasi**
- **Permintaan darurat (real-time)**: Level 1 Min-Cost Flow per SKU, dengan batasan waktu tiba.
- **Rencana harian (malam)**: Level 2 MILP untuk semua merchant × SKU, lalu rute per gudang dengan `plan_trips`
  (alur dua tahap "alokasi dulu, rute kemudian", sesuai arsitektur sekarang).
- **Taktis (bulanan)**: `optimize_assignment` yang sudah ada tetap menentukan "home DC". Sourcing harian hanya
  menyimpang dari home DC kalau lebih hemat setelah penalti perubahan, atau kalau home DC kekurangan stok.
- **Lanjutan**: Level 3 (MDVRP dengan PyVRP) kalau penghematan rute lintas gudang terbukti signifikan.

**Kriteria terima**
- `_source_for` tidak lagi menjatah (rationing) selama total ATP jaringan masih cukup.
- Biaya per case dan jumlah merchant yang tidak terlayani lebih baik dari greedy pada data demo dan
  `bench_network.py`.
- Hasil menyertakan alasan per merchant, misalnya *"dari GP karena stok G1 lebih dibutuhkan B; selisih
  Rp 8.400"*.

---

### UC-05 — Transfer antar lokasi (fallback)

| | |
| --- | --- |
| **Aktor** | Sistem, planner |
| **Trigger** | UC-03/UC-04: tidak ada gudang yang bisa tiba sebelum `needed_by`, atau semua gudang kekurangan stok |

**Perbaikan dari `suggest_transfers` sekarang**
- Kelebihan stok donor dihitung dengan forecast, bukan rata-rata 28 hari, supaya donor tidak ikut kehabisan:
  `excess_donor = A_donor − (μ_T,donor + z × σ_T,donor)`.
- Transfer layak kalau `biaya_transfer < margin × (kekurangan_sebelum − kekurangan_sesudah)`, memakai fungsi loss
  di UC-02.
- Kandidat donor: merchant lain dan DC lain (DC↔DC juga), dibatasi waktu tempuh jalan (bukan 30 km garis lurus).
- Dijalankan otomatis dari UC-03, bukan hanya manual.

---

### UC-06 — Pre-build stok sebelum musim puncak (Nataru, Lebaran)

| | |
| --- | --- |
| **Aktor** | Planner jaringan |
| **Trigger** | 4–6 minggu sebelum event besar di kalender |

**Masalah**: di minggu puncak, total kebutuhan merchant bisa melebihi kapasitas keluar DC (`throughput_cases_per_day`,
jumlah dock, jumlah truk). Selain itu, pemerintah biasanya membatasi operasional truk sumbu 3+ di jalan tol
tertentu saat mudik Lebaran dan Nataru. Barang harus sudah dikirim lebih awal.

**Model (lot-sizing LP per DC)**

```
min  Σ_t h × I_t  +  Σ_t p × short_t
s.t. I_t = I_{t−1} + kirim_t − D_t + short_t        (D_t = Σ forecast merchant di hari t)
     kirim_t ≤ Cap_t                                  (Cap_t = 0 di hari larangan truk)
     I_t ≤ kapasitas simpan merchant/backroom
```

**Output**: jadwal kirim yang dimajukan (pull-forward) per merchant dan per hari, serta kebutuhan stok tambahan
di DC yang diteruskan ke UC-07.

---

### UC-07 — Purchase Order ke supplier (procurement)

| | |
| --- | --- |
| **Aktor** | Buyer/procurement, sistem |
| **Trigger** | Review berkala per supplier (misalnya mingguan), atau posisi stok gudang di bawah reorder point |
| **Prasyarat** | Data supplier per SKU: lead time (rata-rata dan simpangan), MOQ, kemasan, harga |

**Rumus (kebijakan periodic review (R, S) di gudang pusat/DC)**

```
Demand gudang      = Σ forecast semua merchant yang dilayani (μ dijumlah)
σ gudang           = √(Σ σ_j²)          ← risk pooling: lebih kecil dari Σ σ_j, jadi safety stock gudang lebih hemat
Periode proteksi   = L_supplier + R
S (order-up-to)    = μ_{L+R} + z × √( Σ_{t∈L+R} σ_t² + μ_harian² × σ_L² )
IP (posisi stok)   = on_hand + PO terbuka − reserved
Q                  = max(0, S − IP), dibulatkan ke MOQ/kemasan/palet
EOQ (opsional)     = √(2 × D_tahunan × biaya_pesan / biaya_simpan_per_unit_per_tahun)   ← ukuran lot minimum
```

**Alur utama**
1. Sistem menghitung usulan PO per supplier (termasuk tambahan pre-build dari UC-06).
2. Buyer meninjau dan menyetujui. PO **selalu** butuh persetujuan manusia sebelum dikirim ke supplier.
3. PO yang disetujui menambah `on_order`. Saat barang tiba di DC, stok bertambah.
4. Lead time aktual (tanggal PO → tanggal terima) dicatat untuk memperbarui rata-rata dan simpangan lead time.

Model PO ini juga membuka jalan untuk LG-FR-96 (truk yang pulang mengambil barang di supplier), yang sekarang
tertahan karena belum ada model PO.

---

## 5. Perubahan teknis

**Data model baru** (`models/network.py` + migrasi Alembic)

| Tabel | Kolom utama |
| --- | --- |
| `seasonality_weights` | scope (kategori, region), factor (`dow` / `month` / `event`), key (misalnya `lebaran:-3`), weight, weight_raw, n_obs, source (`learned` / `default` / `override`) |
| `stockout_risks` | site_id, sku_id, computed_at, available, mu_T, sigma_T, p_stockout, stockout_date, expected_short, lost_value, severity, breakdown (JSON bobot) |
| `replenishment_requests` | site_id, sku_id, qty, cases, urgency, needed_by, source_site_id, status, reason, breakdown, approved_by, plan_id |
| `supplier_skus` | supplier_id, sku_id, lead_time_days, lead_time_sd, moq, pack, price |
| `purchase_orders`, `purchase_order_lines` | supplier_id, dc_id, status, order_date, expected_date, received_date; sku_id, qty, received_qty |
| `alerts` | Tambah `site_id` (nullable) dan jadikan `depot_id` nullable, supaya alert network bisa dibuat |

**Modul**

| File | Isi |
| --- | --- |
| `services/network/seasonality.py` (baru) | Hitung bobot (§2.2), shrinkage, pooling |
| `services/network/calendar_id.py` | Event baru, Lebaran dipecah menjadi pre/day/post, fungsi `offset(tanggal, event)` |
| `services/network/forecast.py` | Target disesuaikan event (§2.4), fallback memakai bobot hasil belajar, history panjang untuk bobot |
| `services/network/stockout_risk.py` (baru) | Rumus UC-02, dipanggil dari scheduler dan dari `inventory.ingest` |
| `services/network/sourcing.py` (baru) | Min-Cost Flow + MILP (UC-04), dipakai `_source_for` dan UC-03 |
| `services/network/replenishment.py` | `_source_for` → `sourcing.py`, rationing hanya kalau stok jaringan kurang |
| `services/network/planning.py` | `suggest_transfers` memakai forecast dan fungsi loss (UC-05) |
| `services/scheduler.py` | Task `stockout_risk` (30–60 menit), task batching permintaan darurat (per cut-off) |
| `services/notifications.py` | Template WhatsApp/email untuk PIC gudang |

**API baru** (`/api/v1/network`)

```
GET  /stockout-risks?severity=&site_id=&sku_id=
GET  /seasonality?category=&region=          PUT /seasonality (override)
GET  /replenishment/requests                 POST /replenishment/requests (manual)
POST /replenishment/requests/{id}/approve    POST /replenishment/requests/{id}/reject
POST /sourcing/optimize                      (dry run: alokasi + biaya + alasan)
GET  /purchase-orders                        POST /purchase-orders/suggest
POST /purchase-orders/{id}/approve           POST /purchase-orders/{id}/receive
```

---

## 6. KPI

| KPI | Cara ukur | Arah |
| --- | --- | --- |
| On-shelf availability | Sudah ada di dashboard network | Naik |
| Kejadian stok habis | Hari × SKU dengan `stockout = true` | Turun (target PRD −20%) |
| WAPE & bias di jendela event | Dihitung terpisah untuk Nataru, Lebaran dan hari biasa | Bias mendekati 0 |
| Recall alert | % stok habis yang didahului alert CRITICAL ≥ lead time | ≥ 80% |
| Presisi alert | % permintaan darurat yang barangnya benar-benar terjual sebelum kiriman reguler | Naik (kalau rendah, ambang terlalu sensitif) |
| Kiriman darurat | Jumlah dan biaya per minggu | Turun seiring forecast membaik |
| Biaya per case | Sudah ada | Turun |
| Days of cover di DC | Stok DC ÷ demand harian | Stabil di target, tidak menumpuk |

---

## 7. Urutan implementasi

1. **UC-01 + UC-02 (read-only)**: perbaiki kalender dan bobot, lalu jalankan monitor risiko tanpa auto-order.
   Ukur recall dan presisi alert selama beberapa minggu untuk mengkalibrasi ambang.
2. **UC-03 + UC-04 Level 1**: permintaan darurat dengan approval, sourcing Min-Cost Flow.
3. **UC-04 Level 2 + UC-05**: MILP untuk rencana harian, transfer otomatis sebagai fallback.
4. **UC-06 + UC-07**: pre-build musim puncak dan PO ke supplier (butuh data supplier).

---

## 8. Pertanyaan terbuka

1. Merchant itu toko milik sendiri (`store` / `dark_store`) atau merchant pihak ketiga? Kalau pihak ketiga, apakah
   mereka mau berbagi data stok (feed POS), atau hanya mengirim pesanan?
2. Jaringannya gudang pusat → DC → merchant, atau gudang pusat langsung → merchant?
3. Berapa tahun data penjualan yang tersedia? Bobot bulan dan event butuh minimal 1 tahun, idealnya 2–3 tahun.
4. Berapa lead time kiriman darurat dari gudang pusat, dan berapa batas nilai untuk auto-approve?
5. Channel notifikasi ke gudang pusat: WhatsApp, email, dashboard, atau semuanya?

---

## 9. Status implementasi

| UC | Implementasi (`backend/app/services/network/`) | Halaman web (menu **Stok & Pengadaan**) |
| --- | --- | --- |
| UC-01 | `seasonality.py`, `calendar_id.py`. Bobot dipelajari per kategori × region dengan fallback ke cakupan yang lebih luas; shrinkage k0 = 4 (hari), 2 (bulan), 3 (gajian), 2 (event); override tercatat siapa dan kapan; LightGBM dilatih pada y ÷ w_event lalu dikalikan kembali. Pengali statis lama (Desember turun) dihapus | Bobot musiman & kalender |
| UC-02 | `stockout_risk.py`. Normal, Poisson / negative binomial untuk SKU lambat (< 5 unit); ambang per kelas ABC dengan histeresis; jendela sampai kiriman reguler berikutnya dipotong per jam operasional; satu alert gabungan per lokasi; data stok basi memblokir order otomatis | Risiko stok habis |
| UC-03 | `requests.py`. Satu permintaan terbuka per lokasi × SKU; auto-approve sampai Rp 5 juta; ringkasan ke PIC gudang sumber; eskalasi ke manajer setelah 60 menit; batching per cut-off (120 menit) menjadi rencana replenishment `emergency` yang dirutekan | Permintaan kirim |
| UC-04 | `sourcing.py`. Level 0 greedy, Level 1 Min-Cost Flow, Level 2 CP-SAT fixed charge (biaya drop, throughput DC, single source aktif secara default); setiap alokasi punya alasan | Perencanaan jaringan → Pemilihan gudang |
| UC-05 | `planning.py` `suggest_transfers` berbasis risiko, termasuk DC ↔ DC; juga fallback untuk permintaan darurat | Transfer stok |
| UC-06 | `prebuild.py`. LP (GLOP); barang segar (umur simpan < 30 hari) tidak di-pre-build | Perencanaan jaringan → Pre-build musim puncak |
| UC-07 | `procurement.py`. Kebijakan (R, S), MOQ, kemasan, EOQ opsional, hari pesan pemasok; lead time dipelajari dari penerimaan (EWMA) | Purchase order |
| KPI §6 | `kpis.py`, `GET /network/procurement/kpis` | Risiko stok habis → Kinerja |

**Perbedaan dari usulan §5**

- Tabel tambahan: `network_settings` (kebijakan per klien dan status otomasi), `staff_notifications` (log
  WhatsApp / e-mail ke staf) dan `prebuild_plans`. `seasonality_weights` menyimpan prior, nilai mentah, hasil
  belajar dan override secara terpisah. `stockout_risks` disimpan sebagai episode (dibuka, pertama kali kritis,
  selesai), supaya recall dan presisi alert bisa diukur.
- Notifikasi staf ada di `services/network/notify.py`; `services/notifications.py` tetap untuk pelanggan.
- Scheduler: satu task `procurement` setiap 60 detik (`automation.py`) memutuskan langkah mana yang sudah jatuh
  tempo. Monitor risiko berjalan sesuai interval kebijakan; eskalasi dan dispatch setiap 5 menit; forecast,
  usulan PO dan pembelajaran bobot (hari Minggu) setiap malam.
- API tambahan di luar daftar §5: kebijakan, KPI, ringkasan risiko, `ack` / `cancel` / `deliver` / `dispatch`
  untuk permintaan, `send` / `cancel` / PATCH untuk PO, katalog pemasok (`/supplier-skus`) dan pre-build
  (`/prebuild/plans`). Kontrak lengkap ada di [API.md](API.md) §10b.

**Jawaban default untuk pertanyaan terbuka (§8)** — semuanya bisa diubah lewat dialog kebijakan:

1. Merchant adalah toko / dark store milik klien dengan feed stok (WMS / POS) lewat API inventory. Merchant pihak
   ketiga tanpa feed stok belum didukung.
2. Keduanya didukung. Toko bisa dilayani `dc`, `cross_dock` atau `central_warehouse`; dark store dilayani
   `central_warehouse` atau `dc`.
3. Bobot dipelajari dari data maksimal 3 tahun. Data demo berisi 760 hari (sekitar 2 tahun). Kalau datanya kurang
   dari setahun, bobot bulan dan event tetap dekat nilai default karena shrinkage.
4. Lead time darurat: toko 12 jam, dark store 3 jam. Batas auto-approve Rp 5.000.000.
5. Dashboard, WhatsApp dan e-mail. Provider default `log` (pesan dicatat tanpa dikirim); aktifkan Meta Cloud API
   dan SMTP lewat `.env`.

**Belum dikerjakan:** pengambilan barang di pemasok oleh truk yang pulang (LG-FR-96); trip darurat belum
memeriksa trip reguler truk di hari yang sama; satu deployment melayani satu klien (retailer).
