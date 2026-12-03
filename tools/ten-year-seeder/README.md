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

# Stage 6 (OSCAR v4.1.0+ Predictive Subsystem Health monthly .ndjson.gz rollups + annotations.v1.json)
# Writes <stateRoot>/subsystem-health/rollups/{lanes,mobile,host}/YYYY-MM.ndjson.gz + annotations.v1.json
# modeling Lane07 diurnal PMT oscillation + post-tamper alignment recovery, Lane12 shift-hour Gamma High
# bursts, Lane19 chattering tamper + ghost occupancies + missing speed, Lane24 early-morning neutron
# corona + HV shorting spikes, site-wide 3h Rn-222->Pb-214 rainfall washout, correlated 5-lane network
# dropout burst, RS350-Unit01 & KromekD5-Unit02 battery/stabilization drift, and host NVMe/UPS wear.
npx tsx generate-subsystem-health.mjs \
  --state-root /mnt/oscar-10yr/@oscar_state \
  --days 3652 --end-date 2026-12-01 --lanes 50 --seed 20261201

# Year-10 Live Torture & Unknown-Unknown Verification Suite
OSCAR_PASSWORD="<admin-password>" UFF_SMB_HOST=uff-smb UFF_SMB_PASS="<smb-password>" \
  node verify-ten-year-torture.mjs
```

## Portable `btrfs` Loopback Fixture & Instant Rollback

To keep the 10-year dataset isolated from a host's primary Docker/ZFS regression pool (and store it safely on an external `exfat` NVMe SSD without reformatting existing files), create a sparse `400 GiB` `btrfs` (`compress=zstd:3`) loopback image with four subvolumes (`@postgres`, `@archive`, `@oscar_state`, `@uff_share`):

- **Save immutable golden baseline:** `sudo ./snapshot-10yr.sh save baseline` (`< 1 s` CoW snapshots)
- **Reset after destructive regression runs:** `sudo ./snapshot-10yr.sh restore baseline` (`< 2 s` instant rollback)
- **Cold-cache boot test:** `sync && echo 3 | sudo tee /proc/sys/vm/drop_caches && docker compose -f compose.ten-year.yaml up -d`

## Round-2 Dataset Expansion & Full Torture Certification Harness (`v4.0.4+`)

Four additional scripts extend the 10-year fixture and automate end-to-end Round-2 release certification across Expansions #1–#5 plus optional 2-node federation against a portable Btrfs fixture (`--fixture-dir` / `OSCAR_10YR_FIXTURE_DIR`, with optional `OSCAR_10YR_CONFINE_ROOT` + `OSCAR_10YR_CONFINE_PREFIX` safety confinement) and loopback endpoints (`127.0.0.1:18443` / `127.0.0.1:28443`):

| Script | Scope | Key Verifications |
| :--- | :--- | :--- |
| `expand_round2_uff_and_adj.py` | **Expansion #1** (55k UFF + multi-MB `.n42` & secondary attachments) | Zero-copy Btrfs `FICLONE` (`ioctl 0x40049409`) of 4 KiB-aligned stored-entry ZIP prefixes (`+43,000` valid `.uff` across `2020..2026` -> **`55,000` total**, `< 4 GiB` physical Btrfs delta) from any authorized WCO UFF 2.0/3.0.0 template directory (`--templates-dir`) with `--verify-sample 100` `ZipFile.testzip()` check; `120` genuine `2–10 MiB` 2,048-channel multi-interval ANSI N42.42 spectra (`Cs-137`, `K-40`, `Ra-226`, `Th-232`, `Co-60`, `I-131`) + `250` PDF/JPEG/`.uffref.json` attachments (`10001:10001`, `0644`); `--link-pg` links `24` Year-1..Year-10 escalation drills in `oscar.cmd` and emits `round2-ground-truth.json`. |
| `verify-round2-reports-and-ui.mjs` | **Expansion #2** (All 6 reports × 1yr/10yr × 4 formats + Playwright UI) | Exercises `RDS_SITE`, `LANE`, `EVENT`, `ADJUDICATION`, `ADJUDICATION_DETAILS`, and `VEHICLE_INCIDENT` across `1yr`/`10yr` and `PDF`/`CSV`/`JSON`/`XLSX` via ConSys `requestReport`; proves 100% CSV/JSON/XLSX row & KPI parity (zero truncation on `>10,000`-row `ADJUDICATION_DETAILS`, global 10k cap + callout in PDF, `3,652` daily rows vs `<15`-page monthly-rollup `EVENT` PDF, `spectroscopicSecondaries > 0`, multi-year `EGHU3972694`); runs full Playwright browser torture across `/login`, `/event-log`, `/event-details`, `/national-view`, `/map`, `/health`, `/report`, and `/extensions` + Cargo UFF 16-bit X-ray canvas & `.uffref.json` link with 0 console/page errors and 0 HTTP 5xx. |
| `sim_50lane_rapiscan.py` | **Expansion #4** (Live 50-lane Rapiscan loopback traffic simulator) | Pure-Python stdlib `asyncio` TCP simulator (`python:3.14-alpine` sharing `oscar`'s loopback namespace) binding `127.0.0.1:10001..10050`, emitting authentic `SG1`–`SG3`/`SN1`–`SN2`/`TC` handshakes, 1 Hz `GB`/`NB`, staggered transits (`SP`/`GS`/`GA`/`NA`/`NS`/`GX`, ~2–3 occ/sec across 50 lanes, ~10% gamma, ~1% neutron), periodic `TT`/`TC` tampers, and clean `SIGTERM`/`SIGINT` JSON summary. |
| `run-round2-torture.sh` | **Master Orchestrator** (Phases `1,2,3,4,5,fed`) | Enforces host volume collision guard (refuses if `oscar_oscar_state` or `oscar_postgres_data` exist), manages sparse `250 GiB` Btrfs scratch image at `/mnt/oscar-10yr-scratch` (`@release`, `@backups`, `@usb_carrier`, `@restore_*`, `@peer_*`), runs Phases 1–5 + optional 2-node federation (`oscar_fed_` token, cross-node `vehicle-search`, dedup `VEHICLE_INCIDENT`, fail-closed revocation), guarantees zero-residue `EXIT` cleanup, and writes `round2-certification-scorecard.{json,md}`. |
| `snapshot-10yr.sh` & `compose.ten-year.yaml` | **Portable Fixture Helpers** | Reusable Btrfs `< 2 s` copy-on-write snapshot/restore helper (`save`/`restore`/`list`) and isolated loopback-only Docker Compose stack (`127.0.0.1:18443` + `127.0.0.1:15432`) for booting the 10-year fixture on any Linux host without touching host deployments. |

### Example Usage

```bash
# Run full Round-2 certification suite (Phases 1, 2, 3, 4, 5, fed) against oscar:4.0.4
sudo bash run-round2-torture.sh \
  --all \
  --fixture-dir /path/to/oscar-10yr-fixture \
  --release-src /path/to/oscar/dist/release \
  --templates-dir /path/to/authorized-wco-uff-samples \
  --image oscar:4.0.4 \
  --postgis-image oscar-postgis:4.0.4 \
  --churn-minutes 40

# Re-run selected phases after round2-baseline snapshot is saved
sudo bash run-round2-torture.sh \
  --phases 2,3,5,fed \
  --skip-expand \
  --fixture-dir /path/to/oscar-10yr-fixture \
  --release-src /path/to/oscar/dist/release \
  --image oscar:4.0.4 \
  --postgis-image oscar-postgis:4.0.4

# Standalone Reports + Playwright UI suite against a running loopback 10-year stack
NODE_OPTIONS="--max-old-space-size=4096" OSCAR_PASSWORD="<admin-password>" \
  node verify-round2-reports-and-ui.mjs \
    --base-url https://127.0.0.1:18443 \
    --part all \
    --report-json /mnt/oscar-10yr/@work/round2-phase2-scorecard.json
```

## Mandatory Maintenance Checklist for New OSCAR Features & Releases

Whenever OSCAR introduces a new feature, schema change, operational workflow, or storage format, contributors and release engineers **must** update this seeder and refresh the golden 10-year Btrfs dataset before release sign-off so 10-year scale certification never drifts behind the live product:

1. **PostgreSQL & Parquet Archive Schema Changes (`osh-addons`):**
   - Update `OscarTenYearSeeder`, `PostgresLoaderAndChurn`, `EventAndBucketsGenerator`, `TelemetryGenerator`, and `SeederArchiveBridge` to populate any new tables, columns, triggers, indexes, archive profiles, or sidecar metadata across Years 1–10 (including backward-compatible Year-1 legacy slices).
2. **New Datastreams, Controlstreams, Sensors, or Command Result Payloads (`osh-oakridge-modules`):**
   - Emit authentic multi-year historical and recent observations, command inputs, and `commandstatus.result` JSON matching exact production field order and parent/root system relationships (`parentid = 0` for standalone mobile systems), including realistic hardware faults and electronics drift.
3. **New Filesystem Buckets, Extensions, Sidecars, or Host Config (`osh-oakridge-modules`, `oscar`):**
   - Seed Year-1..Year-10 bucket files matching production directory hierarchies, runtime ownership (`10001:10001`), and permissions (`0600`/`0700` for secrets/config, distinct `nlink = 1` Btrfs `copy_file_range`/`FICLONE` reflinks — **never** POSIX hardlinks `Files.createLink`, which fail `validate-storage-archive.sh`).
4. **New Reports, Viewer Pages, Filters, Banners, or Operational Scripts (`oscar-viewer`, `oscar`):**
   - Extend `verify-ten-year-torture.mjs`, `verify-round2-reports-and-ui.mjs`, and `run-round2-torture.sh` with scale latency, truncation/cap-transparency, backup/restore, UPS, or federation assertions covering the new feature.
5. **Refresh the Golden Portable Btrfs Snapshot:**
   - Re-seed or migrate the golden 10-year fixture, verify `0` hardlinks and full Round-2 pass, save a fresh read-only Btrfs baseline via `sudo ./snapshot-10yr.sh save <baseline-name>`, and update any portable SSD mirrors with extent-preserving copy (`FIEMAP + FICLONERANGE`).
