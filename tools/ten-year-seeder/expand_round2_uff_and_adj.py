#!/usr/bin/env python3
"""
Round-2 Expansion #1: 55,000-File Cargo UFF + Multi-MB ANSI N42.42 Spectra
& Secondary-Inspection Adjudication Attachments.

Features:
  1. Zero-copy Linux Btrfs FICLONE (ioctl 0x40049409) of 4 KiB-aligned
     stored-entry ZIP prefixes built from real WCO UFF 2.0 & 3.0.0 archives,
     generating +43,000 valid .uff files across 2020/01/01..2026/12/01
     alongside the existing 12,000 (reaching 55,000 total .uff archives with
     < 4 GiB physical Btrfs delta).
  2. Unique deflated <uuid>.xml per archive (rewritten Id, ScannerId,
     TimeStamp, ScannerCaseId, ContainerNum, CCR OcrResult, including
     recurring container EGHU3972694 and 1-char OCR fuzzy variants across
     Years 2020-2026) + valid PKWARE Central Directory & EOCD, with
     --verify-sample zipfile.ZipFile.testzip() integrity verification and
     guaranteed cleanup of temporary .prefix-templates/.
  3. 120 genuine 2-10 MiB multi-interval ANSI N42.42 (RadInstrumentData) XML
     spectra (2,048 channels; Cs-137, K-40, Ra-226, Th-232, Co-60, I-131
     photopeaks) + 250 realistic secondary-inspection attachments (PDFs,
     JPEGs, .uffref.json) under /mnt/oscar-10yr/@oscar_state/files/adjudication/
     (10001:10001, 0644).
  4. Optional --link-pg step linking 24 multi-MB .n42 + secondary attachment
     sets onto real Year-1..Year-10 escalation-drill oscar.cmd adjudication
     records in PostgreSQL and writing round2-ground-truth.json.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import fcntl
import glob
import hashlib
import json
import math
import os
import random
import re
import shutil
import signal
import struct
import subprocess
import sys
import time
import uuid
import xml.etree.ElementTree as ET
import zipfile
import zlib
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

FICLONE_IOCTL = 0x40049409
PAGE_SIZE = 4096
CONFINE_ROOT = os.environ.get("OSCAR_10YR_CONFINE_ROOT", "").rstrip("/")
CONFINE_ALLOWED_PREFIX = os.environ.get("OSCAR_10YR_CONFINE_PREFIX", "").rstrip("/")

ROUND2_UUID_NS = uuid.UUID("7f3b5c42-9c8a-4e21-8b76-404c0ffee001")

SCANNER_IDS = (
    "EAGLE-P60-LANE01",
    "EAGLE-P60-LANE02",
    "EAGLE-M60-LANE03",
    "HCVM-G60-LANE04",
)

RECURRING_CONTAINER = "EGHU3972694"
# Deliberate 1-character OCR confusable variants of EGHU3972694 (distance = 1)
RECURRING_FUZZY_VARIANTS = (
    "EGHU3972699",  # 4 -> 9
    "EGHU3972684",  # 9 -> 8
    "EGHU3972894",  # 6 -> 8
    "EGHV3972694",  # U -> V
    "EGHU3972690",  # 4 -> 0
    "EGHU3872694",  # 9 -> 8
    "E6HU3972694",  # G -> 6
    "EGHU397Z694",  # 2 -> Z
)

FREQUENT_CONTAINERS = (
    "EGHU3972694",
    "SCFU8572724",
    "MSMU8421903",
    "APZU4819205",
    "CMAU6129481",
    "HLXU2949791",
    "NYKU8887061",
    "TCLU3168716",
    "EITU6958617",
    "MAEU9358522",
    "ZIMU1107158",
    "MSKU7483210",
    "OOLU5218493",
    "HLCU9104528",
    "TRHU6392817",
)

ISO_OWNER_PREFIXES = (
    "MSKU", "CMAU", "HLXU", "NYKU", "TCLU", "EITU", "MAEU", "ZIMU",
    "OOLU", "HLCU", "TRHU", "CAIU", "GESU", "TEMU", "TGHU", "SEGU",
    "BMOU", "FCIU", "MEDU", "PONU", "SUDU", "UETU", "WHLU", "YMLU",
)

RE_ROOT_ID = re.compile(r"<Id>[^<]*</Id>")
RE_SCANNER_ID = re.compile(r"<(Identifier|ScannerId)>[^<]*</\1>")
RE_TIMESTAMP = re.compile(r"<(TimeStamp|Timestamp|ScanStartDateTime|StartTime)>[^<]*</\1>")
RE_SCANNER_CASE = re.compile(r"<ScannerCaseId>[^<]*</ScannerCaseId>")
RE_CONTAINER_NUM = re.compile(r"<ContainerNum>[^<]*</ContainerNum>|<ContainerNum\s*/>")
RE_CCR_OCR = re.compile(
    r"(<OcrResult\b[^>]*>(?:(?!</OcrResult>).)*?<OcrType>\s*CCR\s*</OcrType>(?:(?!</OcrResult>).)*?<Value>)([^<]*)(</Value>)",
    re.DOTALL,
)

# Realistic isotope gamma-ray photopeaks (keV, relative intensity, FWHM keV)
ISOTOPE_PROFILES: Dict[str, Dict[str, object]] = {
    "Cs-137": {
        "category": "IND",
        "peaks": [(32.1, 0.14, 4.0), (661.66, 1.00, 18.0)],
        "dose_usvh": 1.85,
        "desc": "Industrial Cs-137 sealed calibration / radiography check source",
    },
    "K-40": {
        "category": "NORM",
        "peaks": [(1460.82, 1.00, 32.0)],
        "dose_usvh": 0.42,
        "desc": "Naturally occurring K-40 potassium-rich cargo (potash / fertilizer)",
    },
    "Ra-226": {
        "category": "NORM",
        "peaks": [
            (186.21, 0.25, 11.0),
            (295.22, 0.48, 13.0),
            (351.93, 0.78, 14.0),
            (609.31, 1.00, 18.0),
            (1120.29, 0.36, 26.0),
            (1764.49, 0.42, 36.0),
        ],
        "dose_usvh": 0.94,
        "desc": "NORM Ra-226 decay chain in ceramic / mineral cargo",
    },
    "Th-232": {
        "category": "NORM",
        "peaks": [
            (238.63, 0.85, 12.0),
            (583.19, 0.72, 17.5),
            (911.20, 0.65, 22.5),
            (968.97, 0.38, 23.5),
            (2614.53, 1.00, 48.0),
        ],
        "dose_usvh": 1.12,
        "desc": "NORM Th-232 progeny in granite slabs / refractory brick",
    },
    "Co-60": {
        "category": "IND",
        "peaks": [(1173.23, 0.96, 27.0), (1332.49, 1.00, 29.5)],
        "dose_usvh": 3.40,
        "desc": "Industrial Co-60 radiography / metallurgy source check",
    },
    "I-131": {
        "category": "MED",
        "peaks": [(284.31, 0.12, 12.5), (364.49, 1.00, 14.5), (636.99, 0.14, 18.5)],
        "dose_usvh": 2.25,
        "desc": "Medical I-131 thyroid therapy patient / radiopharmaceutical shipment",
    },
}
ISOTOPE_NAMES = tuple(ISOTOPE_PROFILES.keys())


@dataclass(frozen=True)
class PrefixTemplate:
    idx: int
    version: str
    prefix_path: str
    prefix_size: int
    prefix_entry_count: int
    prefix_cd_bytes: bytes
    xml_template: str


def assert_safe_fixture_path(path_str: str, label: str) -> Path:
    """When OSCAR_10YR_CONFINE_ROOT/PREFIX are set, strictly confine paths inside the fixture subfolder."""
    raw = os.path.abspath(os.path.expanduser(path_str))
    resolved = os.path.realpath(raw)
    if CONFINE_ROOT and CONFINE_ALLOWED_PREFIX:
        for candidate in (raw, resolved):
            if candidate == CONFINE_ROOT or candidate.startswith(CONFINE_ROOT + "/"):
                if candidate != CONFINE_ALLOWED_PREFIX and not candidate.startswith(CONFINE_ALLOWED_PREFIX + "/"):
                    raise ValueError(
                        f"SAFETY BLOCK: {label} ({candidate}) touches {CONFINE_ROOT} outside "
                        f"{CONFINE_ALLOWED_PREFIX}/"
                    )
    return Path(raw)


def dos_datetime_from_dt(dt: datetime) -> Tuple[int, int]:
    year = max(1980, min(2107, dt.year))
    dos_time = (dt.hour << 11) | (dt.minute << 5) | (dt.second // 2)
    dos_date = ((year - 1980) << 9) | (dt.month << 5) | dt.day
    return dos_time, dos_date


def iso6346_check_digit(prefix10: str) -> str:
    """Compute ISO 6346 check digit for 4-letter owner/category + 6-digit serial."""
    letter_vals: Dict[str, int] = {}
    val = 10
    for ch in "ABCDEFGHIJKLMNOPQRSTUVWXYZ":
        if val % 11 == 0:
            val += 1
        letter_vals[ch] = val
        val += 1
    total = 0
    for idx, ch in enumerate(prefix10):
        num = int(ch) if ch.isdigit() else letter_vals[ch]
        total += num * (1 << idx)
    rem = total % 11
    return "0" if rem == 10 else str(rem)


def generate_iso6346(rng: random.Random) -> str:
    owner = ISO_OWNER_PREFIXES[rng.randrange(len(ISO_OWNER_PREFIXES))]
    serial = f"{rng.randrange(100000, 999999):06d}"
    stem = owner + serial
    return stem + iso6346_check_digit(stem)


def rewrite_uff_xml(
    xml_text: str,
    uff_uuid: str,
    scanner_id: str,
    scan_ts: str,
    container_num: str,
    seq_num: int,
) -> str:
    """Rewrite UFF 2.0 / 3.0.0 XML metadata while preserving internal EventId asset folder URIs."""
    day_compact = scan_ts[:10].replace("-", "")
    case_id = f"{scanner_id}-{day_compact}-{seq_num % 99999:05d}"

    # On UFF 3.0.0, rewrite root <Id>; leave <Target><EventId> & <Scan><EventId> intact
    # so stored event-<EventId>/xray1.tif & manifest1.pdf URIs stay 100% resolvable.
    out = RE_ROOT_ID.sub(f"<Id>{uff_uuid}</Id>", xml_text, count=1)
    out = RE_SCANNER_ID.sub(lambda m: f"<{m.group(1)}>{scanner_id}</{m.group(1)}>", out)
    out = RE_TIMESTAMP.sub(lambda m: f"<{m.group(1)}>{scan_ts}</{m.group(1)}>", out)
    out = RE_SCANNER_CASE.sub(f"<ScannerCaseId>{case_id}</ScannerCaseId>", out, count=1)
    if container_num:
        out = RE_CONTAINER_NUM.sub(f"<ContainerNum>{container_num}</ContainerNum>", out, count=1)
        out = RE_CCR_OCR.sub(lambda m: f"{m.group(1)}{container_num}{m.group(3)}", out)
    else:
        out = RE_CONTAINER_NUM.sub("<ContainerNum/>", out, count=1)
        out = RE_CCR_OCR.sub(lambda m: f"{m.group(1)}{m.group(3)}", out)
    return out


def discover_source_templates(templates_dir: Path, max_per_version: int) -> Tuple[List[Path], List[Path]]:
    v2_paths: List[Path] = []
    v3_paths: List[Path] = []
    candidates = sorted(glob.glob(str(templates_dir / "**" / "*.uff"), recursive=True))
    if not candidates:
        candidates = sorted(glob.glob(str(templates_dir / "smb-date-archive" / "**" / "*.uff"), recursive=True))
    for p_str in candidates:
        try:
            with zipfile.ZipFile(p_str, "r") as zf:
                names = zf.namelist()
                has_root_xml = any("/" not in n and n.lower().endswith(".xml") for n in names)
                if not has_root_xml:
                    continue
                ver = zf.read("version").decode("utf-8", errors="ignore").strip() if "version" in names else "2.0"
                if ver.startswith("3"):
                    if len(v3_paths) < max_per_version:
                        v3_paths.append(Path(p_str))
                else:
                    if len(v2_paths) < max_per_version:
                        v2_paths.append(Path(p_str))
                if len(v2_paths) >= max_per_version and len(v3_paths) >= max_per_version:
                    break
        except Exception:
            continue
    if not v2_paths and not v3_paths:
        raise RuntimeError(f"No valid WCO UFF 2.0/3.0.0 templates found under {templates_dir}")
    return (v2_paths or v3_paths), (v3_paths or v2_paths)


def build_aligned_prefix_template(
    idx: int,
    version: str,
    src_path: Path,
    prefix_dir: Path,
) -> PrefixTemplate:
    """
    Build a 4 KiB-aligned stored-entry ZIP prefix file from a real .uff archive.

    All non-XML entries (version, preview.jpg, event-*/xray*.tif, hemd*.png,
    manifest*.pdf, ccr/lpr JPGs) are written STORED (method=0) into the prefix
    file. The first entry's Local File Header extra field carries a standard
    0x5850 padding block so the prefix terminates on an exact 4096-byte page
    boundary, allowing Btrfs FICLONE + append at offset `prefix_size` with
    zero CoW splits of the shared image extents.
    """
    entries: List[Tuple[str, bytes, int, int, int]] = []
    xml_template = ""

    with zipfile.ZipFile(src_path, "r") as zin:
        for info in zin.infolist():
            data = zin.read(info.filename)
            if "/" not in info.filename and info.filename.lower().endswith(".xml") and not xml_template:
                xml_template = data.decode("utf-8", errors="replace")
                continue
            dos_time, dos_date = dos_datetime_from_dt(datetime(*info.date_time))
            ext_attr = info.external_attr
            entries.append((info.filename, data, dos_time, dos_date, ext_attr))

    if not xml_template:
        raise RuntimeError(f"Template {src_path} is missing root <uuid>.xml")
    if not entries:
        raise RuntimeError(f"Template {src_path} has no stored asset entries")

    # Compute raw byte size of all stored entries without alignment padding
    raw_total = 0
    for name, data, _dt, _dd, _ea in entries:
        name_b = name.encode("utf-8")
        raw_total += 30 + len(name_b) + len(data)

    rem = raw_total % PAGE_SIZE
    pad = 0 if rem == 0 else (PAGE_SIZE - rem)
    if 0 < pad < 4:
        pad += PAGE_SIZE
    first_extra = b"" if pad == 0 else (struct.pack("<HH", 0x5850, pad - 4) + (b"\x00" * (pad - 4)))

    prefix_path = prefix_dir / f"tpl_{idx:03d}_v{version.replace('.', '_')}.prefix"
    cd_chunks: List[bytes] = []
    offset = 0

    with open(prefix_path, "wb") as fout:
        for e_idx, (name, data, dos_time, dos_date, ext_attr) in enumerate(entries):
            name_b = name.encode("utf-8")
            extra_b = first_extra if e_idx == 0 else b""
            crc = zlib.crc32(data) & 0xFFFFFFFF
            size = len(data)
            lfh = struct.pack(
                "<IHHHHHIIIHH",
                0x04034B50,
                20,
                0x0800,
                0,  # STORED
                dos_time,
                dos_date,
                crc,
                size,
                size,
                len(name_b),
                len(extra_b),
            )
            fout.write(lfh)
            fout.write(name_b)
            if extra_b:
                fout.write(extra_b)
            if data:
                fout.write(data)

            cd_hdr = struct.pack(
                "<IHHHHHHIIIHHHHHII",
                0x02014B50,
                (3 << 8) | 20,
                20,
                0x0800,
                0,  # STORED
                dos_time,
                dos_date,
                crc,
                size,
                size,
                len(name_b),
                0,  # extra len in CD = 0 (APPNOTE 4.4.11 compliant)
                0,
                0,
                0,
                ext_attr,
                offset,
            ) + name_b
            cd_chunks.append(cd_hdr)
            offset += len(lfh) + len(name_b) + len(extra_b) + size

    if offset % PAGE_SIZE != 0:
        raise AssertionError(f"Prefix {prefix_path} size {offset} is not 4 KiB aligned!")

    return PrefixTemplate(
        idx=idx,
        version=version,
        prefix_path=str(prefix_path),
        prefix_size=offset,
        prefix_entry_count=len(entries),
        prefix_cd_bytes=b"".join(cd_chunks),
        xml_template=xml_template,
    )


def clone_uff_batch(
    task: Tuple[
        List[Tuple[int, str, str, str, str, str, int]],
        List[PrefixTemplate],
        List[PrefixTemplate],
        str,
        bool,
    ]
) -> Tuple[int, int, int]:
    """
    Worker process: clones aligned prefixes via Btrfs FICLONE and appends
    unique deflated <uuid>.xml + Central Directory + EOCD at exact 4 KiB offset.
    """
    batch, v2_templates, v3_templates, out_root, allow_copy_fallback = task
    written = 0
    logical_bytes = 0
    tail_bytes = 0

    # Keep prefix template file descriptors open inside this worker for maximum speed
    open_fds: Dict[str, int] = {}
    created_dirs: set[str] = set()

    try:
        for tpl in v2_templates + v3_templates:
            if tpl.prefix_path not in open_fds:
                open_fds[tpl.prefix_path] = os.open(tpl.prefix_path, os.O_RDONLY)

        for seq_num, uff_uuid, scan_ts, scanner_id, container_num, uff_ver, ts_epoch in batch:
            yyyy, mm, dd = scan_ts[0:4], scan_ts[5:7], scan_ts[8:10]
            dst_dir = os.path.join(out_root, yyyy, mm, dd, scanner_id)
            if dst_dir not in created_dirs:
                os.makedirs(dst_dir, exist_ok=True)
                created_dirs.add(dst_dir)
            dst_path = os.path.join(dst_dir, f"{uff_uuid}.uff")

            pool = v3_templates if uff_ver.startswith("3") else v2_templates
            tpl = pool[seq_num % len(pool)]
            src_fd = open_fds[tpl.prefix_path]

            xml_str = rewrite_uff_xml(
                tpl.xml_template,
                uff_uuid,
                scanner_id,
                scan_ts,
                container_num,
                seq_num,
            )
            xml_bytes = xml_str.encode("utf-8")
            xml_crc = zlib.crc32(xml_bytes) & 0xFFFFFFFF
            comp = zlib.compressobj(level=6, method=zlib.DEFLATED, wbits=-zlib.MAX_WBITS)
            comp_xml = comp.compress(xml_bytes) + comp.flush()

            xml_name_b = f"{uff_uuid}.xml".encode("utf-8")
            dt = datetime.fromtimestamp(ts_epoch, tz=timezone.utc)
            dos_time, dos_date = dos_datetime_from_dt(dt)

            xml_lfh = (
                struct.pack(
                    "<IHHHHHIIIHH",
                    0x04034B50,
                    20,
                    0x0800,
                    8,  # DEFLATED
                    dos_time,
                    dos_date,
                    xml_crc,
                    len(comp_xml),
                    len(xml_bytes),
                    len(xml_name_b),
                    0,
                )
                + xml_name_b
                + comp_xml
            )

            xml_cd = (
                struct.pack(
                    "<IHHHHHHIIIHHHHHII",
                    0x02014B50,
                    (3 << 8) | 20,
                    20,
                    0x0800,
                    8,  # DEFLATED
                    dos_time,
                    dos_date,
                    xml_crc,
                    len(comp_xml),
                    len(xml_bytes),
                    len(xml_name_b),
                    0,
                    0,
                    0,
                    0,
                    0o100644 << 16,
                    tpl.prefix_size,
                )
                + xml_name_b
            )

            cd_offset = tpl.prefix_size + len(xml_lfh)
            cd_bytes = tpl.prefix_cd_bytes + xml_cd
            total_entries = tpl.prefix_entry_count + 1
            eocd = struct.pack(
                "<IHHHHIIH",
                0x06054B50,
                0,
                0,
                total_entries,
                total_entries,
                len(cd_bytes),
                cd_offset,
                0,
            )
            tail = xml_lfh + cd_bytes + eocd

            dst_fd = os.open(dst_path, os.O_RDWR | os.O_CREAT | os.O_TRUNC, 0o644)
            try:
                try:
                    fcntl.ioctl(dst_fd, FICLONE_IOCTL, src_fd)
                except OSError as exc:
                    if not allow_copy_fallback:
                        raise RuntimeError(
                            f"Btrfs FICLONE ioctl failed on {dst_path} (errno={exc.errno}: {exc.strerror}). "
                            f"Ensure {out_root} is mounted on Btrfs or pass --allow-copy-fallback for tiny tests."
                        ) from exc
                    os.lseek(src_fd, 0, os.SEEK_SET)
                    copied = 0
                    while copied < tpl.prefix_size:
                        chunk = os.pread(src_fd, min(1024 * 1024, tpl.prefix_size - copied), copied)
                        if not chunk:
                            break
                        os.write(dst_fd, chunk)
                        copied += len(chunk)

                os.lseek(dst_fd, tpl.prefix_size, os.SEEK_SET)
                mv = memoryview(tail)
                pos = 0
                while pos < len(tail):
                    n = os.write(dst_fd, mv[pos:])
                    if n <= 0:
                        raise IOError(f"Short write on {dst_path}")
                    pos += n
            finally:
                os.close(dst_fd)

            os.utime(dst_path, (ts_epoch, ts_epoch))
            written += 1
            logical_bytes += tpl.prefix_size + len(tail)
            tail_bytes += len(tail)
    finally:
        for fd in open_fds.values():
            try:
                os.close(fd)
            except OSError:
                pass

    return written, logical_bytes, tail_bytes


def plan_uff_expansion(additional_count: int) -> Tuple[List[Tuple[int, str, str, str, str, str, int]], List[Dict[str, str]], List[Dict[str, str]]]:
    """
    Deterministically plan +43,000 additional UFF records spanning 2020-01-01..2026-12-01.
    Ensures recurring container EGHU3972694 and its 1-char OCR fuzzy variants appear across
    every year 2020..2026.
    """
    rng = random.Random(20261202)
    start_dt = datetime(2020, 1, 1, 0, 0, 0, tzinfo=timezone.utc)
    end_dt = datetime(2026, 12, 1, 22, 59, 0, tzinfo=timezone.utc)
    total_span_sec = int((end_dt - start_dt).total_seconds())

    records: List[Tuple[int, str, str, str, str, str, int]] = []
    exact_samples: List[Dict[str, str]] = []
    fuzzy_samples: List[Dict[str, str]] = []

    for seq in range(additional_count):
        # Uniformly distribute timestamps across 2020-01-01..2026-12-01 with subtle jitter
        base_off = int((seq / max(1, additional_count)) * total_span_sec)
        jitter = rng.randint(0, max(1, total_span_sec // max(1, additional_count)))
        ts_dt = start_dt + timedelta(seconds=min(total_span_sec, base_off + jitter))
        scan_ts = ts_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
        ts_epoch = int(ts_dt.timestamp())

        uff_uuid = str(uuid.uuid5(ROUND2_UUID_NS, f"r2-uff-{seq:06d}"))
        scanner_id = SCANNER_IDS[seq % len(SCANNER_IDS)]
        uff_ver = "3.0" if (seq % 20) < 9 else "2.0"

        # Guarantee recurring EGHU3972694 exact + 1-char fuzzy hits across all 7 years (2020..2026)
        mod = seq % 120
        if mod == 0:
            container_num = RECURRING_CONTAINER
            if len(exact_samples) < 28 and (not exact_samples or exact_samples[-1]["year"] != str(ts_dt.year) or len(exact_samples) < 14):
                exact_samples.append({
                    "uffUuid": uff_uuid,
                    "scanTimestamp": scan_ts,
                    "year": str(ts_dt.year),
                    "scannerId": scanner_id,
                    "containerNum": container_num,
                    "uffVersion": uff_ver,
                    "relativePath": f"{scan_ts[0:4]}/{scan_ts[5:7]}/{scan_ts[8:10]}/{scanner_id}/{uff_uuid}.uff",
                })
        elif mod == 60:
            container_num = RECURRING_FUZZY_VARIANTS[(seq // 120) % len(RECURRING_FUZZY_VARIANTS)]
            if len(fuzzy_samples) < 21:
                fuzzy_samples.append({
                    "uffUuid": uff_uuid,
                    "scanTimestamp": scan_ts,
                    "year": str(ts_dt.year),
                    "scannerId": scanner_id,
                    "containerNum": container_num,
                    "uffVersion": uff_ver,
                    "relativePath": f"{scan_ts[0:4]}/{scan_ts[5:7]}/{scan_ts[8:10]}/{scanner_id}/{uff_uuid}.uff",
                })
        elif mod in (10, 20, 30, 40, 50, 70, 80, 90, 100):
            container_num = FREQUENT_CONTAINERS[(seq // 10) % len(FREQUENT_CONTAINERS)]
        elif mod % 11 == 0:
            # ~9% unlabelled/sparse cargo scans without OCR container number
            container_num = ""
        else:
            container_num = generate_iso6346(rng)

        records.append((seq, uff_uuid, scan_ts, scanner_id, container_num, uff_ver, ts_epoch))

    return records, exact_samples, fuzzy_samples


def verify_uff_sample(
    records: Sequence[Tuple[int, str, str, str, str, str, int]],
    out_root: Path,
    sample_count: int,
) -> Dict[str, object]:
    """Run zipfile.ZipFile.testzip() + XML & stored-entry validation on sampled generated .uff files."""
    if sample_count <= 0 or not records:
        return {"verifiedCount": 0, "failedCount": 0, "failures": []}

    step = max(1, len(records) // sample_count)
    chosen = [records[i] for i in range(0, len(records), step)][:sample_count]
    verified = 0
    failures: List[str] = []

    for _seq, uff_uuid, scan_ts, scanner_id, container_num, uff_ver, _epoch in chosen:
        rel = f"{scan_ts[0:4]}/{scan_ts[5:7]}/{scan_ts[8:10]}/{scanner_id}/{uff_uuid}.uff"
        path = out_root / rel
        try:
            with zipfile.ZipFile(path, "r") as zf:
                bad = zf.testzip()
                if bad is not None:
                    failures.append(f"{rel}: testzip failed on entry {bad}")
                    continue
                xml_name = f"{uff_uuid}.xml"
                if xml_name not in zf.namelist():
                    failures.append(f"{rel}: missing {xml_name}")
                    continue
                xml_data = zf.read(xml_name)
                root = ET.fromstring(xml_data)
                if not root.tag.endswith("UFF"):
                    failures.append(f"{rel}: unexpected root tag {root.tag}")
                    continue
                xml_text = xml_data.decode("utf-8", errors="replace")
                if scanner_id not in xml_text or scan_ts not in xml_text:
                    failures.append(f"{rel}: scanner/timestamp rewrite mismatch")
                    continue
                if container_num and container_num not in xml_text:
                    failures.append(f"{rel}: containerNum {container_num} missing from XML")
                    continue
                if uff_ver.startswith("3") and f"<Id>{uff_uuid}</Id>" not in xml_text:
                    failures.append(f"{rel}: UFF 3.0 <Id> mismatch")
                    continue
                stored_media = [
                    i for i in zf.infolist()
                    if i.compress_type == zipfile.ZIP_STORED
                    and i.filename.lower().endswith((".tif", ".tiff", ".png", ".jpg", ".jpeg"))
                ]
                if not stored_media:
                    failures.append(f"{rel}: missing stored X-ray/media entry")
                    continue
                verified += 1
        except Exception as exc:
            failures.append(f"{rel}: exception {exc}")

    return {
        "requestedSample": len(chosen),
        "verifiedCount": verified,
        "failedCount": len(failures),
        "failures": failures[:10],
    }


def _build_channel_spectrum_line(
    isotope: str,
    rng: random.Random,
    interval_idx: int,
    channels: int = 2048,
) -> Tuple[str, int]:
    """
    Generate a physically realistic 2,048-channel (0..3,000 keV, 1.46484375 keV/ch)
    gamma spectrum with Compton continuum, Gaussian isotope photopeaks, and Poisson-like noise.
    """
    profile = ISOTOPE_PROFILES[isotope]
    peaks = profile["peaks"]
    keV_per_ch = 3000.0 / channels
    # Pre-scale peak amplitudes slightly across time intervals to mimic a real transit/scan
    time_envelope = 0.65 + 0.70 * math.sin(math.pi * ((interval_idx % 60) + 1) / 61.0)

    counts = [0] * channels
    # Smooth exponential Compton continuum
    for ch in range(channels):
        energy = ch * keV_per_ch
        base = 24.0 * math.exp(-energy / 420.0) + 1.8 * math.exp(-energy / 1800.0) + 0.4
        jitter = rng.gauss(0.0, math.sqrt(max(1.0, base)))
        val = int(max(0.0, round(base + jitter)))
        counts[ch] = val

    # Superimpose Gaussian photopeaks
    for peak_kev, rel_amp, fwhm_kev in peaks:  # type: ignore[union-attr]
        sigma_ch = max(1.2, (fwhm_kev / 2.35482) / keV_per_ch)
        center_ch = peak_kev / keV_per_ch
        peak_height = 240.0 * rel_amp * time_envelope
        lo = max(0, int(center_ch - 4.0 * sigma_ch))
        hi = min(channels - 1, int(center_ch + 4.0 * sigma_ch))
        inv_2s2 = 1.0 / (2.0 * sigma_ch * sigma_ch)
        for ch in range(lo, hi + 1):
            dc = ch - center_ch
            contrib = peak_height * math.exp(-(dc * dc) * inv_2s2)
            noise = rng.gauss(0.0, math.sqrt(max(1.0, contrib)))
            counts[ch] += int(max(0.0, round(contrib + noise)))

    gross = sum(counts)
    return " ".join(str(c) for c in counts), gross


def generate_n42_file(args_tuple: Tuple[int, str, str, int, str, int]) -> Tuple[str, int, str]:
    """Worker: synthesize a genuine 2-10 MiB multi-interval ANSI N42.42 XML spectrum."""
    idx, out_path, isotope, target_bytes, start_ts_iso, seed = args_tuple
    rng = random.Random(seed)
    profile = ISOTOPE_PROFILES[isotope]
    doc_uuid = str(uuid.uuid5(ROUND2_UUID_NS, f"r2-n42-{idx:04d}"))
    start_dt = datetime.fromisoformat(start_ts_iso.replace("Z", "+00:00"))

    # Pre-build 8 distinct physically modeled 2,048-channel spectra per file and vary gross/dose
    # across multi-interval RadMeasurement slices so generation is blazing fast AND realistic.
    channel_templates = [_build_channel_spectrum_line(isotope, rng, k, 2048) for k in range(8)]
    bg_channels, bg_gross = _build_channel_spectrum_line("K-40", random.Random(seed ^ 0x55AA), 0, 2048)

    header = (
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
        f"<RadInstrumentData xmlns=\"http://physics.nist.gov/N42/2011/N42\" n42DocUUID=\"{doc_uuid}\">\n"
        "  <RadInstrumentInformation id=\"RIID-Inst-1\">\n"
        "    <RadInstrumentManufacturerName>FLIR / ORNL Secondary RIID</RadInstrumentManufacturerName>\n"
        f"    <RadInstrumentIdentifier>IDENTIFINDER-R440-{idx:03d}</RadInstrumentIdentifier>\n"
        "    <RadInstrumentModelName>identiFINDER R440 LaBr3(Ce) 2048ch</RadInstrumentModelName>\n"
        "    <RadInstrumentClassCode>Radionuclide Identifier</RadInstrumentClassCode>\n"
        "  </RadInstrumentInformation>\n"
        "  <RadDetectorInformation id=\"Det-Gamma-LaBr3\">\n"
        "    <RadDetectorCategoryCode>Gamma</RadDetectorCategoryCode>\n"
        "    <RadDetectorKindCode>LaBr3</RadDetectorKindCode>\n"
        "  </RadDetectorInformation>\n"
        "  <RadDetectorInformation id=\"Det-Neutron-He3\">\n"
        "    <RadDetectorCategoryCode>Neutron</RadDetectorCategoryCode>\n"
        "    <RadDetectorKindCode>He-3</RadDetectorKindCode>\n"
        "  </RadDetectorInformation>\n"
        "  <EnergyCalibration id=\"Cal-Gamma-2048\">\n"
        "    <CoefficientValues>0.0 1.46484375 0.0</CoefficientValues>\n"
        "  </EnergyCalibration>\n"
        "  <RadMeasurement id=\"Meas-Background-0\">\n"
        "    <MeasurementClassCode>Background</MeasurementClassCode>\n"
        f"    <StartDateTime>{(start_dt - timedelta(seconds=60)).strftime('%Y-%m-%dT%H:%M:%SZ')}</StartDateTime>\n"
        "    <RealTimeDuration>PT60.0S</RealTimeDuration>\n"
        "    <Spectrum id=\"Spec-BG-0\" radDetectorInformationReference=\"Det-Gamma-LaBr3\" energyCalibrationReference=\"Cal-Gamma-2048\">\n"
        "      <LiveTimeDuration>PT59.6S</LiveTimeDuration>\n"
        f"      <ChannelData>{bg_channels}</ChannelData>\n"
        "    </Spectrum>\n"
        "    <GrossCounts id=\"GC-BG-0\" radDetectorInformationReference=\"Det-Gamma-LaBr3\">\n"
        f"      <CountData>{bg_gross}</CountData>\n"
        "    </GrossCounts>\n"
        "  </RadMeasurement>\n"
    )

    dose_base = float(profile["dose_usvh"])  # type: ignore[arg-type]
    cat = str(profile["category"])
    desc = str(profile["desc"])

    chunks: List[str] = [header]
    approx_bytes = len(header.encode("utf-8"))
    interval_idx = 0
    meas_refs: List[str] = []

    while approx_bytes < target_bytes:
        interval_idx += 1
        ch_str, gross = channel_templates[interval_idx % len(channel_templates)]
        ts_i = (start_dt + timedelta(seconds=interval_idx)).strftime("%Y-%m-%dT%H:%M:%SZ")
        dose_i = dose_base * (0.88 + 0.24 * ((interval_idx % 11) / 10.0))
        neut_i = 2 if isotope == "Co-60" else (1 if interval_idx % 5 == 0 else 0)
        mid = f"Meas-FG-{interval_idx:04d}"
        if interval_idx <= 8:
            meas_refs.append(mid)
        block = (
            f"  <RadMeasurement id=\"{mid}\">\n"
            "    <MeasurementClassCode>Foreground</MeasurementClassCode>\n"
            f"    <StartDateTime>{ts_i}</StartDateTime>\n"
            "    <RealTimeDuration>PT1.0S</RealTimeDuration>\n"
            f"    <Spectrum id=\"Spec-FG-{interval_idx:04d}\" radDetectorInformationReference=\"Det-Gamma-LaBr3\" energyCalibrationReference=\"Cal-Gamma-2048\">\n"
            "      <LiveTimeDuration>PT0.985S</LiveTimeDuration>\n"
            f"      <ChannelData>{ch_str}</ChannelData>\n"
            "    </Spectrum>\n"
            f"    <GrossCounts id=\"GC-FG-{interval_idx:04d}\" radDetectorInformationReference=\"Det-Gamma-LaBr3\">\n"
            f"      <CountData>{gross}</CountData>\n"
            "    </GrossCounts>\n"
            f"    <GrossCounts id=\"NC-FG-{interval_idx:04d}\" radDetectorInformationReference=\"Det-Neutron-He3\">\n"
            f"      <CountData>{neut_i}</CountData>\n"
            "    </GrossCounts>\n"
            f"    <DoseRate id=\"DR-FG-{interval_idx:04d}\" radDetectorInformationReference=\"Det-Gamma-LaBr3\">\n"
            f"      <DoseRateValue>{dose_i:.4f}</DoseRateValue>\n"
            "    </DoseRate>\n"
            "  </RadMeasurement>\n"
        )
        chunks.append(block)
        approx_bytes += len(block)

    footer = (
        f"  <AnalysisResults id=\"Analysis-Summary\" radMeasurementReferences=\"{' '.join(meas_refs)}\">\n"
        "    <AnalysisAlgorithmCreatorName>ORNL OSCAR Secondary Spectroscopy</AnalysisAlgorithmCreatorName>\n"
        "    <AnalysisConfidenceValue>9.400000</AnalysisConfidenceValue>\n"
        "    <NuclideAnalysisResult>\n"
        "      <Nuclide>\n"
        "        <NuclideIdentifiedIndicator>true</NuclideIdentifiedIndicator>\n"
        f"        <NuclideName>{isotope}</NuclideName>\n"
        "        <NuclideIDConfidenceValue>9.4</NuclideIDConfidenceValue>\n"
        f"        <NuclideCategoryDescription>{cat}</NuclideCategoryDescription>\n"
        "      </Nuclide>\n"
        "    </NuclideAnalysisResult>\n"
        f"    <ThreatDescription>{desc} ({interval_idx} x 1s 2048-ch intervals)</ThreatDescription>\n"
        "  </AnalysisResults>\n"
        "</RadInstrumentData>\n"
    )
    chunks.append(footer)

    tmp_path = out_path + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        for part in chunks:
            f.write(part)
    os.replace(tmp_path, out_path)
    os.chmod(out_path, 0o644)
    return out_path, os.path.getsize(out_path), isotope


def build_valid_pdf_bytes(title: str, lines: Sequence[str], target_size: int) -> bytes:
    """Create a valid, minimal, parseable PDF 1.4 secondary-inspection report."""
    def pdf_esc(s: str) -> str:
        return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    content_ops = ["BT", "/F1 13 Tf", "50 740 Td", f"({pdf_esc(title)}) Tj", "/F1 10 Tf", "0 -22 Td"]
    for ln in lines:
        content_ops.append(f"({pdf_esc(ln)}) Tj")
        content_ops.append("0 -15 Td")
    # Pad stream with harmless PDF comment rows inside the content stream to reach realistic report size
    content_ops.append("ET")
    stream_body = "\n".join(content_ops).encode("ascii", errors="replace")
    if len(stream_body) < target_size:
        pad_needed = target_size - len(stream_body)
        pad_line = b"% OSCAR-SECONDARY-INSPECTION-AUDIT-RECORD-BLOCK-0123456789ABCDEF\n"
        repeats = (pad_needed // len(pad_line)) + 1
        stream_body = stream_body + b"\n" + (pad_line * repeats)[:pad_needed]

    objs: List[bytes] = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        f"5 0 obj\n<< /Length {len(stream_body)} >>\nstream\n".encode("ascii") + stream_body + b"\nendstream\nendobj\n",
    ]
    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: List[int] = [0]
    for obj in objs:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode("ascii"))
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return bytes(out)


def extract_seed_jpeg_bytes(templates_dir: Path) -> bytes:
    """Extract a real preview.jpg from a UFF template, or return a valid minimal 1x1 JPEG."""
    for uff_path in sorted(glob.glob(str(templates_dir / "**" / "*.uff"), recursive=True))[:10]:
        try:
            with zipfile.ZipFile(uff_path, "r") as zf:
                if "preview.jpg" in zf.namelist():
                    data = zf.read("preview.jpg")
                    if len(data) > 1000 and data[:2] == b"\xff\xd8" and data[-2:] == b"\xff\xd9":
                        return data
        except Exception:
            continue
    # Valid minimal 1x1 baseline JPEG fallback (SOI..EOI)
    return bytes.fromhex(
        "ffd8ffe000104a46494600010100000100010000"
        "ffdb0043000302020302020303030304030304050805050404050a070706080c0a0c0c0b0a0b0b0d0e12100d0e110e0b0b1016101113141515150c0f171816141812141514"
        "ffc0000b080001000101011100"
        "ffc40014000100000000000000000000000000000009"
        "ffc40014100100000000000000000000000000000000"
        "ffda0008010100003f00d2cf20ffd9"
    )


def build_unique_jpeg(base_jpeg: bytes, tag: str) -> bytes:
    """Inject a valid JPEG COM (0xFFFE) segment after SOI so every attachment has unique SHA-256."""
    comment = f"OSCAR Round-2 Secondary Inspection Photo: {tag}".encode("ascii", errors="replace")
    com_seg = struct.pack(">HH", 0xFFFE, len(comment) + 2) + comment
    return base_jpeg[:2] + com_seg + base_jpeg[2:]


def build_uffref_json(sample: Dict[str, str]) -> str:
    payload = {
        "schema": "oscar-cargo-uff-reference-v1",
        "uffUuid": sample["uffUuid"],
        "uffVersion": sample["uffVersion"],
        "archiveFileName": f"{sample['uffUuid']}.uff",
        "relativePath": sample["relativePath"],
        "scannerId": sample["scannerId"],
        "scanTimestamp": sample["scanTimestamp"],
        "containerNum": sample["containerNum"],
        "frontPlateNum": "",
        "displayVehicleIds": [sample["containerNum"]] if sample["containerNum"] else [],
        "linkedAt": sample["scanTimestamp"],
    }
    return json.dumps(payload, indent=2) + "\n"


def maybe_chown_oscar(path: Path) -> None:
    os.chmod(path, 0o644)
    if os.geteuid() == 0:
        os.chown(path, 10001, 10001)


def adjudication_rel_path(ts_iso: str, filename: str, storage_layout: str = "v4.4") -> str:
    """Resolve v4.4.0 YYYY/MM/<filename> or legacy flat <filename> inside the adjudication bucket."""
    if storage_layout == "legacy":
        return filename
    if len(ts_iso) >= 7 and ts_iso[0:4].isdigit() and ts_iso[4] == "-" and ts_iso[5:7].isdigit():
        return f"{ts_iso[0:4]}/{ts_iso[5:7]}/{filename}"
    return filename


def ensure_sharded_parent(path: Path, bucket_root: Path) -> None:
    parent = path.parent
    parent.mkdir(parents=True, exist_ok=True)
    if os.geteuid() == 0:
        cur = parent
        while cur != bucket_root and bucket_root in cur.parents:
            os.chown(cur, 10001, 10001)
            cur = cur.parent


def link_drills_in_postgres(
    linked_drills: List[Dict[str, object]],
    pg_container: Optional[str],
    pg_host: str,
    pg_port: int,
    pg_db: str,
    pg_user: str,
    pg_password_file: Optional[str],
) -> Dict[str, int]:
    """
    Append an immutable secondary-inspection adjudication command (oscar.cmd +
    oscar.commandstatus) for each of the 24 real Year-1..Year-10 escalation drills,
    attaching its multi-MB .n42 spectrum + PDF + JPEG + .uffref.json with
    secondaryInspectionStatus='COMPLETED' while strictly honoring OSCAR's
    append-only adjudication immutability trigger.
    """
    sql_lines: List[str] = ["BEGIN;", "SET LOCAL search_path TO oscar, public;"]
    for item in linked_drills:
        obs_b32 = str(item["obsIdBase32"]).replace("'", "''")
        new_paths = [
            f"adjudication/{item['n42File']}",
            f"adjudication/{item['pdfFile']}",
            f"adjudication/{item['jpgFile']}",
            f"adjudication/{item['uffRefFile']}",
        ]
        paths_json = json.dumps(new_paths).replace("'", "''")
        sql_lines.append(
            f"""
WITH target_cmd AS (
    SELECT id, commandstreamid, senderid, foiid, issuetime, params
    FROM oscar.cmd
    WHERE params->>'occupancyObsId' = '{obs_b32}'
    ORDER BY issuetime DESC NULLS LAST, id DESC
    LIMIT 1
),
merged AS (
    SELECT t.commandstreamid,
           t.senderid,
           t.foiid,
           COALESCE(t.issuetime, now()) + interval '15 minutes' AS new_issuetime,
           t.params,
           (
             SELECT jsonb_agg(DISTINCT elem)
             FROM jsonb_array_elements_text(
               COALESCE(t.params::jsonb -> 'filePaths', '[]'::jsonb) || '{paths_json}'::jsonb
             ) AS elem
           ) AS all_paths
    FROM target_cmd t
),
ins_cmd AS (
    INSERT INTO oscar.cmd (id, commandstreamid, senderid, foiid, issuetime, status, error, params)
    SELECT nextval('oscar.cmd_id_seq'),
           m.commandstreamid,
           m.senderid,
           m.foiid,
           m.new_issuetime,
           NULL,
           NULL,
           (
             jsonb_set(
               jsonb_set(
                 jsonb_set(
                   m.params::jsonb,
                   '{{filePaths}}',
                   m.all_paths,
                   true
                 ),
                 '{{filePathCount}}',
                 to_jsonb(jsonb_array_length(m.all_paths)),
                 true
               ),
               '{{secondaryInspectionStatus}}',
               '"COMPLETED"'::jsonb,
               true
             )
           )::json
    FROM merged m
    RETURNING id, senderid, issuetime, params
),
ins_status AS (
    INSERT INTO oscar.commandstatus (id, commandid, progress, reporttime, statuscode, executiontime, message, result)
    SELECT nextval('oscar.commandstatus_id_seq'),
           ic.id,
           100,
           ic.issuetime + interval '1 second',
           'COMPLETED',
           NULL,
           NULL,
           json_build_object(
             'inlineRecords',
             json_build_array(
               json_build_object(
                 'username', COALESCE(NULLIF(ic.senderid, ''), 'Unknown'),
                 'feedback', COALESCE(ic.params::jsonb->>'feedback', ''),
                 'adjudicationCode', COALESCE((ic.params::jsonb->>'adjudicationCode')::int, 0),
                 'isotopesCount', COALESCE((ic.params::jsonb->>'isotopesCount')::int, 0),
                 'isotopes', COALESCE((ic.params::jsonb->'isotopes')::json, '[]'::json),
                 'secondaryInspectionStatus', COALESCE(ic.params::jsonb->>'secondaryInspectionStatus', 'NONE'),
                 'filePathCount', COALESCE((ic.params::jsonb->>'filePathCount')::int, 0),
                 'filePaths', COALESCE((ic.params::jsonb->'filePaths')::json, '[]'::json),
                 'occupancyObsId', COALESCE(ic.params::jsonb->>'occupancyObsId', ''),
                 'vehicleId', COALESCE(ic.params::jsonb->>'vehicleId', '')
               )
             )
           )
    FROM ins_cmd ic
    RETURNING commandid
)
SELECT '{obs_b32}' AS obs_b32, commandid AS cmd_id FROM ins_status;
"""
        )
    sql_lines.append("COMMIT;")
    sql_script = "\n".join(sql_lines)

    env = os.environ.copy()
    if pg_password_file and os.path.isfile(pg_password_file):
        with open(pg_password_file, "r", encoding="utf-8") as pf:
            env["PGPASSWORD"] = pf.read().strip()

    if pg_container:
        # Read bootstrap password directly inside PG container if PGPASSWORD is not set
        if "PGPASSWORD" in env and env["PGPASSWORD"]:
            cmd = [
                "docker", "exec", "-i", "-e", f"PGPASSWORD={env['PGPASSWORD']}",
                pg_container,
                "psql", "--set=ON_ERROR_STOP=1", "--tuples-only", "--no-align",
                "--username", pg_user, "--dbname", pg_db,
            ]
        else:
            cmd = [
                "docker", "exec", "-i", pg_container,
                "sh", "-eu", "-c",
                f'IFS= read -r PGPASSWORD </run/secrets/postgres_bootstrap_password; export PGPASSWORD; '
                f'exec psql --set=ON_ERROR_STOP=1 --tuples-only --no-align --username "{pg_user}" --dbname "{pg_db}"',
            ]
    else:
        cmd = [
            "psql", "--set=ON_ERROR_STOP=1", "--tuples-only", "--no-align",
            "--host", pg_host, "--port", str(pg_port),
            "--username", pg_user, "--dbname", pg_db,
        ]

    proc = subprocess.run(cmd, input=sql_script, text=True, capture_output=True, env=env, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"PostgreSQL drill linkage failed (rc={proc.returncode}): {proc.stderr.strip()}")

    obs_to_cmd: Dict[str, int] = {}
    for line in proc.stdout.splitlines():
        line = line.strip()
        if "|" in line:
            parts = line.split("|")
            if len(parts) >= 2 and parts[1].isdigit():
                obs_to_cmd[parts[0].strip()] = int(parts[1].strip())
    return obs_to_cmd


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Round-2 Expansion #1: 55k Btrfs FICLONE Cargo UFF + multi-MB N42 spectra & attachments"
    )
    parser.add_argument(
        "--templates-dir",
        default=os.environ.get("OSCAR_UFF_TEMPLATES_DIR", ""),
        help="Directory containing authorized WCO UFF 2.0 & 3.0.0 .uff templates (or set OSCAR_UFF_TEMPLATES_DIR)",
    )
    parser.add_argument(
        "--uff-out-root",
        default="/mnt/oscar-10yr/@uff_share/smb-ten-year-archive",
        help="Target UFF SMB archive root containing the existing 12,000 .uff files",
    )
    parser.add_argument(
        "--adj-dir",
        default="/mnt/oscar-10yr/@oscar_state/files/adjudication",
        help="Target OSCAR adjudication bucket directory",
    )
    parser.add_argument(
        "--ground-truth-in",
        default="/mnt/oscar-10yr/@work/tsv/ten-year-ground-truth.json",
        help="Input Year-10 ground truth JSON",
    )
    parser.add_argument(
        "--ground-truth-out",
        default="/mnt/oscar-10yr/@work/tsv/round2-ground-truth.json",
        help="Output Round-2 ground truth JSON",
    )
    parser.add_argument("--additional-uff", type=int, default=43000, help="Additional .uff files to clone (default: 43000)")
    parser.add_argument("--max-templates-per-version", type=int, default=20, help="Unique UFF templates per version (default: 20)")
    parser.add_argument("--n42-count", type=int, default=120, help="Number of 2-10 MiB N42.42 spectra to generate (default: 120)")
    parser.add_argument("--secondary-count", type=int, default=250, help="Number of secondary attachments (PDF/JPEG/uffref) (default: 250)")
    parser.add_argument("--verify-sample", type=int, default=100, help="Sample size for zipfile.testzip() verification (default: 100)")
    parser.add_argument("--workers", type=int, default=min(16, os.cpu_count() or 8), help="Parallel worker count")
    parser.add_argument("--skip-uff", action="store_true", help="Skip UFF archive expansion")
    parser.add_argument("--skip-adj", action="store_true", help="Skip N42/secondary attachment generation")
    parser.add_argument("--link-pg", action="store_true", help="Link 24 multi-MB N42 + secondary sets onto oscar.cmd drill rows")
    parser.add_argument("--pg-container", default="", help="Docker container name/ID for PostgreSQL (uses docker exec psql)")
    parser.add_argument("--pg-host", default="127.0.0.1", help="PostgreSQL host when --pg-container is unset (loopback only)")
    parser.add_argument("--pg-port", type=int, default=15432, help="PostgreSQL port when --pg-container is unset")
    parser.add_argument("--pg-db", default="gis", help="PostgreSQL database name")
    parser.add_argument("--pg-user", default="oscar_bootstrap", help="PostgreSQL username")
    parser.add_argument(
        "--pg-password-file",
        default="/mnt/oscar-10yr/@work/secrets/postgres-bootstrap-password.txt",
        help="PostgreSQL password file",
    )
    parser.add_argument("--allow-copy-fallback", action="store_true", help="Fallback to regular copy when FICLONE is unsupported (tests only)")
    parser.add_argument(
        "--storage-layout",
        choices=("v4.4", "legacy"),
        default="v4.4",
        help="Adjudication bucket layout: v4.4 writes YYYY/MM/<file>; legacy writes flat <file> (default: v4.4)",
    )
    parser.add_argument("--dry-run", action="store_true", help="Validate paths and plan counts without writing files")
    args = parser.parse_args()

    # Safety invariants: confine paths when requested & block remote PG targets
    if not args.templates_dir and (not args.skip_uff or not args.skip_adj):
        parser.error("--templates-dir (or OSCAR_UFF_TEMPLATES_DIR) is required unless both --skip-uff and --skip-adj are set")
    templates_dir = assert_safe_fixture_path(args.templates_dir, "--templates-dir") if args.templates_dir else Path(".")
    uff_out_root = assert_safe_fixture_path(args.uff_out_root, "--uff-out-root")
    adj_dir = assert_safe_fixture_path(args.adj_dir, "--adj-dir")
    gt_in_path = assert_safe_fixture_path(args.ground_truth_in, "--ground-truth-in")
    gt_out_path = assert_safe_fixture_path(args.ground_truth_out, "--ground-truth-out")

    if args.link_pg and not args.pg_container and args.pg_host not in ("127.0.0.1", "localhost", "::1"):
        raise ValueError(f"SAFETY BLOCK: --pg-host must be loopback, got {args.pg_host!r}")

    if args.dry_run:
        print(
            json.dumps(
                {
                    "dryRun": True,
                    "templatesDir": str(templates_dir),
                    "uffOutRoot": str(uff_out_root),
                    "adjDir": str(adj_dir),
                    "additionalUff": args.additional_uff,
                    "n42Count": args.n42_count,
                    "secondaryCount": args.secondary_count,
                    "verifySample": args.verify_sample,
                    "linkPg": args.link_pg,
                },
                indent=2,
            )
        )
        return 0

    prefix_dir = uff_out_root / ".prefix-templates"

    def _cleanup_prefix_dir() -> None:
        if prefix_dir.exists():
            shutil.rmtree(prefix_dir, ignore_errors=True)

    def _signal_handler(signum: int, _frame: object) -> None:
        _cleanup_prefix_dir()
        sys.exit(128 + signum)

    signal.signal(signal.SIGINT, _signal_handler)
    signal.signal(signal.SIGTERM, _signal_handler)

    t0 = time.monotonic()

    # Load existing ground truth if available (or load previous round2 ground truth on --link-pg-only pass)
    base_gt: Dict[str, object] = {}
    if gt_in_path.is_file():
        with open(gt_in_path, "r", encoding="utf-8") as f:
            base_gt = json.load(f)

    prior_r2: Dict[str, object] = {}
    if gt_out_path.is_file():
        try:
            with open(gt_out_path, "r", encoding="utf-8") as f:
                prior_r2 = json.load(f)
        except Exception:
            prior_r2 = {}

    planned_uff, exact_samples, fuzzy_samples = plan_uff_expansion(args.additional_uff)

    # ------------------------------------------------------------------
    # Step 1: Zero-Copy Btrfs FICLONE +43,000 Cargo UFF Expansion
    # ------------------------------------------------------------------
    uff_summary: Dict[str, object] = dict(prior_r2.get("uff", {})) if isinstance(prior_r2.get("uff"), dict) else {}
    if not args.skip_uff:
        t_uff = time.monotonic()
        uff_out_root.mkdir(parents=True, exist_ok=True)
        existing_before = sum(1 for _ in uff_out_root.rglob("*.uff"))
        v2_src, v3_src = discover_source_templates(templates_dir, args.max_templates_per_version)
        print(
            f"[Round2-UFF] Found {len(v2_src)} UFF 2.0 + {len(v3_src)} UFF 3.0.0 source templates "
            f"(existing .uff before expansion: {existing_before:,})",
            flush=True,
        )

        _cleanup_prefix_dir()
        prefix_dir.mkdir(parents=True, exist_ok=True)

        try:
            v2_templates: List[PrefixTemplate] = []
            v3_templates: List[PrefixTemplate] = []
            tpl_idx = 0
            for src in v2_src:
                v2_templates.append(build_aligned_prefix_template(tpl_idx, "2.0", src, prefix_dir))
                tpl_idx += 1
            for src in v3_src:
                v3_templates.append(build_aligned_prefix_template(tpl_idx, "3.0", src, prefix_dir))
                tpl_idx += 1
            prefix_bytes_total = sum(t.prefix_size for t in v2_templates + v3_templates)
            print(
                f"[Round2-UFF] Built {len(v2_templates) + len(v3_templates)} 4 KiB-aligned stored prefixes "
                f"({prefix_bytes_total / (1024**2):.1f} MiB) in {time.monotonic() - t_uff:.1f}s",
                flush=True,
            )

            batch_size = max(1, len(planned_uff) // max(1, args.workers * 8))
            batches = [
                (
                    planned_uff[i : i + batch_size],
                    v2_templates,
                    v3_templates,
                    str(uff_out_root),
                    args.allow_copy_fallback,
                )
                for i in range(0, len(planned_uff), batch_size)
            ]

            done_files = 0
            logical_bytes = 0
            tail_bytes = 0
            t_clone = time.monotonic()
            with concurrent.futures.ProcessPoolExecutor(max_workers=args.workers) as pool:
                for w, lb, tb in pool.map(clone_uff_batch, batches):
                    done_files += w
                    logical_bytes += lb
                    tail_bytes += tb
                    if done_files % 5000 < batch_size or done_files == len(planned_uff):
                        dt = max(0.01, time.monotonic() - t_clone)
                        print(
                            f"[Round2-UFF] Cloned {done_files:,}/{len(planned_uff):,} .uff "
                            f"({logical_bytes / (1024**3):.1f} GiB logical, "
                            f"{tail_bytes / (1024**2):.1f} MiB unique tails, {done_files / dt:.0f} uff/s)",
                            flush=True,
                        )
        finally:
            _cleanup_prefix_dir()
            print(f"[Round2-UFF] Removed temporary prefix directory {prefix_dir}", flush=True)

        verify_res = verify_uff_sample(planned_uff, uff_out_root, args.verify_sample)
        if verify_res["failedCount"]:
            raise RuntimeError(f"UFF integrity verification failed: {verify_res['failures']}")

        total_after = sum(1 for _ in uff_out_root.rglob("*.uff"))
        uff_elapsed = round(time.monotonic() - t_uff, 2)
        print(
            f"[Round2-UFF] Verified {verify_res['verifiedCount']}/{verify_res['requestedSample']} sampled .uff via "
            f"ZipFile.testzip() | Total .uff on share: {total_after:,} ({uff_elapsed:.1f}s)",
            flush=True,
        )
        uff_summary = {
            "existingBefore": existing_before,
            "addedCount": done_files,
            "totalOnShare": total_after,
            "logicalAddedGiB": round(logical_bytes / (1024**3), 2),
            "uniqueTailMiB": round(tail_bytes / (1024**2), 2),
            "durationSeconds": uff_elapsed,
            "verifySample": verify_res,
            "recurringContainer": RECURRING_CONTAINER,
            "recurringExactSamples": exact_samples,
            "recurringFuzzySamples": fuzzy_samples,
        }

    # ------------------------------------------------------------------
    # Step 2: 120 Multi-MB ANSI N42.42 Spectra + 250 Secondary Attachments
    # ------------------------------------------------------------------
    adj_summary: Dict[str, object] = dict(prior_r2.get("adjudication", {})) if isinstance(prior_r2.get("adjudication"), dict) else {}
    n42_records: List[Dict[str, object]] = list(adj_summary.get("n42Files", [])) if isinstance(adj_summary.get("n42Files"), list) else []
    pdf_files: List[str] = list(adj_summary.get("pdfFiles", [])) if isinstance(adj_summary.get("pdfFiles"), list) else []
    jpg_files: List[str] = list(adj_summary.get("jpgFiles", [])) if isinstance(adj_summary.get("jpgFiles"), list) else []
    uffref_files: List[Dict[str, str]] = list(adj_summary.get("uffRefFiles", [])) if isinstance(adj_summary.get("uffRefFiles"), list) else []

    if not args.skip_adj:
        t_adj = time.monotonic()
        adj_dir.mkdir(parents=True, exist_ok=True)
        if os.geteuid() == 0:
            os.chown(adj_dir, 10001, 10001)

        # Target sizes smoothly distributed from 2.2 MiB to 9.6 MiB across the 120 N42 files
        n42_tasks: List[Tuple[int, str, str, int, str, int]] = []
        n42_rel_by_path: Dict[str, str] = {}
        base_dt = datetime(2017, 1, 15, 10, 0, 0, tzinfo=timezone.utc)
        for i in range(1, args.n42_count + 1):
            isotope = ISOTOPE_NAMES[(i - 1) % len(ISOTOPE_NAMES)]
            size_mib = 2.2 + ((i - 1) % 10) * 0.82  # 2.20 MiB .. 9.58 MiB
            target_bytes = int(size_mib * 1024 * 1024)
            ts_iso = (base_dt + timedelta(days=(i * 29) % 3500)).strftime("%Y-%m-%dT%H:%M:%SZ")
            fname = f"round2_spec_{i:03d}_{isotope.replace('-', '')}.n42"
            rel_key = adjudication_rel_path(ts_iso, fname, args.storage_layout)
            target_path = adj_dir / rel_key
            ensure_sharded_parent(target_path, adj_dir)
            n42_rel_by_path[str(target_path)] = rel_key
            n42_tasks.append((i, str(target_path), isotope, target_bytes, ts_iso, 90000 + i))

        n42_records = []
        with concurrent.futures.ProcessPoolExecutor(max_workers=min(args.workers, 12)) as pool:
            for out_path_str, size_bytes, isotope in pool.map(generate_n42_file, n42_tasks):
                p = Path(out_path_str)
                maybe_chown_oscar(p)
                n42_records.append({"file": n42_rel_by_path[out_path_str], "bytes": size_bytes, "isotope": isotope})

        # Sanity-validate first and last generated N42 XML files with ElementTree
        for check_idx in (0, len(n42_records) - 1):
            if 0 <= check_idx < len(n42_records):
                chk_path = adj_dir / str(n42_records[check_idx]["file"])
                ET.parse(chk_path)

        # 250 realistic secondary-inspection attachments: 90 PDFs, 90 JPEGs, 70 .uffref.json
        pdf_count = round(args.secondary_count * 0.36)
        jpg_count = round(args.secondary_count * 0.36)
        uffref_count = max(0, args.secondary_count - pdf_count - jpg_count)

        pdf_files = []
        for i in range(1, pdf_count + 1):
            ts_iso = (base_dt + timedelta(days=(i * 37) % 3500)).strftime("%Y-%m-%dT%H:%M:%SZ")
            fname = f"round2_sec_report_{i:03d}.pdf"
            rel_key = adjudication_rel_path(ts_iso, fname, args.storage_layout)
            iso = ISOTOPE_NAMES[(i - 1) % len(ISOTOPE_NAMES)]
            target_sz = 48_000 + (i % 6) * 32_000
            pdf_bytes = build_valid_pdf_bytes(
                f"OSCAR Secondary Inspection Report #{i:03d}",
                [
                    f"Primary Isotope Identified: {iso}",
                    f"Container Reference: {RECURRING_CONTAINER if i <= 24 else FREQUENT_CONTAINERS[i % len(FREQUENT_CONTAINERS)]}",
                    "Instrument: IdentiFINDER R440 LaBr3(Ce) 2048-channel RIID",
                    "Disposition: Secondary spectroscopic verification completed (Code 1/4).",
                ],
                target_sz,
            )
            p = adj_dir / rel_key
            ensure_sharded_parent(p, adj_dir)
            p.write_bytes(pdf_bytes)
            maybe_chown_oscar(p)
            pdf_files.append(rel_key)

        base_jpg = extract_seed_jpeg_bytes(templates_dir)
        jpg_files = []
        for i in range(1, jpg_count + 1):
            ts_iso = (base_dt + timedelta(days=(i * 37) % 3500)).strftime("%Y-%m-%dT%H:%M:%SZ")
            fname = f"round2_sec_photo_{i:03d}.jpg"
            rel_key = adjudication_rel_path(ts_iso, fname, args.storage_layout)
            p = adj_dir / rel_key
            ensure_sharded_parent(p, adj_dir)
            p.write_bytes(build_unique_jpeg(base_jpg, f"case-{i:03d}"))
            maybe_chown_oscar(p)
            jpg_files.append(rel_key)

        ref_pool = exact_samples + fuzzy_samples
        if not ref_pool:
            ref_pool = [
                {
                    "uffUuid": r[1],
                    "scanTimestamp": r[2],
                    "scannerId": r[3],
                    "containerNum": r[4] or RECURRING_CONTAINER,
                    "uffVersion": r[5],
                    "relativePath": f"{r[2][0:4]}/{r[2][5:7]}/{r[2][8:10]}/{r[3]}/{r[1]}.uff",
                }
                for r in planned_uff[: max(1, uffref_count)]
            ]

        uffref_files = []
        for i in range(1, uffref_count + 1):
            sample = ref_pool[(i - 1) % len(ref_pool)]
            fname = f"round2_uff_link_{i:03d}_{sample['uffUuid'][:8]}.uffref.json"
            rel_key = adjudication_rel_path(sample["scanTimestamp"], fname, args.storage_layout)
            p = adj_dir / rel_key
            ensure_sharded_parent(p, adj_dir)
            p.write_text(build_uffref_json(sample), encoding="utf-8")
            maybe_chown_oscar(p)
            uffref_files.append(
                {
                    "file": rel_key,
                    "uffUuid": sample["uffUuid"],
                    "containerNum": sample["containerNum"],
                    "relativePath": sample["relativePath"],
                }
            )

        n42_sizes = [int(r["bytes"]) for r in n42_records]
        adj_elapsed = round(time.monotonic() - t_adj, 2)
        print(
            f"[Round2-Adj] Generated {len(n42_records)} multi-MB .n42 spectra "
            f"({sum(n42_sizes)/(1024**2):.1f} MiB total, min={min(n42_sizes)/(1024**2):.2f} MiB, "
            f"max={max(n42_sizes)/(1024**2):.2f} MiB) + {len(pdf_files)} PDFs + "
            f"{len(jpg_files)} JPEGs + {len(uffref_files)} .uffref.json in {adj_elapsed:.1f}s",
            flush=True,
        )
        adj_summary = {
            "n42Count": len(n42_records),
            "n42TotalMiB": round(sum(n42_sizes) / (1024**2), 2),
            "n42MinMiB": round(min(n42_sizes) / (1024**2), 2) if n42_sizes else 0.0,
            "n42MaxMiB": round(max(n42_sizes) / (1024**2), 2) if n42_sizes else 0.0,
            "secondaryTotalCount": len(pdf_files) + len(jpg_files) + len(uffref_files),
            "pdfCount": len(pdf_files),
            "jpgCount": len(jpg_files),
            "uffRefCount": len(uffref_files),
            "durationSeconds": adj_elapsed,
            "n42Files": n42_records,
            "pdfFiles": pdf_files,
            "jpgFiles": jpg_files,
            "uffRefFiles": uffref_files,
        }

    # ------------------------------------------------------------------
    # Step 3: Map & Optionally Link 24 Escalation Drills in PostgreSQL
    # ------------------------------------------------------------------
    drills_raw = [
        a for a in (base_gt.get("sampleCrossLinkedAlarms") or [])  # type: ignore[union-attr]
        if isinstance(a, dict) and a.get("isDrill")
    ]
    drills_sorted = sorted(drills_raw, key=lambda d: (int(d.get("year", 0)), str(d.get("date", ""))))[:24]

    linked_drills: List[Dict[str, object]] = []
    if args.skip_adj and isinstance(prior_r2.get("linkedDrills"), list) and prior_r2["linkedDrills"]:
        linked_drills = [dict(d) for d in prior_r2["linkedDrills"] if isinstance(d, dict)]
    else:
        for idx, drill in enumerate(drills_sorted):
            if idx >= len(n42_records) or idx >= len(pdf_files) or idx >= len(jpg_files) or idx >= len(uffref_files):
                break
            n42_info = n42_records[idx]
            ref_info = uffref_files[idx]
            linked_drills.append(
                {
                    "year": drill.get("year"),
                    "date": drill.get("date"),
                    "lane": drill.get("lane"),
                    "obsId": drill.get("obsId"),
                    "obsIdBase32": drill.get("obsIdBase32"),
                    "eventUuid": drill.get("eventUuid"),
                    "hasMedia": drill.get("hasMedia"),
                    "n42File": n42_info["file"],
                    "n42Bytes": n42_info["bytes"],
                    "n42Isotope": n42_info["isotope"],
                    "pdfFile": pdf_files[idx],
                    "jpgFile": jpg_files[idx],
                    "uffRefFile": ref_info["file"],
                    "uffUuid": ref_info["uffUuid"],
                    "containerNum": ref_info["containerNum"],
                    "pgLinked": False,
                    "cmdId": None,
                }
            )

    pg_linked_count = 0
    if args.link_pg and linked_drills:
        obs_to_cmd = link_drills_in_postgres(
            linked_drills,
            pg_container=args.pg_container or None,
            pg_host=args.pg_host,
            pg_port=args.pg_port,
            pg_db=args.pg_db,
            pg_user=args.pg_user,
            pg_password_file=args.pg_password_file,
        )
        for item in linked_drills:
            cid = obs_to_cmd.get(str(item["obsIdBase32"]))
            if cid is not None:
                item["pgLinked"] = True
                item["cmdId"] = cid
                pg_linked_count += 1
        print(
            f"[Round2-PG] Linked multi-MB .n42 + secondary attachments onto "
            f"{pg_linked_count}/{len(linked_drills)} escalation-drill oscar.cmd rows",
            flush=True,
        )
        if pg_linked_count < len(linked_drills):
            raise RuntimeError(
                f"Expected to link {len(linked_drills)} drill commands in PostgreSQL, only updated {pg_linked_count}"
            )

    # Write round2-ground-truth.json cleanly
    gt_out_path.parent.mkdir(parents=True, exist_ok=True)
    # Trim bulky file lists in final ground truth summary while preserving exact drill links & samples
    adj_gt_clean = {k: v for k, v in adj_summary.items() if k not in ("n42Files", "pdfFiles", "jpgFiles", "uffRefFiles")}
    if n42_records:
        adj_gt_clean["sampleN42Files"] = n42_records[:24]
    if pdf_files:
        adj_gt_clean["samplePdfFiles"] = pdf_files[:24]
    if jpg_files:
        adj_gt_clean["sampleJpgFiles"] = jpg_files[:24]
    if uffref_files:
        adj_gt_clean["sampleUffRefFiles"] = uffref_files[:24]

    r2_gt = {
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "totalElapsedSeconds": round(time.monotonic() - t0, 2),
        "uff": uff_summary,
        "adjudication": adj_gt_clean,
        "linkedDrillsCount": len(linked_drills),
        "pgLinkedDrillsCount": pg_linked_count,
        "linkedDrills": linked_drills,
    }
    tmp_gt = str(gt_out_path) + ".tmp"
    with open(tmp_gt, "w", encoding="utf-8") as f:
        json.dump(r2_gt, f, indent=2)
        f.write("\n")
    os.replace(tmp_gt, gt_out_path)
    print(f"[Round2] Wrote ground truth -> {gt_out_path} (total elapsed {time.monotonic() - t0:.1f}s)", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
