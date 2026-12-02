#!/usr/bin/env python3
"""
Round-2 Expansion #4: Pure-Python asyncio 50-Lane Rapiscan TCP Traffic Simulator.

Runs with Python 3 standard library only (tested on python:3.14-alpine sharing
an OSCAR container's loopback network namespace via `--network container:<cid>`).

Binds strictly to loopback (127.0.0.1) on TCP ports 10001..10050 (configurable
via --ports) and emits wire-compatible Rapiscan ASCII telemetry:
  - Initial handshake on connect: SG1, SG2, SG3, SN1, SN2, TC, GB, NB
  - Idle 1 Hz background: GB / NB
  - Realistic staggered vehicle transits: SP -> GS / GA / NA / NS (5 Hz) -> GX
    generating ~2-3 occupancies/sec across 50 lanes (~10% gamma alarms including
    NORM-like uniform profiles, ~1% neutron / gamma+neutron alarms)
  - Periodic tamper transitions (TT held 4s -> TC)
  - Clean SIGTERM/SIGINT shutdown with JSON stats summary on stdout (and optional --stats-json)
"""

from __future__ import annotations

import argparse
import asyncio
import json
import random
import signal
import sys
import time
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Set, Tuple


def parse_ports_spec(spec: str) -> List[int]:
    ports: List[int] = []
    seen: Set[int] = set()
    for part in spec.split(","):
        tok = part.strip()
        if not tok:
            continue
        if "-" in tok:
            lo_s, hi_s = tok.split("-", 1)
            lo, hi = int(lo_s.strip()), int(hi_s.strip())
            if lo < 1024 or hi > 65535 or lo > hi:
                raise ValueError(f"Invalid port range {tok!r} (expected 1024..65535)")
            for p in range(lo, hi + 1):
                if p not in seen:
                    seen.add(p)
                    ports.append(p)
        else:
            p = int(tok)
            if p < 1024 or p > 65535:
                raise ValueError(f"Invalid port {p} (expected 1024..65535)")
            if p not in seen:
                seen.add(p)
                ports.append(p)
    if not ports:
        raise ValueError("No valid TCP ports parsed from --ports")
    return ports


@dataclass
class SimulatorStats:
    started_at_epoch: float = field(default_factory=time.time)
    started_monotonic: float = field(default_factory=time.monotonic)
    ports_bound: int = 0
    total_connections: int = 0
    active_connections: int = 0
    total_occupancies: int = 0
    clean_passes: int = 0
    gamma_alarms: int = 0
    norm_like_gamma_alarms: int = 0
    neutron_alarms: int = 0
    gamma_neutron_alarms: int = 0
    tamper_events: int = 0
    messages_sent: int = 0
    errors: int = 0

    def to_dict(self) -> Dict[str, object]:
        elapsed = max(0.001, time.monotonic() - self.started_monotonic)
        return {
            "startedAtEpoch": round(self.started_at_epoch, 3),
            "finishedAtEpoch": round(time.time(), 3),
            "durationSeconds": round(elapsed, 2),
            "portsBound": self.ports_bound,
            "totalConnections": self.total_connections,
            "activeConnections": self.active_connections,
            "totalOccupancies": self.total_occupancies,
            "cleanPasses": self.clean_passes,
            "gammaAlarms": self.gamma_alarms,
            "normLikeGammaAlarms": self.norm_like_gamma_alarms,
            "neutronAlarms": self.neutron_alarms,
            "gammaNeutronAlarms": self.gamma_neutron_alarms,
            "tamperEvents": self.tamper_events,
            "messagesSent": self.messages_sent,
            "actualOccPerSec": round(self.total_occupancies / elapsed, 3),
            "errors": self.errors,
        }


class RapiscanLaneServer:
    """Simulated single Rapiscan RPM TCP listener on 127.0.0.1:<port>."""

    def __init__(
        self,
        lane_index: int,
        port: int,
        host: str,
        rate_scale: float,
        gamma_alarm_rate: float,
        neutron_alarm_rate: float,
        tamper_interval_per_lane: float,
        seed: int,
        stats: SimulatorStats,
        stop_event: asyncio.Event,
    ) -> None:
        self.lane_index = lane_index
        self.port = port
        self.host = host
        self.rate_scale = max(0.01, rate_scale)
        self.gamma_alarm_rate = gamma_alarm_rate
        self.neutron_alarm_rate = neutron_alarm_rate
        self.tamper_interval_per_lane = tamper_interval_per_lane
        self.rng = random.Random(seed + lane_index * 1009)
        self.stats = stats
        self.stop_event = stop_event

        self.clients: Set[asyncio.StreamWriter] = set()
        self.server: Optional[asyncio.AbstractServer] = None
        self.occ_seq = 1000 + lane_index * 100
        self.tamper_active = False
        self.in_occupancy = False
        self.base_gamma = 182 + (lane_index % 13) * 2
        self._tasks: List[asyncio.Task[None]] = []

    async def start(self) -> None:
        self.server = await asyncio.start_server(
            self._handle_client,
            host=self.host,
            port=self.port,
            reuse_address=True,
        )
        self.stats.ports_bound += 1
        self._tasks.append(asyncio.create_task(self._background_loop(), name=f"bg-{self.port}"))
        self._tasks.append(asyncio.create_task(self._traffic_loop(), name=f"traffic-{self.port}"))
        if self.tamper_interval_per_lane > 0:
            self._tasks.append(asyncio.create_task(self._tamper_loop(), name=f"tamper-{self.port}"))

    async def stop(self) -> None:
        for t in self._tasks:
            t.cancel()
        if self._tasks:
            await asyncio.gather(*self._tasks, return_exceptions=True)
        self._tasks.clear()

        # If a transit was mid-flight at shutdown, emit GX cleanly before closing sockets
        if self.in_occupancy and self.clients:
            await self._broadcast(f"GX,{self.occ_seq},1000")
            self.in_occupancy = False

        for writer in list(self.clients):
            await self._drop_client(writer)

        if self.server is not None:
            self.server.close()
            try:
                await self.server.wait_closed()
            except Exception:
                pass
            self.server = None

    async def _send_line(self, writer: asyncio.StreamWriter, line: str) -> bool:
        try:
            writer.write((line + "\r\n").encode("ascii"))
            await asyncio.wait_for(writer.drain(), timeout=2.0)
            self.stats.messages_sent += 1
            return True
        except Exception:
            await self._drop_client(writer)
            return False

    async def _broadcast(self, line: str) -> None:
        if not self.clients:
            return
        dead: List[asyncio.StreamWriter] = []
        payload = (line + "\r\n").encode("ascii")
        for writer in list(self.clients):
            try:
                writer.write(payload)
                self.stats.messages_sent += 1
            except Exception:
                dead.append(writer)
        for writer in list(self.clients):
            if writer in dead:
                continue
            try:
                await asyncio.wait_for(writer.drain(), timeout=1.5)
            except Exception:
                dead.append(writer)
        for writer in dead:
            await self._drop_client(writer)

    async def _drop_client(self, writer: asyncio.StreamWriter) -> None:
        if writer in self.clients:
            self.clients.discard(writer)
            self.stats.active_connections = max(0, self.stats.active_connections - 1)
        try:
            writer.close()
            await asyncio.wait_for(writer.wait_closed(), timeout=0.5)
        except Exception:
            pass

    async def _handle_client(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        self.clients.add(writer)
        self.stats.total_connections += 1
        self.stats.active_connections += 1

        # Exact Rapiscan daily setup + tamper + initial background handshake
        handshake = [
            "SG1,50000,50,5,1,6.0",
            "SG2,4,0.05,3.00,1,NSIGMA,4.2.0",
            "SG3,0.05,3.00,30,1.0,2.1.4",
            "SN1,500,5,0.001,4.0,2,30",
            "SN2,0.10,3.00,0.10,3.00",
            "TT" if self.tamper_active else "TC",
            f"GB,{self.base_gamma},{self.base_gamma + 4},{self.base_gamma + 1},{self.base_gamma - 2}",
            "NB,1,0,1,0",
        ]
        for msg in handshake:
            ok = await self._send_line(writer, msg)
            if not ok:
                return

        # Keep reading until client closes or simulator shuts down
        try:
            while not self.stop_event.is_set():
                try:
                    data = await asyncio.wait_for(reader.read(256), timeout=2.0)
                    if not data:
                        break
                except asyncio.TimeoutError:
                    continue
        except asyncio.CancelledError:
            pass
        except Exception:
            self.stats.errors += 1
        finally:
            await self._drop_client(writer)

    async def _background_loop(self) -> None:
        # Stagger initial 1 Hz ticks slightly across lanes to avoid bursty wakes
        await self._interruptible_sleep((self.lane_index % 20) * 0.05)
        try:
            while not self.stop_event.is_set():
                if self.clients and not self.in_occupancy:
                    j1 = self.rng.randint(-4, 4)
                    j2 = self.rng.randint(-4, 4)
                    j3 = self.rng.randint(-4, 4)
                    j4 = self.rng.randint(-4, 4)
                    bg = self.base_gamma
                    await self._broadcast(f"GB,{bg + j1},{bg + 3 + j2},{bg + 1 + j3},{bg - 2 + j4}")
                    n1 = 1 if self.rng.random() < 0.55 else 0
                    n2 = 1 if self.rng.random() < 0.45 else 0
                    n3 = 1 if self.rng.random() < 0.50 else 0
                    n4 = 1 if self.rng.random() < 0.40 else 0
                    await self._broadcast(f"NB,{n1},{n2},{n3},{n4}")
                await self._interruptible_sleep(1.0)
        except asyncio.CancelledError:
            pass

    async def _traffic_loop(self) -> None:
        # Across 50 lanes, mean inter-arrival = 20.0s / rate_scale => ~2.5 occ/s total!
        mean_interval = 20.0 / self.rate_scale
        # Evenly stagger first arrival across lanes so traffic starts smoothly right away
        initial_delay = (self.lane_index / 50.0) * mean_interval + self.rng.uniform(0.2, 1.5)
        await self._interruptible_sleep(initial_delay)
        try:
            while not self.stop_event.is_set():
                if self.clients:
                    await self._run_single_transit()
                wait_s = max(1.2, self.rng.expovariate(1.0 / mean_interval))
                await self._interruptible_sleep(wait_s)
        except asyncio.CancelledError:
            pass

    async def _run_single_transit(self) -> None:
        self.in_occupancy = True
        self.occ_seq += 1
        occ_num = self.occ_seq
        try:
            # Classify transit outcome
            roll = self.rng.random()
            if roll < self.neutron_alarm_rate * 0.35:
                kind = "gamma_neutron_alarm"
            elif roll < self.neutron_alarm_rate:
                kind = "neutron_alarm"
            elif roll < self.neutron_alarm_rate + self.gamma_alarm_rate:
                kind = "norm_gamma" if self.rng.random() < 0.30 else "gamma_alarm"
            else:
                kind = "clean"

            speed_mph = round(self.rng.uniform(6.5, 14.5), 1)
            speed_kph = round(speed_mph * 1.60934, 1)
            speed_time = round(max(0.25, 5.0 / speed_mph), 2)
            await self._broadcast(f"SP,{speed_time},{speed_mph},{speed_kph}")

            ticks = self.rng.randint(15, 21)
            peak_start = ticks // 4
            peak_end = (ticks * 3) // 4

            for i in range(ticks):
                if self.stop_event.is_set():
                    break
                in_peak = peak_start <= i <= peak_end
                if kind == "clean":
                    await self._broadcast(
                        f"GS,{36 + self.rng.randint(0, 4)},{37 + self.rng.randint(0, 4)},"
                        f"{36 + self.rng.randint(0, 4)},{35 + self.rng.randint(0, 4)}"
                    )
                    if i % 5 == 0:
                        await self._broadcast("NS,0,1,0,0")
                elif kind == "gamma_alarm":
                    if in_peak:
                        peak = self.rng.randint(520, 790) if (peak_start + 2 <= i <= peak_end - 2) else self.rng.randint(240, 360)
                        await self._broadcast(f"GA,{peak},{45 + self.rng.randint(0, 12)},{42 + self.rng.randint(0, 8)},{40 + self.rng.randint(0, 8)}")
                    else:
                        await self._broadcast("GS,38,39,37,38")
                    if i % 5 == 0:
                        await self._broadcast("NS,1,0,0,1")
                elif kind == "norm_gamma":
                    if in_peak:
                        base_n = self.rng.randint(122, 146)
                        await self._broadcast(
                            f"GA,{base_n},{base_n + self.rng.randint(-4, 4)},"
                            f"{base_n + self.rng.randint(-4, 4)},{base_n + self.rng.randint(-4, 4)}"
                        )
                    else:
                        await self._broadcast("GS,39,40,38,39")
                    if i % 5 == 0:
                        await self._broadcast("NS,0,1,0,0")
                elif kind == "neutron_alarm":
                    await self._broadcast("GS,40,41,39,40")
                    if in_peak:
                        await self._broadcast(
                            f"NA,{self.rng.randint(15, 24)},{self.rng.randint(14, 22)},"
                            f"{self.rng.randint(16, 25)},{self.rng.randint(13, 21)}"
                        )
                    elif i % 5 == 0:
                        await self._broadcast("NS,1,0,1,0")
                else:  # gamma_neutron_alarm
                    if in_peak:
                        await self._broadcast(
                            f"GA,{self.rng.randint(600, 840)},{54 + self.rng.randint(0, 15)},"
                            f"{48 + self.rng.randint(0, 10)},{44 + self.rng.randint(0, 8)}"
                        )
                        if i % 2 == 0:
                            await self._broadcast(
                                f"NA,{self.rng.randint(18, 28)},{self.rng.randint(16, 25)},"
                                f"{self.rng.randint(19, 27)},{self.rng.randint(15, 24)}"
                            )
                    else:
                        await self._broadcast("GS,39,38,38,37")

                await self._interruptible_sleep(0.195)

            await self._broadcast(f"GX,{occ_num},1000")
            self.stats.total_occupancies += 1
            if kind == "clean":
                self.stats.clean_passes += 1
            elif kind == "gamma_alarm":
                self.stats.gamma_alarms += 1
            elif kind == "norm_gamma":
                self.stats.gamma_alarms += 1
                self.stats.norm_like_gamma_alarms += 1
            elif kind == "neutron_alarm":
                self.stats.neutron_alarms += 1
            else:
                self.stats.gamma_neutron_alarms += 1
        finally:
            self.in_occupancy = False

    async def _tamper_loop(self) -> None:
        # Spread tamper tests across lanes sparsely (~1 fleet-wide tamper every ~60s)
        initial = self.rng.uniform(15.0, self.tamper_interval_per_lane)
        await self._interruptible_sleep(initial)
        try:
            while not self.stop_event.is_set():
                if self.clients and not self.in_occupancy:
                    self.tamper_active = True
                    await self._broadcast("TT")
                    self.stats.tamper_events += 1
                    await self._interruptible_sleep(4.0)
                    self.tamper_active = False
                    await self._broadcast("TC")
                wait_s = max(30.0, self.rng.expovariate(1.0 / self.tamper_interval_per_lane))
                await self._interruptible_sleep(wait_s)
        except asyncio.CancelledError:
            pass

    async def _interruptible_sleep(self, seconds: float) -> None:
        try:
            await asyncio.wait_for(self.stop_event.wait(), timeout=max(0.0, seconds))
        except asyncio.TimeoutError:
            pass


async def run_simulator(args: argparse.Namespace) -> Dict[str, object]:
    if args.host not in ("127.0.0.1", "localhost", "::1"):
        raise ValueError(f"SAFETY BLOCK: Rapiscan simulator only binds loopback, got --host={args.host!r}")

    ports = parse_ports_spec(args.ports)
    stats = SimulatorStats()
    stop_event = asyncio.Event()
    loop = asyncio.get_running_loop()

    def _request_stop(signame: str) -> None:
        print(f"[sim-50lane] Received {signame}; shutting down cleanly...", file=sys.stderr, flush=True)
        stop_event.set()

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, _request_stop, sig.name)
        except NotImplementedError:
            pass

    # Fleet tamper rate: 1 event every `tamper_interval_seconds` across all lanes
    tamper_per_lane = (
        args.tamper_interval_seconds * len(ports) if args.tamper_interval_seconds > 0 else 0.0
    )

    lanes: List[RapiscanLaneServer] = [
        RapiscanLaneServer(
            lane_index=idx,
            port=port,
            host=args.host,
            rate_scale=args.rate_scale,
            gamma_alarm_rate=args.gamma_alarm_rate,
            neutron_alarm_rate=args.neutron_alarm_rate,
            tamper_interval_per_lane=tamper_per_lane,
            seed=args.seed,
            stats=stats,
            stop_event=stop_event,
        )
        for idx, port in enumerate(ports)
    ]

    try:
        for lane in lanes:
            await lane.start()
        print(
            f"[sim-50lane] Listening on {args.host}:{ports[0]}..{ports[-1]} "
            f"({len(ports)} lanes, rate_scale={args.rate_scale}, duration={args.duration_seconds}s)",
            file=sys.stderr,
            flush=True,
        )

        deadline = (time.monotonic() + args.duration_seconds) if args.duration_seconds > 0 else None
        next_log = time.monotonic() + max(5.0, args.status_interval)

        while not stop_event.is_set():
            now = time.monotonic()
            if deadline is not None and now >= deadline:
                stop_event.set()
                break
            if now >= next_log:
                snap = stats.to_dict()
                print(
                    f"[sim-50lane] t={snap['durationSeconds']}s conns={snap['activeConnections']} "
                    f"occ={snap['totalOccupancies']} ({snap['actualOccPerSec']}/s) "
                    f"gamma={snap['gammaAlarms']} neutron={snap['neutronAlarms']} "
                    f"gn={snap['gammaNeutronAlarms']} tamper={snap['tamperEvents']}",
                    file=sys.stderr,
                    flush=True,
                )
                next_log = now + max(5.0, args.status_interval)
            wait_step = 0.5
            if deadline is not None:
                wait_step = min(wait_step, max(0.05, deadline - now))
            try:
                await asyncio.wait_for(stop_event.wait(), timeout=wait_step)
            except asyncio.TimeoutError:
                pass
    finally:
        await asyncio.gather(*(lane.stop() for lane in lanes), return_exceptions=True)

    summary = stats.to_dict()
    if args.stats_json:
        tmp = args.stats_json + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(summary, f, indent=2)
            f.write("\n")
        import os

        os.replace(tmp, args.stats_json)
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="50-Lane Rapiscan Loopback Traffic Simulator (Python stdlib asyncio)")
    parser.add_argument("--host", default="127.0.0.1", help="Loopback bind host (default: 127.0.0.1)")
    parser.add_argument("--ports", default="10001-10050", help="TCP port range or comma list (default: 10001-10050)")
    parser.add_argument("--duration-seconds", type=float, default=0.0, help="Run duration in seconds (0 = until SIGTERM/SIGINT)")
    parser.add_argument("--rate-scale", type=float, default=1.0, help="Occupancy rate multiplier (1.0 = ~2.5 occ/s across 50 lanes)")
    parser.add_argument("--gamma-alarm-rate", type=float, default=0.10, help="Fraction of occupancies producing gamma alarms (default: 0.10)")
    parser.add_argument("--neutron-alarm-rate", type=float, default=0.01, help="Fraction of occupancies producing neutron/G+N alarms (default: 0.01)")
    parser.add_argument("--tamper-interval-seconds", type=float, default=60.0, help="Mean fleet-wide tamper interval in seconds (0 = disabled)")
    parser.add_argument("--seed", type=int, default=404, help="PRNG seed for reproducible traffic")
    parser.add_argument("--status-interval", type=float, default=30.0, help="Seconds between stderr progress snapshots")
    parser.add_argument("--stats-json", default="", help="Optional path to write final JSON summary")
    args = parser.parse_args()

    summary = asyncio.run(run_simulator(args))
    print(json.dumps(summary, indent=2), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
