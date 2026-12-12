# Continuous UI Endurance & Adjudication Harness

`src/ui-endurance.ts` (`npm run test:ui-endurance` / `./scripts/run-ui-endurance.sh`) continuously validates live OSCAR Viewer alarm population, Operational View isolation, Progressive Web App (PWA) Service Worker notifications, and the full Adjudication UI over arbitrarily long multi-hour or multi-day endurance runs.

## Architecture

The runner launches headless Chromium with TLS SubjectPublicKeyInfo (`--ignore-certificate-errors-spki-list`) pinning derived from the target HTTPS endpoint so `/sw.js` activates cleanly on self-signed test certificates without mutating host trust stores.

Two isolated browser contexts run concurrently:

1. **Wallboard Watcher Context (`wallboardContext`)** — simulates 24/7 command-center displays:
   - **Tab 1 — Unscoped Dashboard (`/`)**: Never reloads across the entire run (`window.__oscarUnscopedMountId` verified every cycle). Validates all configured `LaneStatus` cards, `/manifest.json`, `/sw.js` activation, live MQTT `EventTable` Page-0 population (`assessPageZeroAlarmVisibility`), live `alarm-notification-*` emission, and Chrome DevTools Protocol memory/DOM/listener metrics (`JSHeapUsedSize`, `Nodes`, `JSEventListeners`).
   - **Tab 2 — Scoped Operational View (`/?view=<viewKey>`)**: Holds long-lived WebSocket subscriptions across multi-cycle view epochs rotating through all 7 canonical operational views (`east-gate`, `west-gate`, `north-gate`, `south-gate`, `pedestrian`, `entrance`, `exit`). Enforces fail-closed scope isolation (`assessScopedViewIsolation`) across `LaneStatus` cards, `EventTable` rows, and Service Worker notification payloads (`data.viewKey`).

2. **Operator Workstation Context (`operatorContext`)** — continuously exercises every adjudication surface across both unscoped and scoped views while strictly excluding `TEST_LANE_LABEL` (`Lane50`) by default (opt in to all-lanes adjudication with `--include-reserved-lane` or `OSCAR_UI_ENDURANCE_INCLUDE_RESERVED_LANE=true`), recycling only the operator page tab every `--operator-recycle-cycles` (default `12`) so native Chromium `<video>` media buffers stay flat across multi-day runs while `wallboardContext` and `operatorContext` cookies/Service Worker remain untouched, and yielding automatically whenever `/run/lock/oscar-regression-suite/suite.lock` is held by a regression run:
   - **`pwa-notification-detail`**: Inspects live Service Worker `alarm-notification-*` notifications, verifies `dismiss` handling, triggers real `sw.js` `NotificationEvent('notificationclick', { action: 'view-alarm' })` routing into `/event-details?eventId=<obsId>`, and exercises the complete `AdjudicationDetail` form:
     - Empty-code (`Code 0`) submission guard,
     - `Spectroscopic QR Code Scanner` dialog with deterministic camera preview/scan, `Clear All` / `Delete scanned code`, and `MediaStreamTrack` release verification (`activeTrackCount === 0`),
     - Multi-file attachment plus rotating secondary-inspection `.spe` and `.n42` (`.n42.xml`, spectroscopic `.xml`) uploads from `spectroscopic-files/` (or `--spectra-dir` / `OSCAR_SPECTRA_DIR`), exercising `WebID` controls (`Detector Response Function = auto`, `Spectrum Type`, `Synthesize Background`), **Upload to WebID**, OSCAR **`N42 Report`** rendering (`[data-testid="n42-report-section"]`), and Sandia **`WebID Analysis Results`** (`[data-testid="webid-analysis-section"]`),
     - Operator-equivalent isotope & disposition selection: clicking **Use Selected Result** when Sandia WebID returns a highest-confidence isotope, falling back to **Use Device Result** when OSCAR's `N42 Report` shows a device-identified nuclide, or selecting `Code 7: RIID/ASP Indicates Background Only` with no threat isotope on unalarmed nuisance/background spectra (and matching `Code 1` SNM, `Code 3` Medical, `Code 5` Industrial, `Code 4` NORM, or `Code 2` Unknown when isotopes are selected),
     - OCR-only `Vehicle ID` handling (`resolveFormOcrVehicleId` + `resolveEffectiveEnduranceVehicleId`): preserves `<VehicleIdOcr />` auto-fill or selects a live `[data-testid^="ocr-chip-"]` OCR suggestion chip when OCR produced a read for the occupancy, and leaves `Vehicle ID` blank (`""`) when OCR produced no read—never assigning random or synthetic fleet IDs,
     - `Confirm Adjudication Submission` summary verification, `Cancel` preservation check, `Confirm & Submit`, ConSys REST persistence (`adjudicatedIdsCount >= 1`), and reloaded `Logged Adjudications` + `N42 Report` + bucket evidence verification.
   - **`scoped-quickview-inline`**: Opens inline `QuickView` (`EventPreview`) on scoped `/?view=<viewKey>`, verifies `Occupancy ID`, `Share occupancy`, and `Export alarm QR` controls, exercises `Reset` (clearing fields and re-disabling `Submit`), restores `Vehicle ID` after `Reset` only when it came from OCR on that occupancy, submits `Code 9`, and verifies live row removal from `alarmtable` without reloading.
   - **`event-log-filter-detail`**: Exercises `/event-log` and `/event-log?view=<viewKey>` with `NestedEventFilterDialog` (`Advanced filters`), verifies the interactive UpSet alarm co-occurrence plot (`[data-testid="event-log-upset-plot"]`), adjudicates via `/event-details` using OCR-only `Vehicle ID` population (including rotating `.spe`/`.n42` secondary-inspection uploads), and verifies `Adjudicated = Yes` in `/event-log`.
   - **`bounded-bulk-adjudication`**: Selects strictly **2** non-reserved alarm rows (never `Select all filtered alarms`), tests `Clear selection`, submits `Bulk adjudication` (`2 succeeded; 0 failed.`) with the shared `Vehicle ID` field left blank so each occupancy preserves its own OCR `Vehicle ID` (or blank when none), and verifies both rows disappear live from `alarmtable` and persist in ConSys.

## Supplying Local `.spe` and `.n42` Secondary-Inspection Files

Place your own secondary-inspection `.spe` and `.n42` (`.n42.xml`, vendor spectroscopic `.xml`) files — including active source identifications, paired `-gamma.spe` / `-neutron.spe` files, paired foreground/background files, and unalarmed nuisance/background files — inside git-ignored [`../spectroscopic-files/`](../spectroscopic-files/README.md) (or point `--spectra-dir <path>` / `OSCAR_SPECTRA_DIR=/path/to/spectra` at an external directory):

```bash
# Uses <repo>/spectroscopic-files/ automatically when populated
./scripts/run-ui-endurance.sh --max-cycles 4

# Or supply an external directory explicitly
./scripts/run-ui-endurance.sh --spectra-dir /path/to/riid-spectra --continuous --interval-ms 20000
```

See [`spectroscopic-files/README.md`](../spectroscopic-files/README.md) for supported RIID file formats, companion pairing rules, and Git hygiene requirements (**never commit spectroscopic data files to Git**). When no local spectroscopic files are present, the runner automatically falls back to synthetic WebID control validation so clean checkouts still run out of the box.

## Usage

Bounded 4-cycle verification (runs all 4 adjudication workflows once):

```bash
./scripts/run-ui-endurance.sh --max-cycles 4
```

Continuous daemon mode (rotates across all workflows and all 7 operational views indefinitely until `SIGINT`/`SIGTERM`):

```bash
./scripts/run-ui-endurance.sh --continuous --interval-ms 20000 --scoped-hold-cycles 4
```

Read-only wallboard + PWA endurance mode (zero adjudications):

```bash
./scripts/run-ui-endurance.sh --continuous --read-only-wallboard
```

Mixed live + historical deployments (for example 6 active lanes on top of a 50-lane 10-year archive): restrict operator adjudication candidates and operator scoped views to active lanes while keeping full-fleet wallboard card-count and operational-view isolation checks across all 50 lanes:

```bash
OSCAR_UI_ENDURANCE_ADJUDICATE_LANES=Lane45,Lane46,Lane47,Lane48,Lane49,Lane50 \
  ./scripts/run-ui-endurance.sh --continuous
```

All-lanes adjudication mode (opt in to adjudicating alarms on the reserved `TEST_LANE_LABEL` lane such as `Lane50` alongside all other lanes when no concurrent reserved-lane fault-injection run is active):

```bash
./scripts/run-ui-endurance.sh --continuous --include-reserved-lane
# or:
OSCAR_UI_ENDURANCE_INCLUDE_RESERVED_LANE=true ./scripts/run-ui-endurance.sh --continuous
```

## Output Artifacts

Each run writes private (`0700`/`0600`) crash-safe artifacts under `results/ui-endurance/<run-id>/`:

- `summary.json` and `summary.md` — atomically updated after every cycle
- `wallboard-samples.csv` — per-cycle unscoped/scoped wallboard checks & CDP heap/DOM/listener telemetry
- `adjudications.csv` — per-cycle operator workflow results & ConSys verification
- `cycles.jsonl` — structured cycle log
- `errors.csv` and `evidence/*.png` — console/network diagnostics and failure screenshots

## Multi-Station Full-Workflow Scoped UI Endurance Swarm (`ui-endurance-swarm`)

To simulate an entire multi-station large port/border control room concurrently clearing alarms against the same OSCAR server — with real per-station Chromium browsers, real WebSocket/HLS/HTTP2 concurrency, real end-to-end operator adjudication workflows, and zero alarms slipping through the cracks — use `scripts/run-ui-endurance-swarm.sh` (`npm run test:ui-endurance-swarm`):

```bash
# Default 6-station full-site topology on a canonical 50-lane deployment:
#   5 disjoint gate operator stations (east-gate, west-gate, north-gate, south-gate, pedestrian; 10 lanes each)
#   + 1 unscoped 50-lane Command Center wallboard & rotating isolation verifier
./scripts/run-ui-endurance-swarm.sh \
  --preset six-station \
  --continuous \
  --interval-ms 15000 \
  --busy-interval-ms 2000 \
  --stagger-ms 3000 \
  --include-reserved-lane
```

Each station runs as a **completely separate OS process and headless Chromium instance** with its own cookies, TLS sockets, Service Worker registration, and output directory under `results/ui-endurance-swarm/<run-id>/stations/<station-id>/`.

- **Strict Scoped Isolation (`--pin-view` + `--skip-unscoped-wallboard`):** Each operator station pins 100% of its workflows (`pwa-notification-detail`, `scoped-quickview-inline`, `event-log-filter-detail`, `bounded-bulk-adjudication`) to its assigned operational view so sibling stations never collide on the same lanes.
- **Adaptive Real-Operator Queue Draining (`--busy-interval-ms`):** Whenever unadjudicated alarms remain in a station's pinned view, the station advances to the next alarm after `--busy-interval-ms` (default `2000ms`) instead of waiting for the idle `--interval-ms` (`15000ms`), draining queues continuously in real time while still resting cleanly when idle or yielding to `/run/lock/oscar-regression-suite/suite.lock`.
- **Optional Per-Station Credentials:** Pass `--stations east-gate:op1:PASS_OP1,west-gate:op2:PASS_OP2,...,wallboard` to authenticate each station with a distinct OSCAR operator account (passwords are read strictly from environment variables, never CLI arguments).
- **Live Aggregated Swarm Reports:** The supervisor atomically refreshes `results/ui-endurance-swarm/<run-id>/swarm-summary.{json,md}` every 10 seconds with per-station pass/fail/skip counts, alarms cleared/hr, `p50`/`p95`/`max` end-to-end adjudication latency, JS heap, errors, restarts, and site-wide queue backlog verdict (`CLEAR`, `ACTIVE_DRAINING`, or `ELEVATED_BACKLOG`).
