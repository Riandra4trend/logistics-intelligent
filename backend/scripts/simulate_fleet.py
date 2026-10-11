"""Drive today's published routes through the real driver API (demo / load test for the control tower).

    python scripts/simulate_fleet.py --speed 20 --drivers 12 --ping-interval 5

Each simulated driver logs in, accepts the location consent, goes on duty, follows its route (re-reading it after
every stop so re-optimizations are picked up), streams GPS pings, arrives, uploads a POD photo or records the
recipient, collects COD, sometimes fails a delivery, takes a short break and ends the shift.
`--speed 20` makes vehicles move 20× faster than real time (timestamps stay real, so ETAs/risk react live).
"""
from __future__ import annotations

import argparse
import asyncio
import io
import math
import random
import uuid
from datetime import datetime, timezone

import httpx
from PIL import Image, ImageDraw

DEPOT = (-6.9361, 107.6604)
EARTH_R = 6_371_008.8


def haversine_m(a, b) -> float:
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp, dl = p2 - p1, math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_R * math.asin(min(1.0, math.sqrt(h)))


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def photo_bytes(seed: int) -> bytes:
    rng = random.Random(seed)
    img = Image.new("RGB", (960, 720), (rng.randint(80, 140), rng.randint(80, 140), rng.randint(80, 140)))
    d = ImageDraw.Draw(img)
    for _ in range(70):  # textured scene so the blur/duplicate checks pass
        x, y = rng.randint(0, 900), rng.randint(0, 680)
        d.rectangle([x, y, x + rng.randint(20, 80), y + rng.randint(15, 60)], outline=(255, 255, 255), width=3)
    d.text((40, 40), f"POD {seed}", fill=(255, 255, 0))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=88)
    return buf.getvalue()


class SimDriver:
    def __init__(self, api: str, email: str, password: str, args):
        self.api, self.email, self.password, self.args = api, email, password, args
        self.client = httpx.AsyncClient(timeout=30)
        self.headers: dict = {}
        self.pos = DEPOT
        self.name = email.split("@")[0]

    async def login(self) -> None:
        r = await self.client.post(f"{self.api}/auth/login", json={"email": self.email, "password": self.password})
        r.raise_for_status()
        self.headers = {"Authorization": f"Bearer {r.json()['access_token']}"}

    async def call(self, method: str, path: str, **kw):
        for attempt in range(3):
            r = await self.client.request(method, f"{self.api}{path}", headers=self.headers, **kw)
            if r.status_code == 401 and attempt == 0:
                await self.login()
                continue
            if r.status_code >= 500 and attempt < 2:
                await asyncio.sleep(1)
                continue
            return r
        return r

    async def events(self, *evs) -> list:
        payload = [{"client_event_id": uuid.uuid4().hex, "occurred_at": now_iso(), **e} for e in evs]
        r = await self.call("POST", "/driver/events", json={"events": payload})
        return r.json().get("results", []) if r.status_code == 200 else []

    async def ping(self, speed_mps: float, heading: float) -> None:
        await self.call("POST", "/driver/pings", json={"pings": [{
            "ts": now_iso(), "lat": self.pos[0], "lng": self.pos[1], "speed_mps": round(speed_mps, 2),
            "heading": round(heading, 1), "accuracy_m": 8, "battery_pct": 80}]})

    async def drive_to(self, target) -> None:
        dist = haversine_m(self.pos, target) * 1.3
        speed = 7.0  # m/s ≈ 25 km/h city average
        real_seconds = dist / speed / self.args.speed
        steps = max(1, int(real_seconds / self.args.ping_interval))
        start = self.pos
        heading = (math.degrees(math.atan2(target[1] - start[1], target[0] - start[0])) + 360) % 360
        for k in range(1, steps + 1):
            f = k / steps
            self.pos = (start[0] + (target[0] - start[0]) * f + random.gauss(0, 0.00004),
                        start[1] + (target[1] - start[1]) * f + random.gauss(0, 0.00004))
            await self.ping(speed, heading)
            await asyncio.sleep(real_seconds / steps)
        self.pos = target

    async def run(self) -> None:
        await self.login()
        me = (await self.call("GET", "/driver/me")).json()
        consent = me["consent"]["required_version"]
        res = await self.events({"type": "shift_start", "payload": {"consent_version": consent}})
        print(f"[{self.name}] shift_start -> {res[0]['status'] if res else 'error'}")
        done_ids: set[str] = set()
        breaks_taken = False
        while True:
            r = await self.call("GET", "/driver/route")
            if r.status_code == 404:
                print(f"[{self.name}] no route today")
                break
            stops = [s for s in r.json()["route"]["stops"]
                     if s["status"] in ("pending", "en_route", "arrived") and s["id"] not in done_ids]
            if not stops:
                break
            s = stops[0]
            target = (s["location"]["lat"], s["location"]["lng"])
            await self.drive_to(target)
            if s["kind"] == "depot_reload":
                await self.events({"type": "arrived", "stop_id": s["id"]})
                await asyncio.sleep(60 / self.args.speed)
                await self.events({"type": "departed", "stop_id": s["id"]})
                done_ids.add(s["id"])
                continue
            await self.events({"type": "arrived", "stop_id": s["id"], "location": {"lat": target[0], "lng": target[1]}})
            await asyncio.sleep(max(1.0, s["service_time_s"] / self.args.speed))
            if s["kind"] in ("pickup", "transfer_pickup"):
                await self.events({"type": "picked_up", "stop_id": s["id"]})
            elif random.random() < self.args.fail_rate:
                await self.events({"type": "failed", "stop_id": s["id"],
                                   "payload": {"reason": random.choice(["customer_absent", "address_not_found"])}})
            else:
                evs = []
                if s.get("cod_amount"):
                    evs.append({"type": "cod_collected", "stop_id": s["id"],
                                "payload": {"amount": s["cod_amount"], "method": random.choice(["cash", "qris"])}})
                pod_ids = []
                if random.random() < 0.7:
                    pid = uuid.uuid4().hex
                    up = await self.call("POST", "/driver/pod", files={"file": ("pod.jpg", photo_bytes(hash(pid) % 10**6), "image/jpeg")},
                                         data={"client_pod_id": pid, "stop_id": s["id"], "kind": "photo",
                                               "taken_at": now_iso(), "lat": target[0], "lng": target[1]})
                    if up.status_code == 200:
                        pod_ids.append(pid)
                evs.append({"type": "delivered", "stop_id": s["id"], "location": {"lat": target[0], "lng": target[1], "accuracy_m": 10},
                            "payload": {"recipient_name": random.choice(["Ibu", "Bapak", "Satpam", "Resepsionis"]),
                                        "pod_ids": pod_ids}})
                results = await self.events(*evs)
                print(f"[{self.name}] stop {s.get('order_ref') or s['id'][:8]} -> {[x['status'] for x in results]}")
            done_ids.add(s["id"])
            if not breaks_taken and len(done_ids) >= max(3, len(stops) // 2):
                breaks_taken = True
                await self.events({"type": "break_start", "payload": {"kind": "meal"}})
                await asyncio.sleep(1800 / self.args.speed)
                await self.events({"type": "break_end"})
        await self.drive_to(DEPOT)
        await self.events({"type": "shift_end"})
        print(f"[{self.name}] finished ({len(done_ids)} stops)")
        await self.client.aclose()


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", default="http://localhost:8000/api/v1")
    ap.add_argument("--drivers", type=int, default=12)
    ap.add_argument("--password", default="demo1234")
    ap.add_argument("--speed", type=float, default=20.0)
    ap.add_argument("--ping-interval", type=float, default=5.0, help="real seconds between pings")
    ap.add_argument("--fail-rate", type=float, default=0.05)
    args = ap.parse_args()
    drivers = [SimDriver(args.api, f"driver{i:02d}@demo.local", args.password, args) for i in range(1, args.drivers + 1)]
    await asyncio.gather(*(d.run() for d in drivers), return_exceptions=False)


if __name__ == "__main__":
    asyncio.run(main())
