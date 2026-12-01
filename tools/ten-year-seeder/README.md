# OSCAR 10-Year, 50-Lane Operational Dataset Seeder

Generates a cross-linked, multi-plane **10-year (`2016-12-01` -> `2026-12-01`, `3,652` days), 50-lane** OSCAR `v4.0.3+` dataset designed to expose real Year-3 through Year-10 scale, planner, filesystem, operational, and diagnostic gaps without synthetic happy-path blind spots.

## What It Models

1. **Physics & Subtle Electronics Drift (Sub-Fault Predictive-Maintenance Signals):**
   - Seasonal + diurnal gamma background temperature oscillation across all 50 lanes (`summer/afternoon` thermal sensitivity below `Fault - Gamma High`).
   - Multi-month PMT / HV aging ramps (`+15%` to `+21%`) followed by sharp technician recalibration step-downs on Lanes `14` (Y2–3 & Y8), `28` (Y5), and `41` (Y7), plus an active unresolved `+15%` drift on Lane `09` in Year 10.
   - ~360 site-wide meteorological radon washout rainstorms (~36/yr, 2–6 h correlated gamma rise across all active lanes).
   - Subtle `±4%` cosmic/barometric neutron modulation plus He-3 microphonic `Fault - Neutron High` episodes on Lanes `22` (Y4), `33` (Y7), and `12` (Y9).
2. **Real-World Siting & Hardware Faults (Occur -> Persist -> Repaired -> Recur):**
   - **Adjacent X-ray Scanner Shine:** Pulsed gamma-high alarms on Lanes `01–04` correlated with Cargo NII X-ray bay operation (Year 6 rollout, Year 7 shielding retrofit `-75%`, Year 8 recurrence on Lanes `03–04` after second scanner installation).
   - **Broken / Flapping Tamper Indicators:** Lanes `07`, `31`, `16`, recurring `07`, and recent `44`.
   - **Broken / Misaligned Occupancy Photo-Eye Sensors:** Extended/stuck `15–90` minute occupancies (`extendedOccupancyFault=true`) on Lanes `19`, `38`, and `27`, plus rapid ghost-chatter false-occupancy bursts on Lanes `25` and `38`.
   - **NORM, Medical Isotopes, Calibrations & Legal Holds:** Cargo NORM (`K-40`, `Ra-226`, `Th-232`), passenger medical (`Tc-99m`, `I-131`, `F-18`, `Lu-177`), quarterly `Cs-137`/`Co-60`/`Cf-252` operational source checks, and 24 escalation secondary-inspection drills (including active `oscar_retention_hold` records in Years 3, 8, and 10).
   - **Outages & Chaos:** 18-month offline civil rebuild on Lane `42`, single-lane hardware/network outages, 3% camera RTSP dropouts, 30 site-wide utility power cuts (with reconnect `Sensor Location` rows in `ONLY oscar.obs` and 12 late-arriving overlapping Parquet generations), leap days (`2020-02-29`, `2024-02-29`), and 2 peak holiday surge months (`2022-11`, `2025-11`) triggering multi-part disjoint `MONTHLY_EVENTS` rollovers.
3. **Phased 10-Year Fleet & Cargo UFF Rollout (5 `oscar_archive_stream_set` Revisions):**
   - Years 1–2: 35 fixed RPM lanes + Year-1 7-day legacy `archive_version=1 RAW_GATED` slice (`union_by_name` compatibility).
   - Year 3: Expansion to 50 fixed RPM lanes + Vehicle OCR (`vehicleOcr`, 4,000 ISO 6346 containers with 20 frequent callers & 8% 1-char OCR noise) + WebID/EML.
   - Year 5: Mobile detectors (`RS-350` backpack + `Kromek D5` walker with WGS-84 GPS envelopes).
   - Years 6–10: **12,000 real renamed & re-timestamped WCO UFF 2.0 / 3.0.0 `.uff` archives** (`YYYY/MM/DD/<SCANNER_ID>/<UUID>.uff`) linked to `vehicleOcr` (including 1-char fuzzy mismatches) and `.uffref.json` adjudication attachments.
4. **True Year-10 Scale Across All Storage Planes:**
   - **PostgreSQL 19:** `obs.id` crossing `Integer.MAX_VALUE` (`2.147B`) in Month 9 up to `~31.1B`, `175k` `RAW_TELEMETRY` + `120+` `MONTHLY_EVENTS` + `30` `DAILY_EVENTS` + `46` `RAW_EVENTS`, `~1.5M–3M` `oscar_event_locator`, `~600k–1M` permanent `oscar.cmd` adjudications, `160` unsettled cold `oscar_obs_overlay` rows across Years 1–9, `3,652` `oscar_backup_epoch`, `120` `oscar_deletion_plan`/`ledger`, and `2,000` real `osg_*` DDL partition create/index/detach/drop churn cycles.
   - **Filesystem / Buckets:** `175,000+` Parquet V2 triplets, `~170,000+` dailyfile CSV + `.manifest.v1.json` pairs, `~400k+` retained media sets (`frame-03.jpg` + `manifest.json`, 30d 5-frame sets), `365d` OCR crops, `12,000` historical `reports/`, `adjudication/` `.n42`/WebID/`.uffref.json`, `180` active/retired accounts in `oscar-identity.json`, and 25 `config.json.bak.*`.

## Running Stages

```bash
# Compile against OSCAR v4.0.3 runtime JARs
javac --release 21 -cp "$POSTGIS_403:$OSCAR_LIB/*" -d build \
  src/org/sensorhub/impl/datastore/postgis/archive/SeederArchiveBridge.java \
  src/org/ornl/oscar/seeder/*.java

# Stages 1, 2, 3, 5 (add --full-1hz=true on 2 TB+ storage for uncompressed 1 Hz across all 175k telemetry files)
PGPASSWORD="<bootstrap-password>" java --enable-native-access=ALL-UNNAMED -Xms4g -Xmx24g \
  -cp "build:$POSTGIS_403:$OSCAR_LIB/*" \
  org.ornl.oscar.seeder.OscarTenYearSeeder --stage=all --seed-dir=/path/to/oscar-10yr-seed --threads=24

# Stage 4 (12,000 renamed & re-timestamped WCO UFF 2.0/3.0.0 archives)
python3 generate_ten_year_uff.py \
  --schedule /mnt/oscar-10yr/@work/tsv/uff_schedule.tsv \
  --source-corpus /path/to/oscar-nii-uff-dataset \
  --out-root /mnt/oscar-10yr/@uff_share/smb-ten-year-archive \
  --workers 20 --limit 12000

# Year-10 Live Torture & Unknown-Unknown Verification Suite
OSCAR_PASSWORD="<admin-password>" UFF_SMB_HOST=uff-smb UFF_SMB_PASS="<smb-password>" \
  node verify-ten-year-torture.mjs
```

## Portable `btrfs` Loopback Fixture & Instant Rollback

To keep the 10-year dataset isolated from a host's primary Docker/ZFS regression pool (and store it safely on an external `exfat` NVMe SSD without reformatting existing files), create a sparse `400 GiB` `btrfs` (`compress=zstd:3`) loopback image with four subvolumes (`@postgres`, `@archive`, `@oscar_state`, `@uff_share`):

- **Save immutable golden baseline:** `sudo ./snapshot-10yr.sh save baseline` (`< 1 s` CoW snapshots)
- **Reset after destructive regression runs:** `sudo ./snapshot-10yr.sh restore baseline` (`< 2 s` instant rollback)
- **Cold-cache boot test:** `sync && echo 3 | sudo tee /proc/sys/vm/drop_caches && docker compose -f compose.ten-year.yaml up -d`
