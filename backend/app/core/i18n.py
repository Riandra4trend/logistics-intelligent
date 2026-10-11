"""Tiny i18n layer for server-generated text (errors, labels, reasons). Indonesian is the default."""
from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar

_locale: ContextVar[str] = ContextVar("locale", default="id")

SUPPORTED = ("id", "en")

MESSAGES: dict[str, dict[str, str]] = {
    # order timeline: driver events
    "event.shift_start": {"id": "Mulai shift", "en": "Shift started"},
    "event.shift_end": {"id": "Shift selesai", "en": "Shift ended"},
    "event.arrived": {"id": "Tiba di lokasi", "en": "Arrived"},
    "event.departed": {"id": "Berangkat dari lokasi", "en": "Departed"},
    "event.picked_up": {"id": "Paket diambil", "en": "Picked up"},
    "event.delivered": {"id": "Terkirim", "en": "Delivered"},
    "event.failed": {"id": "Gagal kirim", "en": "Delivery failed"},
    "event.cod_collected": {"id": "COD diterima", "en": "COD collected"},
    "event.break_start": {"id": "Mulai istirahat", "en": "Break started"},
    "event.break_end": {"id": "Selesai istirahat", "en": "Break ended"},
    "event.incident": {"id": "Laporan kendala", "en": "Incident reported"},
    "event.stop_swap": {"id": "Urutan stop diubah pengemudi", "en": "Stops reordered by the driver"},
    # bulk shifts
    "shift.skip.driver_inactive": {"id": "Pengemudi tidak ditemukan atau nonaktif", "en": "Driver not found or inactive"},
    "shift.skip.overlap": {"id": "Bentrok dengan shift lain", "en": "Overlaps another shift"},
    # planning warnings
    "plan.warn.order_skipped": {"id": "Order {ref} dilewati: status {status}", "en": "Order {ref} skipped: status {status}"},
    "plan.warn.driver_has_route": {"id": "{driver}: sudah punya rute terbit pada gelombang ini",
                                   "en": "{driver}: already has a published route in this wave"},
    "plan.warn.no_vehicle": {"id": "{driver}: tidak ada kendaraan aktif", "en": "{driver}: no active vehicle available"},
    "plan.warn.little_time": {"id": "{driver}: sisa waktu kerja kurang dari 30 menit",
                              "en": "{driver}: less than 30 minutes of working time left"},
    "plan.warn.no_drivers": {"id": "Tidak ada pengemudi dengan shift dan kendaraan untuk gelombang ini",
                             "en": "No drivers with shifts and vehicles are available for this wave"},
    "plan.warn.order_removed": {"id": "Order {ref} sudah tidak menunggu; dihapus dari rencana",
                                "en": "Order {ref} is no longer pending; removed from the plan"},
    "move.handover_picked": {"id": "Paket sudah diambil pengemudi saat ini; perlu serah terima",
                             "en": "Parcel already picked up by the current driver; a handover is required"},
    "move.handover_onboard": {"id": "Paket ada di kendaraan pengemudi saat ini; atur serah terima",
                              "en": "Parcel is on the current driver's vehicle; arrange a handover"},
    "move.position_adjusted": {"id": "Posisi disesuaikan setelah stop yang selesai/dikunci",
                               "en": "Position adjusted after the driver's completed/frozen stops"},
    # what-if notes
    "whatif.cutoff": {"id": "Cut-off digeser {shift:+d} menit: {orders} order vs {baseline} pada data asli",
                      "en": "Cut-off shifted {shift:+d} min: {orders} orders vs {baseline} baseline"},
    "whatif.depot_moved": {"id": "Depot dipindah ke {lat:.4f},{lng:.4f}", "en": "Depot moved to {lat:.4f},{lng:.4f}"},
    "whatif.depot_added": {"id": "Separuh armada berangkat dari depot baru", "en": "Half of the fleet starts from the new depot"},
    "whatif.drivers_added": {"id": "{n} pengemudi {vtype} tambahan", "en": "{n} extra {vtype} driver(s)"},
    # quick commerce
    "rebalance.reason": {"id": "{site}: perkiraan kurang {n} rider", "en": "{site}: about {n} rider(s) short"},
    # generic errors
    "not_found": {"id": "Data tidak ditemukan", "en": "Not found"},
    "forbidden": {"id": "Anda tidak memiliki akses", "en": "You do not have access"},
    "unauthorized": {"id": "Sesi tidak valid, silakan masuk kembali", "en": "Session invalid, please sign in again"},
    "invalid_credentials": {"id": "Email atau kata sandi salah", "en": "Wrong email or password"},
    "invalid_token": {"id": "Token tidak valid atau kedaluwarsa", "en": "Token invalid or expired"},
    "user_inactive": {"id": "Akun dinonaktifkan", "en": "Account is disabled"},
    "validation_error": {"id": "Data tidak valid", "en": "Invalid data"},
    "internal_error": {"id": "Terjadi kesalahan pada server", "en": "Internal server error"},
    "bad_request": {"id": "Permintaan tidak valid", "en": "Bad request"},
    "conflict": {"id": "Data bertentangan dengan kondisi saat ini", "en": "Conflicts with the current state"},
    "version_conflict": {"id": "Rute sudah berubah, muat ulang data", "en": "Route changed meanwhile, reload the data"},
    "stale_proposal": {"id": "Usulan sudah usang karena rute berubah", "en": "Proposal is stale because routes changed"},
    "stop_frozen": {"id": "Stop berikutnya pengemudi sedang dikunci (≤10 menit lagi tiba)", "en": "The driver's next stop is frozen (arriving within 10 minutes)"},
    "duplicate_order": {"id": "Nomor order sudah ada dengan data berbeda", "en": "Order reference already exists with different data"},
    "payload_too_large": {"id": "Berkas terlalu besar", "en": "File too large"},
    "rate_limited": {"id": "Terlalu banyak permintaan", "en": "Too many requests"},
    "dependency_unavailable": {"id": "Layanan pendukung tidak tersedia", "en": "Dependency unavailable"},
    "no_route": {"id": "Belum ada rute untuk hari ini", "en": "No route planned for today"},
    "contact_not_allowed": {"id": "Kontak pelanggan hanya tersedia selama pengantaran aktif", "en": "Customer contact is only available during an active delivery"},
    "expired": {"id": "Tautan pelacakan sudah kedaluwarsa", "en": "Tracking link has expired"},
    "order_not_cancellable": {"id": "Order yang sudah terkirim tidak dapat dibatalkan", "en": "Delivered orders cannot be cancelled"},
    "plan_not_draft": {"id": "Rencana sudah tidak berstatus draf", "en": "Plan is no longer a draft"},
    "plan_not_ready": {"id": "Rencana belum selesai dihitung", "en": "Plan has not finished computing"},
    "plan_overlap": {"id": "Pengemudi sudah memiliki rute terbit pada gelombang ini", "en": "Drivers already have published routes in this wave"},
    "invalid_sequence": {"id": "Urutan stop tidak valid", "en": "Invalid stop sequence"},
    "service_type_unknown": {"id": "Jenis layanan tidak dikenal", "en": "Unknown service type"},
    "depot_unknown": {"id": "Depot tidak dikenal", "en": "Unknown depot"},
    "window_required": {"id": "Jenis layanan ini memerlukan jendela waktu", "en": "This service type requires a time window"},
    "consent_required": {"id": "Persetujuan pelacakan lokasi diperlukan", "en": "Location tracking consent is required"},
    "off_duty": {"id": "Lokasi hanya dicatat saat bertugas", "en": "Location is only recorded while on duty"},
    "signature_invalid": {"id": "Tanda tangan tidak valid", "en": "Invalid signature"},
    # stop statuses for public tracking
    "status.pending": {"id": "Pesanan diterima", "en": "Order received"},
    "status.needs_geocode": {"id": "Pesanan diterima", "en": "Order received"},
    "status.assigned": {"id": "Dijadwalkan untuk diantar", "en": "Scheduled for delivery"},
    "status.out_for_delivery": {"id": "Sedang diantar", "en": "Out for delivery"},
    "status.delivered": {"id": "Terkirim", "en": "Delivered"},
    "status.failed": {"id": "Pengantaran gagal", "en": "Delivery failed"},
    "status.cancelled": {"id": "Dibatalkan", "en": "Cancelled"},
    "status.returned": {"id": "Dikembalikan ke pengirim", "en": "Returned to sender"},
    # unassigned reasons
    "unassigned.capacity": {"id": "Kapasitas kendaraan tidak cukup", "en": "Not enough vehicle capacity"},
    "unassigned.time_window": {"id": "Jendela waktu tidak terjangkau", "en": "Time window cannot be met"},
    "unassigned.skills": {"id": "Tidak ada pengemudi dengan keahlian yang dibutuhkan", "en": "No driver with the required skills"},
    "unassigned.vehicle_type": {"id": "Tidak ada jenis kendaraan yang sesuai", "en": "No suitable vehicle type"},
    "unassigned.shift": {"id": "Di luar jam kerja pengemudi", "en": "Outside driver shifts"},
    "unassigned.no_vehicle": {"id": "Tidak ada kendaraan/pengemudi yang tersedia", "en": "No vehicle/driver available"},
    "unassigned.geocode": {"id": "Lokasi belum terverifikasi", "en": "Location not verified"},
    "unassigned.restriction": {"id": "Terhalang aturan ganjil-genap / larangan truk", "en": "Blocked by odd-even / truck-ban rules"},
    "unassigned.penalty_tradeoff": {"id": "Lebih murah ditunda ke gelombang berikutnya", "en": "Cheaper to defer to the next wave"},
    "unassigned.unknown": {"id": "Tidak dapat dijadwalkan", "en": "Could not be scheduled"},
    # risk reasons (LG-FR-41)
    "risk.running_late": {"id": "Pengemudi terlambat dari jadwal ({minutes} mnt)", "en": "Driver behind schedule ({minutes} min)"},
    "risk.traffic": {"id": "Lalu lintas padat di rute ({minutes} mnt)", "en": "Heavy traffic on the route ({minutes} min)"},
    "risk.long_service_time": {"id": "Waktu layanan di stop sebelumnya lebih lama", "en": "Longer service times at earlier stops"},
    "risk.tight_window": {"id": "Jendela waktu sangat sempit", "en": "Very tight time window"},
    "risk.many_stops_before": {"id": "Masih {count} stop sebelum ini", "en": "{count} stops still before this one"},
    "risk.weather": {"id": "Hujan memperlambat perjalanan", "en": "Rain is slowing travel"},
    "risk.driver_offline": {"id": "Pengemudi tidak mengirim lokasi", "en": "Driver is not sending location"},
    "risk.break_due": {"id": "Istirahat pengemudi terjadwal sebelum stop ini", "en": "Driver break scheduled before this stop"},
    # suggested actions
    "action.swap_driver": {"id": "Pindahkan ke {driver}", "en": "Move to {driver}"},
    "action.move_earlier": {"id": "Majukan ke urutan {position}", "en": "Move earlier to position {position}"},
    "action.notify_customer": {"id": "Kabari pelanggan", "en": "Notify customer"},
    # alerts
    "alert.idle": {"id": "Kendaraan diam {minutes} menit jauh dari stop", "en": "Vehicle idle {minutes} min away from any stop"},
    "alert.off_route": {"id": "Kendaraan keluar rute ({meters} m)", "en": "Vehicle off route ({meters} m)"},
    "alert.vehicle_offline": {"id": "Tidak ada sinyal GPS {minutes} menit", "en": "No GPS signal for {minutes} min"},
    "alert.at_risk": {"id": "Stop {ref} berisiko terlambat ({risk}%)", "en": "Stop {ref} at risk of being late ({risk}%)"},
    "alert.late": {"id": "Stop {ref} melewati tenggat", "en": "Stop {ref} passed its deadline"},
    "alert.geocode_review": {"id": "Alamat order {ref} perlu dicek", "en": "Address of order {ref} needs review"},
    "alert.pod_quality": {"id": "Bukti pengiriman {ref} bermasalah: {issues}", "en": "Proof of delivery {ref} has issues: {issues}"},
    "alert.cod_mismatch": {"id": "COD order {ref} tidak sesuai", "en": "COD mismatch on order {ref}"},
    "alert.unassigned_urgent": {"id": "Order mendesak {ref} belum mendapat rute", "en": "Urgent order {ref} could not be placed on a route"},
    "alert.reopt_pending": {"id": "Perubahan rute menunggu persetujuan", "en": "Route change awaiting approval"},
    "alert.driver_report": {"id": "Laporan pengemudi: {kind}", "en": "Driver report: {kind}"},
    # network / procurement alerts (docs/PROCUREMENT_USE_CASES.md)
    "alert.stockout_risk": {"id": "{site}: {critical} SKU kritis, {warning} SKU waspada stok habis",
                            "en": "{site}: {critical} SKUs critical, {warning} at risk of running out"},
    "alert.stock_data_stale": {"id": "Data stok {site} sudah lama: minta hitung stok fisik",
                               "en": "Stock data of {site} is stale: ask for a physical count"},
    "alert.replen_request": {"id": "{site}: {n} permintaan kirim darurat menunggu persetujuan",
                             "en": "{site}: {n} emergency requests waiting for approval"},
    "alert.replen_escalated": {"id": "{site}: {n} permintaan kirim darurat belum ditanggapi {minutes} menit",
                               "en": "{site}: {n} emergency requests unanswered for {minutes} min"},
    # staff / partner messages
    "notify.stock_count.subject": {"id": "Mohon hitung stok fisik {site}", "en": "Please count the stock at {site}"},
    "notify.stock_count.body": {"id": "Data stok {site} belum diperbarui. Pesanan otomatis ditahan sampai stok fisik "
                                      "dikonfirmasi. Mohon hitung dan kirim stok terbaru.",
                                "en": "Stock data of {site} has not been updated. Automatic orders are on hold until "
                                      "the physical stock is confirmed. Please count and send the latest stock."},
    "notify.po.subject": {"id": "Purchase order {code}", "en": "Purchase order {code}"},
    "notify.po.body": {"id": "Purchase order {code} untuk {dc}, mohon dikirim paling lambat {date}:\n{lines}",
                       "en": "Purchase order {code} for {dc}, please deliver by {date}:\n{lines}"},
    "req.msg.head": {"id": "{site}, {sku}: stok {stock} pcs, diperkirakan habis {when} (peluang {p}).",
                     "en": "{site}, {sku}: {stock} units in stock, expected to run out {when} ({p} probability)."},
    "req.msg.head_risk": {"id": "{site}, {sku}: stok {stock} pcs, peluang habis sebelum kiriman reguler {p}.",
                          "en": "{site}, {sku}: {stock} units in stock, {p} chance of running out before the "
                                "regular delivery."},
    "req.msg.head_out": {"id": "{site}, {sku}: stok kosong; perkiraan permintaan sebelum kiriman reguler {demand} pcs.",
                         "en": "{site}, {sku}: out of stock; about {demand} units expected to sell before the regular "
                               "delivery."},
    "req.msg.ship": {"id": "Usul kirim {cases} karton dari {source} sebelum {needed_by}.",
                     "en": "Proposed: {cases} cases from {source} before {needed_by}."},
    "req.msg.transfer": {"id": "Usul transfer {cases} karton dari {source} sebelum {needed_by}.",
                         "en": "Proposed: transfer {cases} cases from {source} before {needed_by}."},
    "req.msg.unfulfillable": {"id": "Butuh {cases} karton tetapi tidak ada gudang dengan stok. Substitusi: {subs}.",
                              "en": "{cases} cases needed but no warehouse has stock. Substitutes: {subs}."},
    "req.digest.subject": {"id": "{n} permintaan kirim darurat untuk {site}", "en": "{n} emergency requests for {site}"},
    "req.digest.body": {"id": "{n} permintaan kirim darurat baru ({pending} menunggu persetujuan):\n{lines}\nBuka: {link}",
                        "en": "{n} new emergency requests ({pending} waiting for approval):\n{lines}\nOpen: {link}"},
    "req.escalation.subject": {"id": "Eskalasi: {n} permintaan darurat {site} belum ditanggapi",
                               "en": "Escalation: {n} emergency requests at {site} unanswered"},
    "req.escalation.body": {"id": "{n} permintaan kirim darurat di {site} belum ditanggapi selama {minutes} menit:\n{lines}",
                            "en": "{n} emergency requests at {site} have been waiting {minutes} min:\n{lines}"},
    # sourcing reasons (UC-04)
    "src.reason.home": {"id": "Dari gudang asal {source} ({km} km)", "en": "From the home warehouse {source} ({km} km)"},
    "src.reason.nearest": {"id": "Gudang terdekat dengan stok: {source} ({km} km)",
                           "en": "Nearest warehouse with stock: {source} ({km} km)"},
    "src.reason.nearest_short": {"id": "Dari {source} karena stok {nearest} lebih dibutuhkan {competitor}; tambahan "
                                       "biaya {extra}",
                                 "en": "From {source} because {nearest}'s stock is needed more by {competitor}; "
                                       "{extra} extra"},
    "src.reason.consolidated": {"id": "Dari {source} agar cukup satu kali bongkar; tambahan biaya angkut {extra}",
                                "en": "From {source} to keep a single drop; {extra} extra transport"},
    "src.reason.late": {"id": "Tidak ada gudang yang sempat tiba tepat waktu; {source} paling cepat",
                        "en": "No warehouse can arrive in time; {source} is the earliest"},
    "src.reason.transfer": {"id": "Transfer dari toko terdekat {source} ({km} km)",
                            "en": "Transfer from the nearby site {source} ({km} km)"},
    "src.reason.unmet": {"id": "Stok jaringan tidak cukup", "en": "Not enough stock in the network"},
    # triggers (reroute explanations, template fallback)
    "trigger.new_order": {"id": "order baru {ref} masuk", "en": "new order {ref} arrived"},
    "trigger.cancellation": {"id": "order {ref} dibatalkan", "en": "order {ref} was cancelled"},
    "trigger.order_update": {"id": "order {ref} diubah", "en": "order {ref} was updated"},
    "trigger.driver_unavailable": {"id": "pengemudi {driver} berhalangan", "en": "driver {driver} is unavailable"},
    "trigger.vehicle_breakdown": {"id": "kendaraan {driver} mogok", "en": "{driver}'s vehicle broke down"},
    "trigger.traffic_delay": {"id": "{area} macet", "en": "heavy traffic around {area}"},
    "trigger.road_blockage": {"id": "jalan tertutup di {area}", "en": "road blocked around {area}"},
    "trigger.driver_report": {"id": "laporan pengemudi {driver}", "en": "report from driver {driver}"},
    "trigger.manual": {"id": "optimasi ulang oleh dispatcher", "en": "re-optimized by the dispatcher"},
    "trigger.at_risk_action": {"id": "mencegah keterlambatan {ref}", "en": "to prevent a late delivery of {ref}"},
}


def set_locale(value: str | None) -> str:
    loc = parse_accept_language(value)
    _locale.set(loc)
    return loc


def get_locale() -> str:
    return _locale.get()


@contextmanager
def use_locale(value: str | None) -> Iterator[None]:
    """Temporarily switch the locale (background jobs render texts in the language of whoever started them)."""
    token = _locale.set(parse_accept_language(value) if value else _locale.get())
    try:
        yield
    finally:
        _locale.reset(token)


def parse_accept_language(value: str | None) -> str:
    if not value:
        return "id"
    for part in value.split(","):
        code = part.split(";")[0].strip().lower()[:2]
        if code in SUPPORTED:
            return code
    return "id"


def t(key: str, locale: str | None = None, **kwargs) -> str:
    loc = locale or get_locale()
    entry = MESSAGES.get(key)
    if not entry:
        return key
    text = entry.get(loc) or entry.get("id") or key
    if kwargs:
        try:
            return text.format(**kwargs)
        except (KeyError, IndexError):
            return text
    return text
