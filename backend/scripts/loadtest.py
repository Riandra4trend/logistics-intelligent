"""Load tests for two PRD NFRs against a running API.

    python scripts/loadtest.py qc   --rate 50 --seconds 20      # dark-store allocation ≤ 2 s p95 at 50 orders/s
    python scripts/loadtest.py gps  --rate 34 --seconds 20      # 500 vehicles × 1 ping / 15 s ≈ 34 pings/s

Reports achieved throughput and latency percentiles. GPS mode uses the demo drivers (driver01..12), puts them on
duty and spreads the pings across them.
"""
from __future__ import annotations

import argparse
import asyncio
import random
import statistics
import time
import uuid
from datetime import datetime, timezone

import httpx

ERRORS: list[str] = []  # first error details, printed with the summary


def pct(values: list[float], p: float) -> float:
    if not values:
        return float("nan")
    values = sorted(values)
    return values[min(len(values) - 1, int(round(p / 100 * (len(values) - 1))))]


async def login(c: httpx.AsyncClient, api: str, email: str) -> dict:
    r = await c.post(f"{api}/auth/login", json={"email": email, "password": "demo1234"})
    r.raise_for_status()
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def run(rate: float, seconds: float, make_request) -> list[tuple[float, int]]:
    results: list[tuple[float, int]] = []
    tasks = []
    start = time.perf_counter()
    n = int(rate * seconds)

    async def one(k: int):
        t0 = time.perf_counter()
        try:
            status = await make_request(k)
        except Exception as exc:
            status = 0
            ERRORS.append(f"{type(exc).__name__}: {exc}")
        results.append((time.perf_counter() - t0, status))

    for k in range(n):
        target = start + k / rate
        delay = target - time.perf_counter()
        if delay > 0:
            await asyncio.sleep(delay)
        tasks.append(asyncio.create_task(one(k)))
    await asyncio.gather(*tasks)
    elapsed = time.perf_counter() - start
    lat = [r[0] * 1000 for r in results if 200 <= r[1] < 300]
    errors = sum(1 for r in results if not 200 <= r[1] < 300)
    print(f"requests={n} ok={len(lat)} errors={errors} achieved={n / elapsed:.1f}/s  "
          f"p50={pct(lat, 50):.0f}ms p95={pct(lat, 95):.0f}ms p99={pct(lat, 99):.0f}ms max={max(lat or [0]):.0f}ms "
          f"mean={statistics.mean(lat) if lat else float('nan'):.0f}ms")
    for detail in sorted(set(ERRORS))[:5]:
        print("  error:", detail)
    return results


async def qc(api: str, rate: float, seconds: float) -> None:
    async with httpx.AsyncClient(timeout=30, limits=httpx.Limits(max_connections=200)) as c:
        h = await login(c, api, "ops@demo.local")
        sites = (await c.get(f"{api}/network/sites", params={"kind": "dark_store"}, headers=h)).json()
        skus = [s["code"] for s in (await c.get(f"{api}/network/skus", headers=h)).json() if s["temp_zone"] == "dry"]
        # top up stock so the test measures allocation, not stock-outs
        rows = [{"site_code": s["code"], "sku_code": k, "on_hand": 100000} for s in sites for k in skus]
        await c.post(f"{api}/network/inventory", headers=h, json={
            "source": "manual", "snapshot_at": datetime.now(timezone.utc).isoformat(), "rows": rows})

        async def req(k: int) -> int:
            s = random.choice(sites)
            body = {"external_ref": f"LT-{uuid.uuid4().hex[:10]}",
                    "location": {"lat": s["location"]["lat"] + random.uniform(-0.015, 0.015),
                                 "lng": s["location"]["lng"] + random.uniform(-0.015, 0.015)},
                    "items": [{"sku_code": random.choice(skus), "qty": random.randint(1, 3)} for _ in range(random.randint(1, 4))]}
            r = await c.post(f"{api}/network/qc/orders", json=body, headers=h)
            return r.status_code
        await run(rate, seconds, req)


async def gps(api: str, rate: float, seconds: float) -> None:
    async with httpx.AsyncClient(timeout=30, limits=httpx.Limits(max_connections=200)) as c:
        drivers = []
        for i in range(1, 13):
            h = await login(c, api, f"driver{i:02d}@demo.local")
            me = (await c.get(f"{api}/driver/me", headers=h)).json()
            await c.post(f"{api}/driver/events", headers=h, json={"events": [{
                "client_event_id": uuid.uuid4().hex, "type": "shift_start",
                "occurred_at": datetime.now(timezone.utc).isoformat(),
                "payload": {"consent_version": me["consent"]["required_version"]}}]})
            drivers.append(h)
        pos = {k: [-6.93 + random.uniform(-0.05, 0.05), 107.66 + random.uniform(-0.05, 0.05)] for k in range(len(drivers))}

        async def req(k: int) -> int:
            d = k % len(drivers)
            pos[d][0] += 0.0002
            r = await c.post(f"{api}/driver/pings", headers=drivers[d], json={"pings": [{
                "ts": datetime.now(timezone.utc).isoformat(), "lat": pos[d][0], "lng": pos[d][1], "speed_mps": 7.5}]})
            if r.status_code >= 300 or not r.json().get("accepted"):
                ERRORS.append(f"{r.status_code} {r.text[:200]}")
                return r.status_code if r.status_code >= 300 else 409
            return r.status_code
        await run(rate, seconds, req)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["qc", "gps"])
    ap.add_argument("--api", default="http://localhost:8000/api/v1")
    ap.add_argument("--rate", type=float, default=50)
    ap.add_argument("--seconds", type=float, default=20)
    a = ap.parse_args()
    asyncio.run(qc(a.api, a.rate, a.seconds) if a.mode == "qc" else gps(a.api, a.rate, a.seconds))


if __name__ == "__main__":
    main()
