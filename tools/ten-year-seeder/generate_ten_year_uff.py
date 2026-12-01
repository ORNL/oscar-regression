#!/usr/bin/env python3
"""
Stage 4: Generates 10,000-12,000 real, renamed, re-timestamped WCO UFF 2.0 &
UFF 3.0.0 cargo inspection archives across Years 6-10 from the lab's real
160-case UFF corpus, synchronized 1:1 with OSCAR's uff_schedule.tsv (matching
recurring ISO 6346 OCR containers, deliberate 1-char noisy OCR mismatches,
two scanner IDs, and Lanes 01-04 X-ray shine alarm timestamps).
"""
import argparse
import concurrent.futures
import glob
import os
import re
import sys
import time
import zipfile
from datetime import datetime

RE_ID = re.compile(r"<(Id|EventId)>[^<]*</\1>")
RE_SCANNER = re.compile(r"<(Identifier|ScannerId)>[^<]*</\1>")
RE_TS = re.compile(r"<(TimeStamp|Timestamp|ScanStartDateTime|StartTime)>[^<]*</\1>")
RE_CASE = re.compile(r"<ScannerCaseId>[^<]*</ScannerCaseId>")
RE_CONT = re.compile(r"<ContainerNum>[^<]*</ContainerNum>|<ContainerNum\s*/>")


def load_template_pool(source_root: str):
    v2_pool = []
    v3_pool = []
    for path in sorted(glob.glob(os.path.join(source_root, "smb-date-archive", "**", "*.uff"), recursive=True)):
        try:
            with zipfile.ZipFile(path, "r") as zf:
                ver = zf.read("version").decode("utf-8", errors="ignore").strip() if "version" in zf.namelist() else "2.0"
                if ver.startswith("3"):
                    v3_pool.append(path)
                else:
                    v2_pool.append(path)
        except Exception:
            continue
    if not v2_pool and not v3_pool:
        raise RuntimeError(f"No valid .uff templates found under {source_root}")
    return v2_pool or v3_pool, v3_pool or v2_pool


def rewrite_xml(xml_text: str, new_uuid: str, scanner_id: str, scan_ts: str, container_num: str, seq_num: int) -> str:
    day_compact = scan_ts[:10].replace("-", "")
    case_id = f"{scanner_id}-{day_compact}-{seq_num % 9999:04d}"
    out = RE_ID.sub(lambda m: f"<{m.group(1)}>{new_uuid}</{m.group(1)}>", xml_text, count=1)
    out = RE_SCANNER.sub(lambda m: f"<{m.group(1)}>{scanner_id}</{m.group(1)}>", out, count=1)
    out = RE_TS.sub(lambda m: f"<{m.group(1)}>{scan_ts}</{m.group(1)}>", out, count=1)
    out = RE_CASE.sub(f"<ScannerCaseId>{case_id}</ScannerCaseId>", out, count=1)
    if container_num:
        out = RE_CONT.sub(f"<ContainerNum>{container_num}</ContainerNum>", out, count=1)
    else:
        out = RE_CONT.sub("<ContainerNum/>", out, count=1)
    return out


def build_batch(args_tuple):
    batch, v2_pool, v3_pool, out_root = args_tuple
    written = 0
    total_bytes = 0
    # Cache template ZIP entries in worker memory for blazing speed!
    # We read directly per template to keep worker RAM tiny (~50 MB)
    for seq_num, row in batch:
        uff_uuid, scan_ts, scanner_id, container_num, _noisy, _lane, _obs_id, uff_ver, _linked = row
        yyyy, mm, dd = scan_ts[0:4], scan_ts[5:7], scan_ts[8:10]
        dst_dir = os.path.join(out_root, yyyy, mm, dd, scanner_id)
        os.makedirs(dst_dir, exist_ok=True)
        dst_path = os.path.join(dst_dir, f"{uff_uuid}.uff")

        pool = v3_pool if uff_ver.startswith("3") else v2_pool
        src_path = pool[seq_num % len(pool)]

        with zipfile.ZipFile(src_path, "r") as zin, zipfile.ZipFile(dst_path, "w") as zout:
            for info in zin.infolist():
                data = zin.read(info.filename)
                if "/" not in info.filename and info.filename.lower().endswith(".xml"):
                    new_xml_name = f"{uff_uuid}.xml"
                    xml_str = rewrite_xml(data.decode("utf-8", errors="replace"),
                                          uff_uuid, scanner_id, scan_ts, container_num, seq_num)
                    zout.writestr(new_xml_name, xml_str.encode("utf-8"), compress_type=zipfile.ZIP_DEFLATED)
                else:
                    # Preserve exact stored layout (compress_type=0) for zero-copy SMB Tail-Seek streaming!
                    new_info = zipfile.ZipInfo(info.filename, date_time=(int(yyyy), int(mm), int(dd), 12, 0, 0))
                    new_info.compress_type = info.compress_type
                    zout.writestr(new_info, data)
        written += 1
        total_bytes += os.path.getsize(dst_path)
    return written, total_bytes


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--schedule", required=True)
    p.add_argument("--source-corpus", required=True, help="Local directory containing source WCO UFF 2.0/3.0.0 .uff archives")
    p.add_argument("--out-root", default="/mnt/oscar-10yr/@uff_share/smb-ten-year-archive")
    p.add_argument("--workers", type=int, default=20)
    p.add_argument("--limit", type=int, default=12000)
    args = p.parse_args()

    t0 = time.time()
    v2_pool, v3_pool = load_template_pool(args.source_corpus)
    print(f"[UFF] Loaded templates: {len(v2_pool)} UFF 2.0, {len(v3_pool)} UFF 3.0.0", flush=True)

    rows = []
    with open(args.schedule, "r", encoding="utf-8") as f:
        hdr = f.readline()
        for idx, line in enumerate(f):
            if idx >= args.limit:
                break
            parts = line.rstrip("\n").split("\t")
            if len(parts) >= 9:
                rows.append((idx, parts))
    print(f"[UFF] Generating {len(rows):,} renamed/re-timestamped .uff archives -> {args.out_root} ({args.workers} workers)", flush=True)
    os.makedirs(args.out_root, exist_ok=True)

    batch_size = max(1, len(rows) // (args.workers * 4))
    batches = [(rows[i:i + batch_size], v2_pool, v3_pool, args.out_root) for i in range(0, len(rows), batch_size)]

    done_files = 0
    done_bytes = 0
    with concurrent.futures.ProcessPoolExecutor(max_workers=args.workers) as ex:
        for w, b in ex.map(build_batch, batches):
            done_files += w
            done_bytes += b
            if done_files % 1000 < batch_size or done_files == len(rows):
                dt = time.time() - t0
                print(f"[UFF] {done_files:,}/{len(rows):,} files ({done_bytes / (1024**3):.2f} GiB logical) in {dt:.1f}s ({done_files/max(0.1,dt):.1f} uff/s)", flush=True)

    print(f"[UFF] Complete: {done_files:,} .uff archives in {time.time() - t0:.1f}s", flush=True)


if __name__ == "__main__":
    main()
