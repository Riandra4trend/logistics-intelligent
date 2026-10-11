"""Pure unit tests: geometry, SLA rules, formats, CSV parsing, POD vision checks, ETA windows."""
from __future__ import annotations

import io
from datetime import date, datetime, timedelta, timezone

import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageFilter

from app.core.timeutil import combine_local
from app.services import geo, sla
from app.services.csv_import import _num
from app.services.eta.windows import customer_window
from app.services.notifications import normalize_phone
from app.services.pod import analyze_photo, analyze_signature, dhash, hamming
from app.services.serializers import mask_phone, plate_parity

TZ = "Asia/Jakarta"


# ------------------------------------------------------------------ geometry
def test_polyline_roundtrip():
    pts = [(-6.9175, 107.6191), (-6.9200, 107.6200), (-6.95, 107.7)]
    enc = geo.encode_polyline(pts)
    assert geo.encode_polyline([(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]) == "_p~iF~ps|U_ulLnnqC_mqNvxq`@"
    assert [tuple(round(x, 5) for x in p) for p in geo.decode_polyline(enc)] == pts


def test_point_in_polygon_with_hole():
    poly = {"type": "Polygon", "coordinates": [
        [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
        [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]]}
    assert geo.point_in_polygon(1, 1, poly)
    assert not geo.point_in_polygon(5, 5, poly)       # inside the hole
    assert not geo.point_in_polygon(11, 5, poly)


def test_distance_to_path_and_valid_coord():
    path = [(-6.90, 107.60), (-6.90, 107.62)]
    d = geo.distance_to_path_m(-6.901, 107.61, path)
    assert 100 < d < 125
    assert not geo.valid_coord(0, 0)
    assert not geo.valid_coord(40.0, 107.0, indonesia_only=True)


# ------------------------------------------------------------------ SLA (LG-FR-10/12)
class ST:
    def __init__(self, rule, cutoff="12:00", dynamic=False):
        self.deadline_rule, self.cutoff_time, self.dynamic_insertion = rule, cutoff, dynamic


HOURS = {d: [{"open": "07:00", "close": "21:00"}] for d in ("mon", "tue", "wed", "thu", "fri", "sat")}  # Sunday closed


def test_same_day_before_and_after_cutoff():
    st = ST({"kind": "same_day", "by": "21:00"})
    monday = date(2026, 10, 5)
    before = combine_local(monday, "10:00", TZ)
    after = combine_local(monday, "13:00", TZ)
    assert sla.compute_deadline(st, before, HOURS, TZ) == combine_local(monday, "21:00", TZ)
    assert sla.compute_deadline(st, after, HOURS, TZ) == combine_local(monday + timedelta(days=1), "21:00", TZ)


def test_closed_day_rolls_to_next_open_day():
    st = ST({"kind": "same_day", "by": "21:00"})
    sunday = date(2026, 10, 11)
    created = combine_local(sunday, "09:00", TZ)
    assert sla.compute_deadline(st, created, HOURS, TZ) == combine_local(sunday + timedelta(days=1), "21:00", TZ)


def test_within_hours_after_cutoff_starts_next_opening():
    st = ST({"kind": "within_hours", "hours": 4}, cutoff="17:00")
    monday = date(2026, 10, 5)
    assert sla.compute_deadline(st, combine_local(monday, "15:00", TZ), HOURS, TZ) == combine_local(monday, "19:00", TZ)
    assert sla.compute_deadline(st, combine_local(monday, "18:00", TZ), HOURS, TZ) == \
        combine_local(monday + timedelta(days=1), "11:00", TZ)


def test_customer_window_rules():
    st = ST({"kind": "customer_window"})
    created = combine_local(date(2026, 10, 5), "09:00", TZ)
    with pytest.raises(ValueError):
        sla.compute_deadline(st, created, HOURS, TZ)
    we = created + timedelta(hours=5)
    assert sla.compute_deadline(st, created, HOURS, TZ, created + timedelta(hours=3), we) == we
    # a customer window always wins over the rule
    assert sla.compute_deadline(ST({"kind": "same_day", "by": "21:00"}), created, HOURS, TZ, None, we) == we


# ------------------------------------------------------------------ formats
def test_phone_normalisation_and_masking():
    assert normalize_phone("0812-3456-7890") == "+6281234567890"
    assert normalize_phone("+62 812 3456 7890") == "+6281234567890"
    assert normalize_phone("6281234567890") == "+6281234567890"
    assert normalize_phone("12") is None
    assert mask_phone("+6281234567890") == "+62 812-****-7890"


def test_plate_parity():
    assert plate_parity("D 1234 ABC") == "even"
    assert plate_parity("B 1231 XY") == "odd"
    assert plate_parity("NOPLATE") is None


@pytest.mark.parametrize("raw,comma,money,expected", [
    ("1,5", True, False, 1.5), ("1.234,56", True, False, 1234.56), ("1,234.56", False, False, 1234.56),
    ("Rp150.000", True, True, 150000), ("150,000", False, True, 150000), ("2.5", False, False, 2.5),
    ("1.500.000", True, True, 1500000)])
def test_number_parsing(raw, comma, money, expected):
    assert _num(raw, comma, money) == pytest.approx(expected)


def test_customer_window_bounds():
    eta = datetime(2026, 10, 5, 3, 7, tzinfo=timezone.utc)
    s, e = customer_window(eta, eta - timedelta(minutes=2), eta + timedelta(minutes=3))
    assert timedelta(minutes=20) <= e - s <= timedelta(minutes=30)       # widened to ≥ 20 min, rounded to 5 min
    s, e = customer_window(eta, eta - timedelta(hours=2), eta + timedelta(hours=3))
    assert e - s <= timedelta(minutes=65)                               # capped near 60 min
    assert s.minute % 5 == 0 and e.minute % 5 == 0


# ------------------------------------------------------------------ POD computer vision
def _jpeg(img: Image.Image) -> Image.Image:
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=90)
    return Image.open(io.BytesIO(buf.getvalue()))


def _scene(seed: int = 0) -> Image.Image:
    rng = np.random.default_rng(seed)
    img = Image.new("RGB", (800, 600), (120, 130, 140))
    d = ImageDraw.Draw(img)
    for _ in range(60):
        x, y = rng.integers(0, 700, 2)
        d.rectangle([int(x), int(y), int(x) + 60, int(y) + 40], outline=tuple(int(c) for c in rng.integers(0, 255, 3)), width=3)
    return img


def test_sharp_photo_passes_blurry_and_dark_fail():
    sharp = analyze_photo(_jpeg(_scene()))
    assert sharp.issues == [], sharp
    blurry = analyze_photo(_jpeg(_scene().filter(ImageFilter.GaussianBlur(6))))
    assert "blurry" in blurry.issues
    dark = analyze_photo(_jpeg(Image.eval(_scene(), lambda v: v // 8)))
    assert "too_dark" in dark.issues
    small = analyze_photo(_jpeg(_scene().resize((320, 240))))
    assert "low_resolution" in small.issues


def test_duplicate_photo_detection_by_dhash():
    a = _scene(1)
    same = a.resize((640, 480))                 # re-saved / resized copy of the same picture
    other = _scene(2)
    assert hamming(dhash(a), dhash(same)) <= 6
    assert hamming(dhash(a), dhash(other)) > 6


def test_blank_signature_detected():
    blank = Image.new("RGBA", (600, 300), (255, 255, 255, 0))
    assert "blank_signature" in analyze_signature(blank).issues
    signed = Image.new("RGB", (600, 300), "white")
    ImageDraw.Draw(signed).line([(50, 200), (200, 80), (350, 220), (550, 90)], fill="black", width=6)
    assert analyze_signature(signed).issues == []


# ------------------------------------------------------------------ configuration and event bus
def test_production_refuses_placeholder_secrets():
    from pydantic import ValidationError

    from app.core.config import Settings
    for weak in ("replace-with-a-long-random-string", "x" * 20):
        with pytest.raises(ValidationError) as err:
            Settings(env="prod", secret_key=weak)
        assert weak not in str(err.value)  # the rejected value is never echoed into logs
    s = Settings(env="prod", secret_key="k" * 64, integration_api_key="change-me")
    assert not s.secret_usable(s.integration_api_key) and s.secret_usable("a-real-integration-key")
    assert Settings(env="dev").secret_usable("change-me")


def test_event_rate_gate_is_per_key():
    from app.core.events import EventBus
    bus = EventBus()
    assert bus.allow("veh:1", 60) and not bus.allow("veh:1", 60) and bus.allow("veh:2", 60)
    assert bus.allow("veh:3", 0)


def test_truck_sectors_are_contiguous_and_narrow_streets_get_small_trucks():
    import math
    from types import SimpleNamespace as NS

    from app.services.network.truck_routing import DestLoad, _sectors, _split_fleet
    source = NS(lat=-6.9, lng=107.6)
    loads = []
    for i in range(40):
        a = 2 * math.pi * i / 40
        site = NS(id=f"s{i}", lat=-6.9 + 0.1 * math.sin(a), lng=107.6 + 0.1 * math.cos(a),
                  max_vehicle_type="cde" if i < 10 else None)
        loads.append(DestLoad(site=site, volume={"dry": 1.0}, weight={"dry": 400.0}))
    groups = _sectors(source, loads, 4)
    assert len(groups) == 4 and sorted(dl.site.id for g in groups for dl in g) == sorted(dl.site.id for dl in loads)
    for g in groups:  # each sector is one arc around the DC (at most one wrap-around)
        idx = sorted(int(dl.site.id[1:]) for dl in g)
        assert sum(1 for x, y in zip(idx, idx[1:]) if y != x + 1) <= 1
    trucks = [NS(id=f"v{k}", type="cde" if k < 3 else "cdd", capacity_m3=12 if k < 3 else 20,
                 capacity_kg=2500 if k < 3 else 5000) for k in range(8)]
    alloc = _split_fleet(trucks, groups)
    assert sorted(v.id for g in alloc for v in g) == sorted(v.id for v in trucks)
    for g, fleet in zip(groups, alloc):
        if any(dl.site.max_vehicle_type for dl in g):
            assert any(v.type == "cde" for v in fleet)


def test_touched_stops_are_counted_like_change_control():
    from types import SimpleNamespace as NS

    from app.services.reopt import _touched
    a, b, c, d, n = (NS(id=x) for x in "abcdn")
    assert _touched([a, b, c], [a, n, b, c]) == 1          # plain insertion: only the new stop
    assert _touched([a, b, c, d], [d, a, b, c]) == 1       # one stop moved to the front
    assert _touched([a, b, c, d], [b, a, d, c, n]) == 3    # two swaps (2 resequenced) + 1 added
    assert _touched([a, b, c], [a, c]) == 1                # one removed
