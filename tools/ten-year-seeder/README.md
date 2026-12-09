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
4. **True Year-10 Scale Across All Storage Planes (OSCAR `v4.4.0+` Sharded Geometry by Default):**
   - **PostgreSQL 19:** `obs.id` crossing `Integer.MAX_VALUE` (`2.147B`) in Month 9 up to `~31.1B`, `175k` `RAW_TELEMETRY` + `120+` `MONTHLY_EVENTS` + `30` `DAILY_EVENTS` + `46` `RAW_EVENTS`, `~1.5M–3M` `oscar_event_locator`, `~600k–1M` permanent `oscar.cmd` adjudications + constant-size `commandstatus_reporttime_brin_idx` (`USING brin (reporttime) WITH (pages_per_range = 32)`), `160` unsettled cold `oscar_obs_overlay` rows across Years 1–9, `3,652` `oscar_backup_epoch`, `120` `oscar_deletion_plan`/`ledger`, and `2,000` real `osg_*` DDL partition create/index/detach/drop churn cycles.
   - **Filesystem / Buckets (`--storage-layout=v4.4`, or `--storage-layout=legacy` for pre-4.4 flat/v1 compatibility):** `175,000+` Parquet V2 triplets, `~170,000+` `YYYY/MM/`-sharded dailyfile CSV + `.manifest.v1.json` pairs, `~400k+` retained media sets under `retained-media/v2/events/YYYY/MM/<encEvent>/<encLane>/<encCam>/` (40% fewer per-set directory inodes, preserving `Files.copy` / Btrfs reflinks with `nlink = 1` — never hardlinks), optional 256-way sharded `catalog-queue/items/00..ff` & `pressure-queue/items/00..ff` (`--seed-media-queues=<N>`), `365d` OCR crops, `12,000` `YYYY/MM/`-sharded historical `reports/`, `YYYY/MM/`-sharded `adjudication/` `.n42`/WebID/`.uffref.json`, `180` active/retired accounts in `oscar-identity.json`, and 25 `config.json.bak.*`.

## Running Stages

```bash
# Compile against OSCAR v4.4.0+ runtime JARs
javac --release 21 -cp "$POSTGIS_JAR:$OSCAR_LIB/*" -d build \
  src/org/sensorhub/impl/datastore/postgis/archive/SeederArchiveBridge.java \
  src/org/ornl/oscar/seeder/*.java

# Run unit tests for v4.4.0 sharded storage geometry, nlink=1 reflinks, queue sharding & BRIN DDL
javac --release 21 -cp "build:$POSTGIS_JAR:$OSCAR_LIB/*" -d build-test \
  test/org/ornl/oscar/seeder/TenYearSeederLayoutTest.java
java -cp "build-test:build:$POSTGIS_JAR:$OSCAR_LIB/*" \
  org.ornl.oscar.seeder.TenYearSeederLayoutTest

# Stages 1, 2, 3, 5 (defaults to --storage-layout=v4.4; pass --storage-layout=legacy for pre-4.4 flat/v1;
# add --seed-media-queues=256 to seed sharded catalog-queue/items/00..ff & pressure-queue/items/00..ff;
# add --full-1hz=true on 2 TB+ storage for uncompressed 1 Hz across all 175k telemetry files)
PGPASSWORD="<bootstrap-password>" java --enable-native-access=ALL-UNNAMED -Xms4g -Xmx24g \
  -cp "build:$POSTGIS_JAR:$OSCAR_LIB/*" \
  org.ornl.oscar.seeder.OscarTenYearSeeder --stage=all --storage-layout=v4.4 --seed-dir=/path/to/oscar-10yr-seed --threads=24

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

## Fast 10-Year Health Signal Enrichment Patcher (`enrich-health-signals.sh`)

To enrich **any existing `PARQUET_PRIMARY` OSCAR deployment** (Staging Server OpenZFS, Ubuntu 50-lane, Windows 11 + WSL 2, or a 10-year Btrfs loopback fixture) in **~1–2 minutes** without rebuilding the 50+ GiB archive—so OSCAR v4.1.0's Historical Backfill Worker naturally backfills realistic DTCs from raw Parquet V2 observations—use `enrich-health-signals.sh` (backed by `HealthSignalEnricher.java`):

- **Zero host Python dependencies:** Uses OSCAR's own Java runtime and `/opt/oscar/lib/*` (`duckdb_jdbc`, `postgresql`, `gson`, `sensorhub-datastore-postgis`).
- **Live catalog discovery:** Dynamically reads `obs_datastreams`, `foi`, `oscar_archive_generation`, `oscar_archive_schema_blob`, and `oscar_obs_latest`, assigning new observation `id_value`s strictly above `MAX(id) + 10,000,000` with adaptive sample density so existing 1 Hz rows never dilute diurnal/alignment/rainfall signals.
- **100% idempotent & cleanly reversible:** Tags every additive generation with deterministic UUIDs and verification marker `oscar-10yr-health-enrich-v1:*` (revision `9101`). Re-running skips already-applied generations unless `--force` is passed; `--revert` deletes **only** the enrichment generations, their Parquet/manifest/schema triplets, and any enrichment-created host shards without touching a single original 10-year row.
- **Additive signal coverage (< 50 MB across trailing 45 days + 2024/2025 7-day recurrence windows):**
  - `Lane07`: Afternoon sun-facing `g2`/`g4` diurnal PMT thermal swing (`>25%` 16:00–18:00 UTC -> `DIAG-GAMMA-DIURNAL`) + post-tamper pillar alignment offset (`DIAG-GAMMA-ALIGNMENT`).
  - `Lane12`: Recurring daytime shift-hour quick-recovery `Fault - Gamma High` bursts (`08:00–17:00` UTC -> `DIAG-GAMMA-HIGH-REPEAT`) + parked-vehicle background suppression dips & sub-threshold gamma alarms (`DIAG-GAMMA-SUPPRESSION`).
  - `Lane19`: Chattering tamper (`<30s` dwell -> `DIAG-TAMPER-FLAP`) + ghost `<1s` occupancies & missing / `>100 kph` speed artifacts (`DIAG-OCC-SPEED-ANOMALY`) + mid-day `GX` counter reset & `SG1..SG3` setup/mask change (`DIAG-CONFIG-OR-REBOOT`).
  - `Lane24`: Early-morning `~06:00` UTC He-3 neutron HV corona (`DIAG-NEUTRON-CORONA`) + single-channel `g3` bidirectional HV arcing spikes with Fano `> 3.0` (`DIAG-GAMMA-HV-SHORT`) + master-only gamma-induced neutron crosstalk (`DIAG-RF-GAMMA-NEUTRON`).
  - `Lane31`: Camera `connectionStatus` disconnect clusters + declining `vehicleOcr` confidence / null-rate drift (`DIAG-CAM-OPTICS-OCR`).
  - `Lanes 01–05`: Correlated `<= 3s` multi-lane RPM disconnect burst (`DIAG-NET-CORRELATED-DROP`) + simultaneous tamper & battery-depletion comm loss (`DIAG-POWER-LOSS-TAMPER`).
  - Site-wide trailing 18–24h `Rn-222 -> Pb-214` 3-hour rainfall washout (`>= 18%` gamma rise with flat neutron -> `DIAG-WEATHER-RAINFALL`).
  - Mobile (`RS-350` & `Kromek D5`, if registered in `obs_datastreams`): Battery runtime decay & cold-start stabilization / K-40 drift (`DIAG-MOBILE-STAB-BATT`).
  - Optional `--seed-host-history=true` (default on for test labs): Writes **only** `rollups/host/YYYY-MM.ndjson.gz` (never synthetic lane/mobile rollups) to demonstrate `DIAG-HOST-STORAGE-THERMAL` and `DIAG-UPS-POWER-QUALITY` trends alongside 100%-backfilled lane/mobile rollups.

```bash
# Enrich any running Docker Compose OSCAR deployment (Ubuntu, Staging OpenZFS, or Windows 11 + WSL 2)
./enrich-health-signals.sh --container oscar-oscar-1 --anchor-date now

# Enrich the portable 10-year Btrfs loopback stack (anchored at 2026-12-01)
./enrich-health-signals.sh --container oscar-10yr-oscar-1 --anchor-date 2026-12-01

# Re-apply from scratch (reverts prior enrichment marker first) or disable host-only rollup seeding
./enrich-health-signals.sh --container oscar-oscar-1 --anchor-date now --force --seed-host-history=false

# Cleanly revert ONLY the enrichment generations, Parquet files, and host shards
./enrich-health-signals.sh --container oscar-oscar-1 --revert

# Direct host JVM execution (without Docker) or standalone zero-PG DuckDB self-test
./enrich-health-signals.sh --oscar-lib /path/to/oscar-lib --self-test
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
