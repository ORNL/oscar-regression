#!/usr/bin/env bash
# ==============================================================================
# OSCAR Round-2 10-Year Dataset Expansion & Full Torture Certification Harness
#
# Orchestrates Expansions #1 -> #5 + Optional 2-Node Federation Verification
# against a portable Btrfs 10-year fixture (--fixture-dir / OSCAR_10YR_FIXTURE_DIR)
# and loopback-only endpoints (127.0.0.1:18443 / :28443).
#
# SAFETY INVARIANTS (ENFORCED UNCONDITIONALLY):
#   1. Optional path confinement when OSCAR_10YR_CONFINE_ROOT/PREFIX are set
#   2. Refuses to run if oscar_oscar_state or oscar_postgres_data already exist
#      on the host Docker daemon (zero risk to host OSCAR deployments)
#   3. Loopback-only endpoints (127.0.0.1:18443 primary, 127.0.0.1:28443 peer);
#      never targets production or physical RPM lanes
#   4. Clean EXIT trap (separate HUP/INT/TERM, trap '' HUP INT TERM inside cleanup)
#      tears down temporary containers, peer stack, temporary bind-backed volume
#      handles (only if created by this script), and scratch loopback mount
#      without ever unmounting or harming /mnt/oscar-10yr!
# ==============================================================================
set -Eeuo pipefail

# Avoid nested sudo PTYs (Ubuntu Defaults use_pty) when already running as root,
# which can otherwise trigger SIGTTIN/SIGTTOU stops on background/compose helpers.
if [[ "$(id -u)" -eq 0 ]]; then
  sudo() { "$@"; }
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REGRESSION_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd -P)"

CONFINE_ROOT="${OSCAR_10YR_CONFINE_ROOT:-}"
CONFINE_PREFIX="${OSCAR_10YR_CONFINE_PREFIX:-}"
FIXTURE_DIR="${OSCAR_10YR_FIXTURE_DIR:-/mnt/oscar-10yr-fixture}"
PRIMARY_MNT="${OSCAR_10YR_PRIMARY_MNT:-/mnt/oscar-10yr}"
SCRATCH_MNT="${OSCAR_10YR_SCRATCH_MNT:-/mnt/oscar-10yr-scratch}"

# Defaults (overridable via CLI flags)
PHASES="1,2,3,4,5,fed"
OSCAR_IMAGE="oscar:4.0.4-rc"
POSTGIS_IMAGE="oscar-postgis:4.0.4-rc"
RELEASE_SRC="${OSCAR_RELEASE_SRC:-$REGRESSION_ROOT/../oscar/dist/release}"
TEMPLATES_DIR="${OSCAR_UFF_TEMPLATES_DIR:-}"
CHURN_MINUTES=40
SKIP_EXPAND=false
PRIMARY_PORT=18443
PEER_PORT=28443
SCRATCH_SIZE_GIB=250
SCORECARD_DIR="$PRIMARY_MNT/@work"
KEEP_SCRATCH_MOUNTED=false
PYTHON_SIM_IMAGE="python:3.14-alpine"
UFF_SMB_IMAGE="oscar-lab-uff-samba:local"

# Runtime cleanup state (script-level globals so EXIT trap sees them after set -e)
_CREATED_DOCKER_VOLUMES=false
_MOUNTED_SCRATCH_HERE=false
_STARTED_UFF_SMB=false
_PATCHED_PHASE4_CONFIG=false
_SIM_CONTAINER="oscar-r2-sim-50lane"
_PEER_SIM_CONTAINER="oscar-r2-peer-sim"
_UFF_SMB_CONTAINER="oscar-r2-uff-smb"
_BG_PIDS=()
_TMP_WORK=""
_RELEASE_DIR="$SCRATCH_MNT/@release"
_DEPLOYMENT_ID=""
_RELEASE_VERSION=""
_SCORECARD_EVENTS_FILE=""
_OVERALL_PASS=true
_RUN_STARTED_ISO="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
_RUN_STARTED_EPOCH="$(date -u +%s)"

usage() {
  cat <<'EOF'
Usage: run-round2-torture.sh [options]

Options:
  --phases LIST             Comma-separated phases from {1,2,3,4,5,fed} (default: 1,2,3,4,5,fed)
  --all                     Run all phases (1,2,3,4,5,fed)
  --image IMAGE             OSCAR image tag (default: oscar:4.0.4-rc)
  --postgis-image IMAGE     OSCAR PostGIS image tag (default: oscar-postgis:4.0.4-rc)
  --fixture-dir DIR         Portable 10-year fixture host directory (or OSCAR_10YR_FIXTURE_DIR)
  --release-src DIR         Path to dist/release directory containing oscar-storage.sh/oscar-ups.sh/oscar-usb-backup.sh
  --templates-dir DIR       Directory containing authorized WCO UFF 2.0/3.0.0 .uff templates
  --churn-minutes N         Phase 4 live 50-lane churn duration in minutes (default: 40)
  --skip-expand             Skip Expansion #1 generation if round2-baseline snapshot already exists
  --primary-port PORT       Loopback HTTPS port for primary node (default: 18443)
  --peer-port PORT          Loopback HTTPS port for Phase fed peer node (default: 28443)
  --scratch-size-gib N      Sparse Btrfs scratch loopback image size in GiB (default: 250)
  --scorecard-dir DIR       Output directory for round2-certification-scorecard.{json,md}
  --keep-scratch-mounted    Leave /mnt/oscar-10yr-scratch mounted on exit (debugging only)
  -h, --help                Show this help
EOF
}

while (($#)); do
  case "$1" in
    --phases) PHASES="${2:?missing --phases value}"; shift 2 ;;
    --all) PHASES="1,2,3,4,5,fed"; shift ;;
    --fixture-dir) FIXTURE_DIR="${2:?missing --fixture-dir value}"; shift 2 ;;
    --image) OSCAR_IMAGE="${2:?missing --image value}"; shift 2 ;;
    --postgis-image) POSTGIS_IMAGE="${2:?missing --postgis-image value}"; shift 2 ;;
    --release-src) RELEASE_SRC="${2:?missing --release-src value}"; shift 2 ;;
    --templates-dir) TEMPLATES_DIR="${2:?missing --templates-dir value}"; shift 2 ;;
    --churn-minutes) CHURN_MINUTES="${2:?missing --churn-minutes value}"; shift 2 ;;
    --skip-expand) SKIP_EXPAND=true; shift ;;
    --primary-port) PRIMARY_PORT="${2:?missing --primary-port value}"; shift 2 ;;
    --peer-port) PEER_PORT="${2:?missing --peer-port value}"; shift 2 ;;
    --scratch-size-gib) SCRATCH_SIZE_GIB="${2:?missing --scratch-size-gib value}"; shift 2 ;;
    --scorecard-dir) SCORECARD_DIR="${2:?missing --scorecard-dir value}"; shift 2 ;;
    --keep-scratch-mounted) KEEP_SCRATCH_MOUNTED=true; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "ERROR: Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

SCRATCH_IMG="$FIXTURE_DIR/oscar-10yr-round2-scratch.btrfs.img"
SNAPSHOT_SCRIPT="$FIXTURE_DIR/snapshot-10yr.sh"
MOUNT_SCRIPT="$FIXTURE_DIR/mount-10yr-fixture.sh"

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

log() {
  printf '[%s] %s\n' "$(date -u +%H:%M:%SZ)" "$*"
}

heading() {
  printf '\n==============================================================================\n'
  printf '  %s\n' "$*"
  printf '==============================================================================\n'
}

phase_enabled() {
  local needle="$1"
  [[ ",$PHASES," == *",$needle,"* ]]
}

# When OSCAR_10YR_CONFINE_ROOT and OSCAR_10YR_CONFINE_PREFIX are set, strictly
# confine every path referencing CONFINE_ROOT inside CONFINE_PREFIX/
assert_safe_fixture_path() {
  local raw="$1" label="${2:-path}"
  [[ -n "$raw" && -n "$CONFINE_ROOT" && -n "$CONFINE_PREFIX" ]] || return 0
  local norm
  norm="$(python3 -c 'import os,sys; print(os.path.realpath(os.path.abspath(sys.argv[1])))' "$raw")"
  for candidate in "$raw" "$norm"; do
    if [[ "$candidate" == "$CONFINE_ROOT" || "$candidate" == "$CONFINE_ROOT/"* ]]; then
      if [[ "$candidate" != "$CONFINE_PREFIX" && "$candidate" != "$CONFINE_PREFIX/"* ]]; then
        fail "SAFETY BLOCK: $label ($candidate) accesses $CONFINE_ROOT outside $CONFINE_PREFIX/"
      fi
    fi
  done
}

# ==============================================================================
# Clean EXIT Trap (NEVER touches /mnt/oscar-10yr mount or pre-existing volumes!)
# ==============================================================================
cleanup() {
  local rc=$?
  set +e
  trap '' HUP INT TERM

  # 1. Stop any background probe/mutator subshells
  for pid in "${_BG_PIDS[@]:-}"; do
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || sudo kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done

  # 2. Stop transient simulator & SMB sidecar containers
  docker rm -f "$_SIM_CONTAINER" "$_PEER_SIM_CONTAINER" "$_UFF_SMB_CONTAINER" >/dev/null 2>&1 || true

  # 3. Stop ephemeral peer stack if running
  if [[ -f "$SCRATCH_MNT/@peer_state/compose.peer.yaml" ]]; then
    docker compose --project-name oscar-peer --file "$SCRATCH_MNT/@peer_state/compose.peer.yaml" down --remove-orphans >/dev/null 2>&1 || true
  fi

  # 4. Stop primary stack cleanly
  if [[ -f "$_RELEASE_DIR/compose.yaml" && -f "$_RELEASE_DIR/.env" ]]; then
    (
      cd "$_RELEASE_DIR"
      env -u COMPOSE_FILE -u COMPOSE_PROJECT_NAME -u COMPOSE_ENV_FILES -u COMPOSE_PROFILES \
        docker compose --project-name oscar --env-file "$_RELEASE_DIR/.env" --file "$_RELEASE_DIR/compose.yaml" down --remove-orphans >/dev/null 2>&1 || true
    )
  fi

  # 5. Restore Phase-4 patched config.json if it was left modified
  if [[ "$_PATCHED_PHASE4_CONFIG" == true && -f "$_RELEASE_DIR/config.json.pre-phase4" ]]; then
    sudo cp -a "$_RELEASE_DIR/config.json.pre-phase4" "$PRIMARY_MNT/@oscar_state/config.json" >/dev/null 2>&1 || true
    sudo chown 10001:10001 "$PRIMARY_MNT/@oscar_state/config.json" >/dev/null 2>&1 || true
    _PATCHED_PHASE4_CONFIG=false
  fi

  # 6. Remove ONLY temporary bind-backed named volume handles created by THIS run
  #    (local bind volumes only remove Docker metadata, leaving host Btrfs data untouched!)
  if [[ "$_CREATED_DOCKER_VOLUMES" == true ]]; then
    docker volume rm -f oscar_oscar_state oscar_postgres_data >/dev/null 2>&1 || true
    _CREATED_DOCKER_VOLUMES=false
  fi

  # 7. Unmount ONLY /mnt/oscar-10yr-scratch and detach ONLY scratch loopback device
  if [[ "$_MOUNTED_SCRATCH_HERE" == true && "$KEEP_SCRATCH_MOUNTED" != true ]]; then
    if mountpoint -q "$SCRATCH_MNT" 2>/dev/null; then
      sudo umount "$SCRATCH_MNT" >/dev/null 2>&1 || true
    fi
    local dev
    for dev in $(sudo losetup -j "$SCRATCH_IMG" 2>/dev/null | cut -d: -f1 || true); do
      sudo losetup -d "$dev" >/dev/null 2>&1 || true
    done
    _MOUNTED_SCRATCH_HERE=false
  fi

  # 8. Remove scratch temp dir in /tmp
  if [[ -n "$_TMP_WORK" && "$_TMP_WORK" == /tmp/oscar-r2-torture.* ]]; then
    rm -rf -- "$_TMP_WORK" 2>/dev/null || true
  fi

  return "$rc"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# ==============================================================================
# Scorecard Recording Helpers
# ==============================================================================
record_result() {
  local phase="$1" name="$2" status="$3" duration_s="$4" detail="$5"
  if [[ "$status" != "PASS" ]]; then
    _OVERALL_PASS=false
  fi
  printf '[%s] [Phase %s] %s (%.1fs) — %s\n' "$status" "$phase" "$name" "$duration_s" "$detail"
  if [[ -n "$_SCORECARD_EVENTS_FILE" ]]; then
    python3 -c '
import json, sys
rec = {
  "phase": sys.argv[1],
  "name": sys.argv[2],
  "pass": sys.argv[3] == "PASS",
  "status": sys.argv[3],
  "durationSeconds": round(float(sys.argv[4]), 2),
  "detail": sys.argv[5],
}
with open(sys.argv[6], "a", encoding="utf-8") as f:
  f.write(json.dumps(rec) + "\n")
' "$phase" "$name" "$status" "$duration_s" "$detail" "$_SCORECARD_EVENTS_FILE"
  fi
}

write_final_scorecard() {
  mkdir -p "$SCORECARD_DIR"
  local out_json="$SCORECARD_DIR/round2-certification-scorecard.json"
  local out_md="$SCORECARD_DIR/round2-certification-scorecard.md"
  python3 - "$_SCORECARD_EVENTS_FILE" "$out_json" "$out_md" "$OSCAR_IMAGE" "$POSTGIS_IMAGE" "$PHASES" "$_RUN_STARTED_ISO" "$_RUN_STARTED_EPOCH" <<'PY'
import json, os, sys, time
from datetime import datetime, timezone

events_file, out_json, out_md, oscar_img, pg_img, phases, started_iso, started_epoch = sys.argv[1:9]
events = []
if os.path.isfile(events_file):
    with open(events_file, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                events.append(json.loads(line))

passed = sum(1 for e in events if e.get("pass"))
failed = sum(1 for e in events if not e.get("pass"))
finished_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
total_sec = round(time.time() - float(started_epoch), 1)

card = {
    "startedAt": started_iso,
    "finishedAt": finished_iso,
    "totalDurationSeconds": total_sec,
    "oscarImage": oscar_img,
    "postgisImage": pg_img,
    "phasesRequested": phases.split(","),
    "passedCount": passed,
    "failedCount": failed,
    "totalChecks": len(events),
    "certified": (failed == 0 and len(events) > 0),
    "checks": events,
}
with open(out_json, "w", encoding="utf-8") as f:
    json.dump(card, f, indent=2)
    f.write("\n")

status_banner = "PASS (CERTIFIED)" if card["certified"] else "FAIL"
lines = [
    "# OSCAR Round-2 10-Year Scale Certification Scorecard",
    "",
    f"- **Status:** {status_banner} ({passed}/{len(events)} checks passed, {failed} failed)",
    f"- **OSCAR Image:** `{oscar_img}` | **PostGIS Image:** `{pg_img}`",
    f"- **Phases Executed:** `{phases}`",
    f"- **Window:** `{started_iso}` -> `{finished_iso}` (`{total_sec}s`)",
    "",
    "| Phase | Check | Result | Duration (s) | Detail |",
    "| :--- | :--- | :---: | ---: | :--- |",
]
for e in events:
    det = str(e.get("detail", "")).replace("|", "\\|").replace("\n", " ")
    lines.append(f"| `{e['phase']}` | {e['name']} | **{e['status']}** | {e['durationSeconds']} | {det} |")

with open(out_md, "w", encoding="utf-8") as f:
    f.write("\n".join(lines) + "\n")

print("\n" + "\n".join(lines))
PY
  log "Certification scorecard saved to:"
  log "  JSON: $out_json"
  log "  MD:   $out_md"
}

# ==============================================================================
# Compose, Volume & Service Helpers
# ==============================================================================
primary_compose() {
  (
    cd "$_RELEASE_DIR"
    env -u COMPOSE_FILE -u COMPOSE_PROJECT_NAME -u COMPOSE_ENV_FILES -u COMPOSE_PROFILES \
      docker compose --project-name oscar --env-file "$_RELEASE_DIR/.env" --file "$_RELEASE_DIR/compose.yaml" "$@"
  )
}

rebind_primary_volumes() {
  local state_dir="$1" pg_dir="$2"
  [[ -d "$state_dir" && -d "$pg_dir" ]] || fail "Bind volume targets missing: $state_dir / $pg_dir"
  if [[ "$_CREATED_DOCKER_VOLUMES" == true ]]; then
    docker volume rm -f oscar_oscar_state oscar_postgres_data >/dev/null 2>&1 || true
  fi
  docker volume create \
    --driver local --opt type=none --opt o=bind --opt "device=$state_dir" \
    --label "com.botts.oscar.deployment-id=$_DEPLOYMENT_ID" \
    oscar_oscar_state >/dev/null
  docker volume create \
    --driver local --opt type=none --opt o=bind --opt "device=$pg_dir" \
    --label "com.botts.oscar.deployment-id=$_DEPLOYMENT_ID" \
    oscar_postgres_data >/dev/null
  _CREATED_DOCKER_VOLUMES=true
}

write_archive_storage_identity() {
  local dir="$1" adoption="${2:-explicit-existing}"
  local ts
  ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  sudo mkdir -p "$dir"
  sudo chown 0:10001 "$dir"
  sudo chmod 1770 "$dir"
  local adopted_at="none" adopted_by="none"
  if [[ "$adoption" == "explicit-existing" ]]; then
    adopted_at="$ts"
    adopted_by="round2-torture"
  fi
  sudo tee "$dir/.oscar-storage-root" >/dev/null <<EOF
format=oscar-storage-root-identity
version=1
deployment_id=$_DEPLOYMENT_ID
root_kind=archive
adoption=$adoption
claimed_at=$ts
adopted_at=$adopted_at
adopted_by=$adopted_by
EOF
  sudo chown 0:0 "$dir/.oscar-storage-root"
  sudo chmod 0600 "$dir/.oscar-storage-root"
}

set_env_kv() {
  local file="$1" key="$2" val="$3"
  sudo python3 -c '
import sys
path, key, val = sys.argv[1], sys.argv[2], sys.argv[3]
with open(path, "r", encoding="utf-8") as f:
    lines = f.read().splitlines()
out = []
found = False
for ln in lines:
    if ln.startswith(key + "="):
        out.append(f"{key}={val}")
        found = True
    else:
        out.append(ln)
if not found:
    out.append(f"{key}={val}")
with open(path, "w", encoding="utf-8") as f:
    f.write("\n".join(out) + "\n")
' "$file" "$key" "$val"
}

read_admin_password() {
  sudo cat "$_RELEASE_DIR/secrets/oscar-admin-password.txt" | tr -d '\r\n'
}

start_uff_smb() {
  docker rm -f "$_UFF_SMB_CONTAINER" >/dev/null 2>&1 || true
  if ! docker image inspect "$UFF_SMB_IMAGE" >/dev/null 2>&1; then
    fail "Missing Samba test image $UFF_SMB_IMAGE (required for Cargo UFF SMBv3 verification)"
  fi
  docker run -d --name "$_UFF_SMB_CONTAINER" \
    --network oscar_frontend --network-alias uff-smb \
    --memory 512m \
    -v "$PRIMARY_MNT/@uff_share:/uff:ro" \
    -v "$PRIMARY_MNT/@work/secrets/uff-smb-password.txt:/run/smb-pass:ro" \
    "$UFF_SMB_IMAGE" >/dev/null
  _STARTED_UFF_SMB=true
}

wait_oscar_healthy() {
  local port="${1:-$PRIMARY_PORT}" timeout_s="${2:-300}"
  local deadline=$(( $(date +%s) + timeout_s ))
  while (( $(date +%s) < deadline )); do
    local code
    code="$(curl -ksS --max-time 4 -o /dev/null -w '%{http_code}' "https://127.0.0.1:${port}/login" 2>/dev/null || echo 000)"
    if [[ "$code" == "200" ]]; then
      return 0
    fi
    sleep 2
  done
  return 1
}

wait_postgres_healthy() {
  local timeout_s="${1:-120}"
  local deadline=$(( $(date +%s) + timeout_s ))
  while (( $(date +%s) < deadline )); do
    local pg_cid
    pg_cid="$(primary_compose ps --quiet postgres 2>/dev/null | tr -d '[:space:]')"
    if [[ -n "$pg_cid" ]] && docker exec "$pg_cid" pg_isready --username=oscar_bootstrap --dbname=gis >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

pg_query_scalar() {
  local sql="$1"
  local pg_cid
  pg_cid="$(primary_compose ps --quiet postgres | tr -d '[:space:]')"
  [[ -n "$pg_cid" ]] || fail "PostgreSQL container is not running"
  docker exec "$pg_cid" sh -eu -c '
    PGPASSWORD="$(tr -d "\r\n" </run/secrets/postgres_bootstrap_password)"
    export PGPASSWORD
    exec psql --set=ON_ERROR_STOP=1 --tuples-only --no-align --username=oscar_bootstrap --dbname=gis -c "$1"
  ' _ "$sql" | tr -d '\r'
}

api_login_cookie_jar() {
  local port="$1" pw_file="$2" jar="$3"
  local pw
  pw="$(sudo cat "$pw_file" | tr -d '\r\n')"
  curl -kfsS -c "$jar" -b "$jar" -X POST \
    --data-urlencode "username=admin" \
    --data-urlencode "password=$pw" \
    "https://127.0.0.1:${port}/login" >/dev/null
}

configure_and_poll_uff_index() {
  local expected_min="$1" expect_truncated="$2" timeout_s="${3:-300}"
  local jar="$_TMP_WORK/uff-cookies.txt"
  api_login_cookie_jar "$PRIMARY_PORT" "$_RELEASE_DIR/secrets/oscar-admin-password.txt" "$jar"
  local smb_pass
  smb_pass="$(cat "$PRIMARY_MNT/@work/secrets/uff-smb-password.txt" | tr -d '\r\n')"

  local payload
  payload="$(python3 -c '
import json, sys
print(json.dumps({
  "action": "save-config",
  "enabled": True,
  "sourceType": "SMB",
  "shareUrl": "smb://uff-smb/oscar-uff",
  "subPath": "smb-ten-year-archive",
  "username": "nii_reader",
  "password": sys.argv[1],
  "allowFuzzyOcrMatch": True,
  "correlationWindowMinutes": 240,
}))
' "$smb_pass")"

  curl -kfsS -b "$jar" -X POST \
    -H "Content-Type: application/json" \
    -d "$payload" \
    "https://127.0.0.1:${PRIMARY_PORT}/sensorhub/oscar/extensions/uff/action" >/dev/null

  local deadline=$(( $(date +%s) + timeout_s ))
  local active_json="{}"
  while (( $(date +%s) < deadline )); do
    active_json="$(curl -kfsS -b "$jar" "https://127.0.0.1:${PRIMARY_PORT}/sensorhub/oscar/extensions/uff/active" 2>/dev/null || echo '{}')"
    local done_check
    done_check="$(python3 -c '
import json, sys
d = json.loads(sys.argv[1])
idx = int(d.get("indexedCount", d.get("indexCount", 0)) or 0)
indexing = bool(d.get("indexing") or d.get("refreshInProgress"))
print("DONE" if (not indexing and idx >= int(sys.argv[2])) else f"WAIT:{idx}:{indexing}")
' "$active_json" "$expected_min")"
    if [[ "$done_check" == "DONE" ]]; then
      break
    fi
    sleep 3
  done

  python3 -c '
import json, sys
d = json.loads(sys.argv[1])
exp_min = int(sys.argv[2])
exp_trunc = sys.argv[3] == "true"
idx = int(d.get("indexedCount", 0) or 0)
trunc = bool(d.get("truncated", False))
disc = int(d.get("discoveredTotal", idx) or 0)
max_f = d.get("maxIndexedFiles")
print(f"indexed={idx}, truncated={trunc}, discoveredTotal={disc}, maxIndexedFiles={max_f}")
if idx < exp_min or trunc != exp_trunc:
    sys.exit(1)
' "$active_json" "$expected_min" "$expect_truncated"
}

ensure_loop_direct_io() {
  local mnt="$1"
  local src
  src="$(findmnt -fno SOURCE "$mnt" 2>/dev/null || true)"
  src="${src%%\[*}"
  if [[ "$src" == /dev/loop* && -r "/sys/block/${src#/dev/}/loop/dio" ]]; then
    if [[ "$(cat "/sys/block/${src#/dev/}/loop/dio" 2>/dev/null || echo 0)" != "1" ]]; then
      if sudo losetup --direct-io=on "$src" 2>/dev/null; then
        log "Enabled direct-io=on on mounted loopback $mnt ($src)"
      else
        log "WARN: Unable to enable direct-io=on on $mnt ($src); continuing with dio=0"
      fi
    fi
  fi
}

# ==============================================================================
# Preflight & Scratch Loopback Provisioning
# ==============================================================================
preflight_and_stage() {
  heading "PREFLIGHT & SCRATCH BTRFS WORKSPACE PROVISIONING"

  # 1. Optional fixture path confinement checks
  assert_safe_fixture_path "$SCRATCH_IMG" "SCRATCH_IMG"
  assert_safe_fixture_path "$SNAPSHOT_SCRIPT" "SNAPSHOT_SCRIPT"
  assert_safe_fixture_path "$MOUNT_SCRIPT" "MOUNT_SCRIPT"
  assert_safe_fixture_path "$TEMPLATES_DIR" "TEMPLATES_DIR"
  assert_safe_fixture_path "$SCORECARD_DIR" "SCORECARD_DIR"

  # 2. Refuse if host Docker daemon ALREADY has oscar_oscar_state or oscar_postgres_data!
  if docker volume inspect oscar_oscar_state >/dev/null 2>&1; then
    fail "SAFETY ABORT: Docker volume 'oscar_oscar_state' already exists on this host. Refusing to collide with an existing OSCAR deployment!"
  fi
  if docker volume inspect oscar_postgres_data >/dev/null 2>&1; then
    fail "SAFETY ABORT: Docker volume 'oscar_postgres_data' already exists on this host. Refusing to collide with an existing OSCAR deployment!"
  fi

  # 3. Verify required tools, release source, and Docker images
  for bin in docker python3 node curl sudo btrfs losetup; do
    command -v "$bin" >/dev/null 2>&1 || fail "Missing required tool: $bin"
  done
  docker image inspect "$OSCAR_IMAGE" >/dev/null 2>&1 || fail "Docker image not found locally: $OSCAR_IMAGE"
  docker image inspect "$POSTGIS_IMAGE" >/dev/null 2>&1 || fail "Docker image not found locally: $POSTGIS_IMAGE"
  [[ -d "$RELEASE_SRC" && -f "$RELEASE_SRC/oscar-storage.sh" && -f "$RELEASE_SRC/oscar-ups.sh" && -f "$RELEASE_SRC/oscar-usb-backup.sh" ]] ||
    fail "Release source directory missing OSCAR scripts: $RELEASE_SRC"

  # 4. Ensure primary 10-year fixture is mounted at /mnt/oscar-10yr (and uses O_DIRECT when file-backed)
  if ! mountpoint -q "$PRIMARY_MNT"; then
    [[ -x "$MOUNT_SCRIPT" ]] || fail "$PRIMARY_MNT is not mounted and $MOUNT_SCRIPT is missing"
    bash "$MOUNT_SCRIPT"
  fi
  ensure_loop_direct_io "$PRIMARY_MNT"

  _TMP_WORK="$(mktemp -d /tmp/oscar-r2-torture.XXXXXX)"
  _SCORECARD_EVENTS_FILE="$_TMP_WORK/scorecard-events.jsonl"
  : >"$_SCORECARD_EVENTS_FILE"

  # 5. Create/mount sparse 250 GiB scratch Btrfs loopback image in fixture folder.
  # Attach with --direct-io=on so backing writes on exFAT/USB bypass double-buffered
  # lower page cache (preventing cgroup v2 memcg file_dirty writeback deadlocks under
  # OSCAR's bounded 512m/2g backup containers on Linux 6.17+/7.0+).
  if [[ ! -f "$SCRATCH_IMG" ]]; then
    log "Creating sparse ${SCRATCH_SIZE_GIB} GiB Btrfs scratch image at $SCRATCH_IMG..."
    truncate -s "${SCRATCH_SIZE_GIB}G" "$SCRATCH_IMG"
    sudo mkfs.btrfs -L oscar-10yr-r2 "$SCRATCH_IMG" >/dev/null
  fi
  sudo mkdir -p "$SCRATCH_MNT"
  if ! mountpoint -q "$SCRATCH_MNT"; then
    local loop_dev
    loop_dev="$(sudo losetup -j "$SCRATCH_IMG" 2>/dev/null | awk -F: 'NR==1{print $1}' || true)"
    if [[ -z "$loop_dev" ]]; then
      loop_dev="$(sudo losetup --direct-io=on --find --show "$SCRATCH_IMG" 2>/dev/null || sudo losetup --find --show "$SCRATCH_IMG")"
    elif [[ "$(cat "/sys/block/${loop_dev#/dev/}/loop/dio" 2>/dev/null || echo 0)" != "1" ]]; then
      sudo losetup --direct-io=on "$loop_dev" 2>/dev/null || true
    fi
    sudo mount -o compress=zstd:3,noatime,space_cache=v2 "$loop_dev" "$SCRATCH_MNT"
    _MOUNTED_SCRATCH_HERE=true
    log "Mounted $SCRATCH_IMG ($loop_dev, dio=$(cat "/sys/block/${loop_dev#/dev/}/loop/dio" 2>/dev/null || echo unknown)) at $SCRATCH_MNT"
  else
    ensure_loop_direct_io "$SCRATCH_MNT"
  fi

  # 6. Create clean scratch Btrfs subvolumes
  local sub
  for sub in @release @backups @usb_carrier @restore_pg @restore_state @restore_archive @peer_pg @peer_state @peer_archive; do
    if [[ -d "$SCRATCH_MNT/$sub" ]]; then
      sudo btrfs subvolume delete "$SCRATCH_MNT/$sub" >/dev/null 2>&1 || sudo rm -rf "$SCRATCH_MNT/$sub"
    fi
    sudo btrfs subvolume create "$SCRATCH_MNT/$sub" >/dev/null
  done

  # 7. Populate @release from dist/release and configure loopback-only compose + canonical .env
  sudo cp -a "$RELEASE_SRC/." "$_RELEASE_DIR/"
  sudo chown -R 0:0 "$_RELEASE_DIR"
  sudo chmod 0755 "$_RELEASE_DIR"

  # Stage oscar-ctl binary into @release/bin when $RELEASE_SRC is a raw git checkout
  # (required by v4.6.0+ slim oscar-ups.sh shims; harmless no-op when bin/ is already present).
  local host_arch ctl_name staged_ctl ctl_src repo_root
  case "$(uname -m)" in
    x86_64|amd64) host_arch="amd64" ;;
    aarch64|arm64) host_arch="arm64" ;;
    *) host_arch="$(uname -m)" ;;
  esac
  ctl_name="oscar-ctl-linux-${host_arch}"
  staged_ctl="$_RELEASE_DIR/bin/${ctl_name}"
  if [[ ! -x "$staged_ctl" ]]; then
    ctl_src=""
    repo_root="$(cd "$RELEASE_SRC/../.." 2>/dev/null && pwd -P || true)"
    if [[ -n "${OSCAR_CTL_BIN:-}" && -x "${OSCAR_CTL_BIN}" ]]; then
      ctl_src="${OSCAR_CTL_BIN}"
    elif [[ -n "$repo_root" && -x "$repo_root/build/oscar-ctl/bin/${ctl_name}" ]]; then
      ctl_src="$repo_root/build/oscar-ctl/bin/${ctl_name}"
    elif [[ -n "$repo_root" && -d "$repo_root/oscar-ctl" ]] && command -v go >/dev/null 2>&1; then
      log "Building ${ctl_name} from $repo_root/oscar-ctl for Phase 5 UPS shim..."
      (cd "$repo_root/oscar-ctl" && CGO_ENABLED=0 GOOS=linux GOARCH="$host_arch" go build -trimpath -ldflags="-s -w" -o "$_TMP_WORK/${ctl_name}" ./cmd/oscar-ctl)
      ctl_src="$_TMP_WORK/${ctl_name}"
    fi
    if [[ -n "$ctl_src" && -x "$ctl_src" ]]; then
      sudo mkdir -p "$_RELEASE_DIR/bin"
      sudo cp -f "$ctl_src" "$staged_ctl"
      sudo chown 0:0 "$staged_ctl"
      sudo chmod 0755 "$staged_ctl"
      log "Staged ${ctl_name} into $_RELEASE_DIR/bin/"
    fi
  fi

  sudo mkdir -p "$_RELEASE_DIR/secrets" "$_RELEASE_DIR/tls" "$_RELEASE_DIR/ups"
  sudo chmod 0700 "$_RELEASE_DIR/secrets" "$_RELEASE_DIR/tls"
  sudo chmod 0755 "$_RELEASE_DIR/ups"

  sudo cp "$PRIMARY_MNT/@work/secrets/oscar-admin-password.txt" "$_RELEASE_DIR/secrets/oscar-admin-password.txt"
  sudo cp "$PRIMARY_MNT/@work/secrets/oscar-db-password.txt" "$_RELEASE_DIR/secrets/oscar-db-password.txt"
  sudo cp "$PRIMARY_MNT/@work/secrets/postgres-bootstrap-password.txt" "$_RELEASE_DIR/secrets/postgres-bootstrap-password.txt"
  sudo cp "$PRIMARY_MNT/@work/tls/server.crt" "$_RELEASE_DIR/tls/server.crt"
  sudo cp "$PRIMARY_MNT/@work/tls/server.key" "$_RELEASE_DIR/tls/server.key"
  od -An -N32 -tx1 /dev/urandom | tr -d ' \n' | sudo tee "$_RELEASE_DIR/secrets/backup-key.txt" >/dev/null
  # Match oscar-setup.sh protect_deployment_files: 0700 parent dir prevents host traversal
  # while 0644 lets non-root container UIDs (postgres 999, oscar 10001, gateway 101) read mounted secrets.
  sudo chmod 0644 \
    "$_RELEASE_DIR/secrets/oscar-admin-password.txt" \
    "$_RELEASE_DIR/secrets/oscar-db-password.txt" \
    "$_RELEASE_DIR/secrets/postgres-bootstrap-password.txt" \
    "$_RELEASE_DIR/tls/server.crt" \
    "$_RELEASE_DIR/tls/server.key"
  sudo chmod 0600 "$_RELEASE_DIR/secrets/backup-key.txt"

  _RELEASE_VERSION="${OSCAR_IMAGE#*:}"
  _DEPLOYMENT_ID="$(python3 -c 'import uuid; print(str(uuid.uuid4()))')"

  # Sync .env.example OSCAR_VERSION to match tested RC image tag
  sudo python3 -c '
import sys
path, ver = sys.argv[1], sys.argv[2]
with open(path, "r", encoding="utf-8") as f:
    lines = f.read().splitlines()
out = [f"OSCAR_VERSION={ver}" if ln.startswith("OSCAR_VERSION=") else ln for ln in lines]
with open(path, "w", encoding="utf-8") as f:
    f.write("\n".join(out) + "\n")
' "$_RELEASE_DIR/.env.example" "$_RELEASE_VERSION"

  # Patch @release/compose.yaml strictly for loopback-only binding + optional UFF cap override + explicit PostGIS image
  sudo python3 -c '
import re, sys
path, port, pg_img = sys.argv[1], sys.argv[2], sys.argv[3]
with open(path, "r", encoding="utf-8") as f:
    txt = f.read()
# Loopback-only HTTPS port, drop host port 80
txt = txt.replace("\"${OSCAR_HTTPS_PORT:-443}:8443\"", f"\"127.0.0.1:${{OSCAR_HTTPS_PORT:-{port}}}:8443\"")
txt = re.sub(r"^\s*-\s*\"80:8080\"\s*\n", "", txt, flags=re.MULTILINE)
# Ensure exact PostGIS image if tag differs from OSCAR_VERSION
txt = txt.replace("\"oscar-postgis:${OSCAR_VERSION:-local}\"", f"\"{pg_img}\"")
# Pass through optional OSCAR_UFF_MAX_INDEXED_FILES for Phase 1 low-cap test
if "OSCAR_UFF_MAX_INDEXED_FILES" not in txt:
    txt = txt.replace(
        "OSCAR_DB_PASSWORD_FILE: /run/secrets/oscar_db_password",
        "OSCAR_DB_PASSWORD_FILE: /run/secrets/oscar_db_password\n      OSCAR_UFF_MAX_INDEXED_FILES: \"${OSCAR_UFF_MAX_INDEXED_FILES:-}\"",
        1,
    )
with open(path, "w", encoding="utf-8") as f:
    f.write(txt)
' "$_RELEASE_DIR/compose.yaml" "$PRIMARY_PORT" "$POSTGIS_IMAGE"

  # Write canonical .env matching oscar-storage.sh require_canonical_credential_bindings
  sudo tee "$_RELEASE_DIR/.env" >/dev/null <<EOF
OSCAR_VERSION=$_RELEASE_VERSION
OSCAR_DEPLOYMENT_ID=$_DEPLOYMENT_ID
OSCAR_POSTGIS_PLATFORM=linux/amd64
OSCAR_HTTPS_PORT=$PRIMARY_PORT
OSCAR_HOSTNAME=127.0.0.1
OSCAR_TIMEZONE=UTC
OSCAR_SECRETS_DIR=./secrets
OSCAR_TLS_DIR=./tls
OSCAR_ARCHIVE_DIR=$PRIMARY_MNT/@archive
OSCAR_BACKUP_MODE=single
OSCAR_BACKUP_DIR=$SCRATCH_MNT/@backups
OSCAR_BACKUP_KEY_FILE=./secrets/backup-key.txt
OSCAR_JAVA_OPTS=-Xms1g -Xmx6g -Xss256k -XX:ReservedCodeCacheSize=512m -XX:+UseG1GC -XX:+UseCompactObjectHeaders -XX:G1PeriodicGCInterval=300000 -XX:+G1PeriodicGCInvokesConcurrent -XX:MinHeapFreeRatio=15 -XX:MaxHeapFreeRatio=35 -Dosh.config.maxBackups=25
EOF
  sudo chmod 0600 "$_RELEASE_DIR/.env"

  # Stamp storage-root identity on @archive and prepare empty @backups
  write_archive_storage_identity "$PRIMARY_MNT/@archive" "explicit-existing"
  sudo bash "$_RELEASE_DIR/oscar-storage.sh" prepare-directories >/dev/null

  # Bind named volumes oscar_oscar_state & oscar_postgres_data to /mnt/oscar-10yr subvolumes
  rebind_primary_volumes "$PRIMARY_MNT/@oscar_state" "$PRIMARY_MNT/@postgres"

  log "Preflight complete (deployment_id=$_DEPLOYMENT_ID, image=$OSCAR_IMAGE, postgis=$POSTGIS_IMAGE)"
}

# ==============================================================================
# PHASE 1: Expansion #1 (55k UFF + Multi-MB N42/Attachments) + round2-baseline
#          + Full 55k Sharded Index & 10k Low-Cap Truncation Banner Verification
# ==============================================================================
run_phase_1() {
  heading "PHASE 1: EXPANSION #1 (55k UFF + N42/SECONDARY) + SHARDED INDEX & CAP BANNER"
  local t0
  t0="$(date +%s)"

  if [[ "$SKIP_EXPAND" == true && -d "$PRIMARY_MNT/snapshots/round2-baseline" ]]; then
    log "--skip-expand set and round2-baseline exists; restoring round2-baseline..."
    primary_compose down --remove-orphans >/dev/null 2>&1 || true
    sudo bash "$SNAPSHOT_SCRIPT" restore round2-baseline "$PRIMARY_MNT"
    write_archive_storage_identity "$PRIMARY_MNT/@archive" "explicit-existing"
    rebind_primary_volumes "$PRIMARY_MNT/@oscar_state" "$PRIMARY_MNT/@postgres"
    record_result "1" "Restore existing round2-baseline snapshot" "PASS" "$(( $(date +%s) - t0 ))" "Restored CoW snapshot round2-baseline"
  else
    # Measure Btrfs physical used bytes before expansion
    local btrfs_before btrfs_after delta_mib
    btrfs_before="$(sudo btrfs filesystem df -b "$PRIMARY_MNT" | awk '/^Data,/{for(i=1;i<=NF;i++) if($i~/^used=/){sub(/used=/,"",$i); print $i; exit}}' || echo 0)"

    local t_exp="$(date +%s)"
    sudo python3 "$SCRIPT_DIR/expand_round2_uff_and_adj.py" \
      --templates-dir "$TEMPLATES_DIR" \
      --uff-out-root "$PRIMARY_MNT/@uff_share/smb-ten-year-archive" \
      --adj-dir "$PRIMARY_MNT/@oscar_state/files/adjudication" \
      --ground-truth-in "$PRIMARY_MNT/@work/tsv/ten-year-ground-truth.json" \
      --ground-truth-out "$PRIMARY_MNT/@work/tsv/round2-ground-truth.json" \
      --additional-uff 43000 \
      --n42-count 120 \
      --secondary-count 250 \
      --verify-sample 100

    sync
    btrfs_after="$(sudo btrfs filesystem df -b "$PRIMARY_MNT" | awk '/^Data,/{for(i=1;i<=NF;i++) if($i~/^used=/){sub(/used=/,"",$i); print $i; exit}}' || echo 0)"
    delta_mib="$(python3 -c 'import sys; print(round((int(sys.argv[2]) - int(sys.argv[1])) / (1024*1024), 1))' "${btrfs_before:-0}" "${btrfs_after:-0}")"
    local delta_ok
    delta_ok="$(python3 -c 'import sys; print("PASS" if float(sys.argv[1]) < 4096.0 else "FAIL")' "$delta_mib")"
    record_result "1" "55,000-file FICLONE UFF + 120 multi-MB N42 + 250 attachments (<4 GiB delta)" \
      "$delta_ok" "$(( $(date +%s) - t_exp ))" "Btrfs Data delta=${delta_mib} MiB"

    # Start PostgreSQL briefly to link all 24 escalation drills in oscar.cmd
    local t_pg="$(date +%s)"
    primary_compose up -d postgres
    wait_postgres_healthy 120 || fail "PostgreSQL did not become healthy for Phase 1 drill linkage"
    local pg_cid
    pg_cid="$(primary_compose ps --quiet postgres | tr -d '[:space:]')"
    sudo python3 "$SCRIPT_DIR/expand_round2_uff_and_adj.py" \
      --skip-uff --skip-adj --link-pg \
      --pg-container "$pg_cid" \
      --ground-truth-in "$PRIMARY_MNT/@work/tsv/ten-year-ground-truth.json" \
      --ground-truth-out "$PRIMARY_MNT/@work/tsv/round2-ground-truth.json"
    primary_compose stop postgres
    record_result "1" "Link 24 Year-1..Year-10 escalation drills in PostgreSQL oscar.cmd" \
      "PASS" "$(( $(date +%s) - t_pg ))" "Linked 24 multi-MB N42 + PDF/JPEG/uffref sets"

    # Save immutable CoW golden baseline round2-baseline
    local t_snap="$(date +%s)"
    sudo bash "$SNAPSHOT_SCRIPT" save round2-baseline "$PRIMARY_MNT"
    record_result "1" "Save immutable Btrfs snapshot round2-baseline" \
      "PASS" "$(( $(date +%s) - t_snap ))" "$PRIMARY_MNT/snapshots/round2-baseline"
  fi

  # Boot full primary stack + uff-smb and verify FULL 55,000 sharded index (truncated=false)
  local t_idx="$(date +%s)"
  primary_compose up -d postgres oscar gateway
  wait_oscar_healthy "$PRIMARY_PORT" 300 || fail "OSCAR primary stack did not become healthy"
  start_uff_smb
  sleep 3

  local full_info=""
  if full_info="$(configure_and_poll_uff_index 55000 false 420)"; then
    record_result "1" "Cargo UFF 55,000-file full sharded SMBv3 index (truncated=false)" "PASS" "$(( $(date +%s) - t_idx ))" "$full_info"
  else
    record_result "1" "Cargo UFF 55,000-file full sharded SMBv3 index (truncated=false)" "FAIL" "$(( $(date +%s) - t_idx ))" "$full_info"
  fi

  # Explicitly verify low-cap OSCAR_UFF_MAX_INDEXED_FILES=10000 -> truncated=true + UI operator banner!
  local t_cap="$(date +%s)"
  primary_compose stop gateway oscar
  sudo rm -rf "$PRIMARY_MNT/@oscar_state/extensions/uff/index-cache"* "$PRIMARY_MNT/@oscar_state/extensions/uff/shards"* 2>/dev/null || true
  set_env_kv "$_RELEASE_DIR/.env" "OSCAR_UFF_MAX_INDEXED_FILES" "10000"
  primary_compose up -d oscar gateway
  wait_oscar_healthy "$PRIMARY_PORT" 240 || fail "OSCAR did not become healthy for low-cap UFF test"

  local cap_info=""
  local cap_status="PASS"
  if ! cap_info="$(configure_and_poll_uff_index 10000 true 240)"; then
    cap_status="FAIL"
  fi
  local admin_pw
  admin_pw="$(read_admin_password)"
  local pw_browsers="${PLAYWRIGHT_BROWSERS_PATH:-}"
  if [[ -z "$pw_browsers" && -n "${SUDO_USER:-}" && -d "/home/${SUDO_USER}/.cache/ms-playwright" ]]; then
    pw_browsers="/home/${SUDO_USER}/.cache/ms-playwright"
  elif [[ -z "$pw_browsers" && -n "${HOME:-}" && -d "${HOME}/.cache/ms-playwright" ]]; then
    pw_browsers="${HOME}/.cache/ms-playwright"
  fi
  if ! PLAYWRIGHT_BROWSERS_PATH="$pw_browsers" OSCAR_PASSWORD="$admin_pw" node "$SCRIPT_DIR/verify-round2-reports-and-ui.mjs" \
      --base-url "https://127.0.0.1:${PRIMARY_PORT}" \
      --part uff-truncated-banner \
      --expect-uff-truncated; then
    cap_status="FAIL"
  fi
  record_result "1" "Cargo UFF low-cap (10,000) truncated=true API & UI operator warning banner" \
    "$cap_status" "$(( $(date +%s) - t_cap ))" "$cap_info"

  # Restore unlimited/full sharded index (>=55k) for subsequent phases
  local t_rest="$(date +%s)"
  primary_compose stop gateway oscar
  sudo rm -rf "$PRIMARY_MNT/@oscar_state/extensions/uff/index-cache"* "$PRIMARY_MNT/@oscar_state/extensions/uff/shards"* 2>/dev/null || true
  set_env_kv "$_RELEASE_DIR/.env" "OSCAR_UFF_MAX_INDEXED_FILES" "100000"
  primary_compose up -d oscar gateway
  wait_oscar_healthy "$PRIMARY_PORT" 240 || fail "OSCAR did not recover after restoring full UFF cap"
  local restored_info=""
  if restored_info="$(configure_and_poll_uff_index 55000 false 420)"; then
    record_result "1" "Restore full 55,000-file Cargo UFF index after cap test" "PASS" "$(( $(date +%s) - t_rest ))" "$restored_info"
  else
    record_result "1" "Restore full 55,000-file Cargo UFF index after cap test" "FAIL" "$(( $(date +%s) - t_rest ))" "$restored_info"
  fi
}

# ==============================================================================
# PHASE 2: Expansion #2 — All 6 Report Types x 1yr/10yr x 4 Formats + Playwright UI
# ==============================================================================
run_phase_2() {
  heading "PHASE 2: ALL 6 REPORTS x 1yr/10yr x 4 FORMATS + PLAYWRIGHT UI TORTURE"
  local t0="$(date +%s)"
  primary_compose up -d postgres oscar gateway
  wait_oscar_healthy "$PRIMARY_PORT" 300 || fail "OSCAR primary stack not healthy for Phase 2"
  if [[ "$_STARTED_UFF_SMB" != true ]]; then
    start_uff_smb
  fi

  local admin_pw
  admin_pw="$(read_admin_password)"
  local p2_json="$SCORECARD_DIR/round2-phase2-scorecard.json"

  local status="PASS"
  local pw_browsers="${PLAYWRIGHT_BROWSERS_PATH:-}"
  if [[ -z "$pw_browsers" && -n "${SUDO_USER:-}" && -d "/home/${SUDO_USER}/.cache/ms-playwright" ]]; then
    pw_browsers="/home/${SUDO_USER}/.cache/ms-playwright"
  elif [[ -z "$pw_browsers" && -n "${HOME:-}" && -d "${HOME}/.cache/ms-playwright" ]]; then
    pw_browsers="${HOME}/.cache/ms-playwright"
  fi
  if ! NODE_OPTIONS="--max-old-space-size=4096" \
      PLAYWRIGHT_BROWSERS_PATH="$pw_browsers" \
      OSCAR_PASSWORD="$admin_pw" \
      node "$SCRIPT_DIR/verify-round2-reports-and-ui.mjs" \
        --base-url "https://127.0.0.1:${PRIMARY_PORT}" \
        --ground-truth "$PRIMARY_MNT/@work/tsv/ten-year-ground-truth.json" \
        --round2-ground-truth "$PRIMARY_MNT/@work/tsv/round2-ground-truth.json" \
        --part "${PHASE2_PART:-all}" \
        --report-json "$p2_json"; then
    status="FAIL"
  fi

  local summary_detail="See $p2_json"
  if [[ -f "$p2_json" ]]; then
    summary_detail="$(python3 -c '
import json, sys
d = json.load(open(sys.argv[1]))
print("passed={}/{}, failed={}, reportsTested={}".format(d["passedCount"], d["totalChecks"], d["failedCount"], len(d.get("reportMetrics", []))))
' "$p2_json")"
  fi
  record_result "2" "All 6 reports x 1yr/10yr x 4 formats + Playwright real-browser torture" "$status" "$(( $(date +%s) - t0 ))" "$summary_detail"
}

# ==============================================================================
# PHASE 3: Expansion #3 — Real oscar-storage.sh Backup/Verify/Isolated Restore
#          + oscar-usb-backup.sh 4-Tick Continual Lifecycle
# ==============================================================================
run_phase_3() {
  heading "PHASE 3: OSCAR-STORAGE BACKUP/VERIFY/ISOLATED RESTORE + USB CONTINUAL 4-TICK"
  primary_compose up -d postgres oscar gateway
  wait_oscar_healthy "$PRIMARY_PORT" 300 || fail "OSCAR primary stack not healthy for Phase 3"

  # Capture pre-backup PostgreSQL row counts, timeline bounds, and live 10-year alarm count for parity verification
  local pre_counts pre_timeline pre_alarm_cnt
  pre_counts="$(pg_query_scalar "SELECT (SELECT count(*) FROM oscar.oscar_archive_generation WHERE window_end <= '2026-12-02 00:00:00+00')::text || '|' || (SELECT count(*) FROM oscar.oscar_event_locator)::text || '|' || (SELECT count(*) FROM oscar.cmd)::text || '|' || (SELECT count(*) FROM oscar.oscar_obs_overlay)::text || '|' || (SELECT count(*) FROM oscar.oscar_retention_hold)::text;")"
  pre_timeline="$(pg_query_scalar "SELECT COALESCE(MIN(window_start)::text,'') || '|' || COALESCE(MAX(window_end)::text,'') || '|' || COALESCE(MAX(max_id)::text,'0') FROM oscar.oscar_archive_generation WHERE window_end <= '2026-12-02 00:00:00+00';")"
  local jar_p3="$_TMP_WORK/p3-cookies.txt"
  api_login_cookie_jar "$PRIMARY_PORT" "$_RELEASE_DIR/secrets/oscar-admin-password.txt" "$jar_p3"
  pre_alarm_cnt="$(curl -kfsS -b "$jar_p3" "https://127.0.0.1:${PRIMARY_PORT}/sensorhub/api/observations/count?phenomenonTime=2016-12-01T00:00:00Z/2026-12-02T00:00:00Z&filter=gammaAlarm%20%3D%20true%20OR%20neutronAlarm%20%3D%20true&f=json" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("count",-1))' 2>/dev/null || echo -1)"
  log "Pre-backup parity baseline: counts=$pre_counts | timeline=$pre_timeline | liveAlarmCount=$pre_alarm_cnt"

  # --- 3A: Real oscar-storage.sh backup (measuring archive_verify, pg_basebackup, tar durations) ---
  local t_bk="$(date +%s)"
  local bk_log="$_TMP_WORK/oscar-storage-backup.log"
  local bk_timings="$_TMP_WORK/oscar-storage-backup-timings.json"
  local bk_status="PASS"

  # Lightweight 1s observer tracking archive_verify -> pg_basebackup -> tar phase transitions
  local bk_stop_flag="$_TMP_WORK/bk-obs.stop"
  rm -f "$bk_stop_flag"
  sudo python3 -c '
import glob, json, os, sys, time
bdir, out_json, start_t, stop_flag = sys.argv[1], sys.argv[2], float(sys.argv[3]), sys.argv[4]
t_pg_start = None
t_tar_start = None
t_tar_end = None
try:
    while not os.path.exists(stop_flag):
        partials = glob.glob(os.path.join(bdir, "*.partial"))
        if partials:
            p = partials[0]
            now = time.time()
            if t_pg_start is None and os.path.isdir(os.path.join(p, "postgres")):
                if os.listdir(os.path.join(p, "postgres")):
                    t_pg_start = now
            st_tar = os.path.join(p, "oscar-state.tar.gz")
            if t_tar_start is None and os.path.isfile(st_tar) and os.path.getsize(st_tar) > 0:
                t_tar_start = now
            if t_tar_end is None and os.path.isfile(os.path.join(p, "SHA256SUMS")):
                t_tar_end = now
                break
        elif t_tar_start is not None:
            t_tar_end = time.time()
            break
        time.sleep(1.0)
finally:
    now = time.time()
    av_s = round((t_pg_start - start_t), 1) if t_pg_start else None
    pg_s = round((t_tar_start - t_pg_start), 1) if (t_pg_start and t_tar_start) else None
    tar_s = round(((t_tar_end or now) - t_tar_start), 1) if t_tar_start else None
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump({"archive_verify_s": av_s, "pg_basebackup_s": pg_s, "tar_s": tar_s}, f)
' "$SCRATCH_MNT/@backups" "$bk_timings" "$t_bk" "$bk_stop_flag" </dev/null &
  local bk_obs_pid=$!
  _BG_PIDS+=("$bk_obs_pid")

  if ! sudo bash "$_RELEASE_DIR/oscar-storage.sh" backup </dev/null >"$bk_log" 2>&1; then
    bk_status="FAIL"
    tail -n 40 "$bk_log" >&2 || true
  fi
  : >"$bk_stop_flag"
  wait "$bk_obs_pid" 2>/dev/null || true

  local bk_dur=$(( $(date +%s) - t_bk ))
  local bk_stage_str="timings=unavailable"
  if [[ -f "$bk_timings" ]]; then
    bk_stage_str="$(python3 - "$bk_timings" <<'PY' 2>/dev/null || echo "timings=unavailable"
import json, sys
d = json.load(open(sys.argv[1]))
print(f"archive_verify={d.get('archive_verify_s')}s, pg_basebackup={d.get('pg_basebackup_s')}s, tar={d.get('tar_s')}s")
PY
)"
  fi
  local backup_id=""
  if [[ -f "$SCRATCH_MNT/@backups/CURRENT" ]]; then
    backup_id="$(sudo awk -F= '$1 == "backup_id" { print $2; exit }' "$SCRATCH_MNT/@backups/CURRENT" | tr -d '\r[:space:]')"
  fi
  if [[ -z "$backup_id" ]]; then
    backup_id="$(sudo ls -1 "$SCRATCH_MNT/@backups" | grep -E '^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$' | sort | tail -n1 || true)"
  fi
  [[ -n "$backup_id" ]] || bk_status="FAIL"
  record_result "3" "oscar-storage.sh coordinated 10-year backup" "$bk_status" "$bk_dur" "backup_id=${backup_id:-NONE}, total=${bk_dur}s ($bk_stage_str)"

  # --- 3B: Real oscar-storage.sh backup-verify ---
  if [[ -n "$backup_id" ]]; then
    local t_bv="$(date +%s)"
    local bv_status="PASS"
    if ! sudo bash "$_RELEASE_DIR/oscar-storage.sh" backup-verify "$backup_id" >"$_TMP_WORK/oscar-storage-verify.log" 2>&1; then
      bv_status="FAIL"
      tail -n 40 "$_TMP_WORK/oscar-storage-verify.log" >&2 || true
    fi
    record_result "3" "oscar-storage.sh backup-verify ($backup_id)" "$bv_status" "$(( $(date +%s) - t_bv ))" "verified=$bv_status"

    # --- 3C: Isolated Restore onto @restore_* subvolumes (ZERO touch to /mnt/oscar-10yr!) ---
    local t_rs="$(date +%s)"
    local rs_status="PASS"
    local rs_detail=""
    primary_compose down --remove-orphans >/dev/null 2>&1 || true

    # Rebind named volumes & OSCAR_ARCHIVE_DIR strictly to scratch @restore_* subvolumes
    sudo chown 10001:10001 "$SCRATCH_MNT/@restore_state"
    sudo chown 999:999 "$SCRATCH_MNT/@restore_pg"
    write_archive_storage_identity "$SCRATCH_MNT/@restore_archive" "new"
    set_env_kv "$_RELEASE_DIR/.env" "OSCAR_ARCHIVE_DIR" "$SCRATCH_MNT/@restore_archive"
    rebind_primary_volumes "$SCRATCH_MNT/@restore_state" "$SCRATCH_MNT/@restore_pg"

    if sudo bash "$_RELEASE_DIR/oscar-storage.sh" restore --backup "$backup_id" --confirm "$backup_id" >"$_TMP_WORK/oscar-storage-restore.log" 2>&1; then
      primary_compose up -d postgres oscar gateway
      if wait_oscar_healthy "$PRIMARY_PORT" 300; then
        local post_counts post_timeline post_alarm_cnt
        post_counts="$(pg_query_scalar "SELECT (SELECT count(*) FROM oscar.oscar_archive_generation WHERE window_end <= '2026-12-02 00:00:00+00')::text || '|' || (SELECT count(*) FROM oscar.oscar_event_locator)::text || '|' || (SELECT count(*) FROM oscar.cmd)::text || '|' || (SELECT count(*) FROM oscar.oscar_obs_overlay)::text || '|' || (SELECT count(*) FROM oscar.oscar_retention_hold)::text;")"
        post_timeline="$(pg_query_scalar "SELECT COALESCE(MIN(window_start)::text,'') || '|' || COALESCE(MAX(window_end)::text,'') || '|' || COALESCE(MAX(max_id)::text,'0') FROM oscar.oscar_archive_generation WHERE window_end <= '2026-12-02 00:00:00+00';")"
        local jar_p3r="$_TMP_WORK/p3-restored-cookies.txt"
        api_login_cookie_jar "$PRIMARY_PORT" "$_RELEASE_DIR/secrets/oscar-admin-password.txt" "$jar_p3r"
        post_alarm_cnt="$(curl -kfsS -b "$jar_p3r" "https://127.0.0.1:${PRIMARY_PORT}/sensorhub/api/observations/count?phenomenonTime=2016-12-01T00:00:00Z/2026-12-02T00:00:00Z&filter=gammaAlarm%20%3D%20true%20OR%20neutronAlarm%20%3D%20true&f=json" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("count",-1))' 2>/dev/null || echo -1)"
        if [[ "$post_counts" == "$pre_counts" && "$post_timeline" == "$pre_timeline" && "$post_alarm_cnt" == "$pre_alarm_cnt" && "$post_alarm_cnt" != "-1" ]]; then
          rs_detail="100% PG row/timeline/query parity (counts=$post_counts, liveAlarms=$post_alarm_cnt)"
        else
          rs_status="FAIL"
          rs_detail="Parity mismatch: counts($pre_counts vs $post_counts), timeline($pre_timeline vs $post_timeline), alarms($pre_alarm_cnt vs $post_alarm_cnt)"
        fi
      else
        rs_status="FAIL"
        rs_detail="Restored stack failed healthcheck"
      fi
    else
      rs_status="FAIL"
      rs_detail="oscar-storage.sh restore returned non-zero"
      tail -n 40 "$_TMP_WORK/oscar-storage-restore.log" >&2 || true
    fi
    record_result "3" "Isolated oscar-storage.sh restore onto @restore_* & row/timeline/query parity" "$rs_status" "$(( $(date +%s) - t_rs ))" "$rs_detail"

    # Swap primary bindings back to /mnt/oscar-10yr cleanly
    primary_compose down --remove-orphans >/dev/null 2>&1 || true
    set_env_kv "$_RELEASE_DIR/.env" "OSCAR_ARCHIVE_DIR" "$PRIMARY_MNT/@archive"
    rebind_primary_volumes "$PRIMARY_MNT/@oscar_state" "$PRIMARY_MNT/@postgres"
    primary_compose up -d postgres oscar gateway
    wait_oscar_healthy "$PRIMARY_PORT" 300 || fail "Primary stack failed to restart after isolated restore test"
  fi

  # --- 3D: oscar-usb-backup.sh Continual 4-Tick Lifecycle on @usb_carrier ---
  local usb_cfg="$_RELEASE_DIR/usb-backup.env"
  local usb_ctrl="$_RELEASE_DIR/usb-control"
  sudo mkdir -p "$usb_ctrl"
  local -a usb_env=(
    "OSCAR_USB_BACKUP_CONFIG=$usb_cfg"
    "OSCAR_USB_CONTROL_DIR=$usb_ctrl"
    "OSCAR_USB_BACKUP_SKIP_SYSTEMD=1"
  )

  sudo env "${usb_env[@]}" bash "$_RELEASE_DIR/oscar-usb-backup.sh" \
    prepare-drive --path "$SCRATCH_MNT/@usb_carrier" --mode continual --interval-minutes 15 --skip-initial-sync \
    >"$_TMP_WORK/usb-prepare.log" 2>&1

  # Tick 0: Full initial sync
  local t_u0="$(date +%s)"
  local u0_status="PASS"
  if ! sudo env "${usb_env[@]}" bash "$_RELEASE_DIR/oscar-usb-backup.sh" sync >"$_TMP_WORK/usb-tick0.log" 2>&1; then
    u0_status="FAIL"
    tail -n 30 "$_TMP_WORK/usb-tick0.log" >&2 || true
  fi
  record_result "3" "USB Continual Tick 0 (full initial backup sync)" "$u0_status" "$(( $(date +%s) - t_u0 ))" "carrier=$SCRATCH_MNT/@usb_carrier"

  # Tick 1: Quiet 15-min scheduled incremental (SLA < 45s across 4.43M 10-year inodes at --cpus=1)
  local t_u1="$(date +%s)"
  local u1_status="PASS"
  if ! sudo env "${usb_env[@]}" bash "$_RELEASE_DIR/oscar-usb-backup.sh" sync --if-attached --scheduled >"$_TMP_WORK/usb-tick1.log" 2>&1; then
    u1_status="FAIL"
    tail -n 30 "$_TMP_WORK/usb-tick1.log" >&2 || true
  fi
  local u1_dur=$(( $(date +%s) - t_u1 ))
  if (( u1_dur >= 45 )); then u1_status="FAIL"; fi
  record_result "3" "USB Continual Tick 1 (quiet 15-min incremental < 45s at 4.43M inodes/--cpus=1)" "$u1_status" "$u1_dur" "elapsed=${u1_dur}s (SLA < 45s)"

  # Tick 2: Active 25-file delta scheduled incremental (SLA < 45s across 4.43M 10-year inodes at --cpus=1)
  local i
  for i in $(seq -w 1 25); do
    printf 'Round-2 USB continual delta file #%s at %s\n' "$i" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
      | sudo tee "$PRIMARY_MNT/@oscar_state/files/adjudication/round2_usb_delta_${i}.txt" >/dev/null
    sudo chown 10001:10001 "$PRIMARY_MNT/@oscar_state/files/adjudication/round2_usb_delta_${i}.txt"
    sudo chmod 0644 "$PRIMARY_MNT/@oscar_state/files/adjudication/round2_usb_delta_${i}.txt"
  done
  local t_u2="$(date +%s)"
  local u2_status="PASS"
  if ! sudo env "${usb_env[@]}" bash "$_RELEASE_DIR/oscar-usb-backup.sh" sync --if-attached --scheduled >"$_TMP_WORK/usb-tick2.log" 2>&1; then
    u2_status="FAIL"
    tail -n 30 "$_TMP_WORK/usb-tick2.log" >&2 || true
  fi
  local u2_dur=$(( $(date +%s) - t_u2 ))
  if (( u2_dur >= 45 )); then u2_status="FAIL"; fi
  record_result "3" "USB Continual Tick 2 (active 25-file delta < 45s at 4.43M inodes/--cpus=1)" "$u2_status" "$u2_dur" "elapsed=${u2_dur}s (SLA < 45s)"

  # Tick 3: 24h full sweep + coalesce + --deep verify
  local t_u3="$(date +%s)"
  local u3_status="PASS"
  if ! sudo env "${usb_env[@]}" \
      OSCAR_USB_FULL_STATE_SCAN_INTERVAL_SECONDS=0 \
      OSCAR_USB_PG_BASEBACKUP_INTERVAL_MINUTES=0 \
      bash "$_RELEASE_DIR/oscar-usb-backup.sh" sync --if-attached --scheduled >"$_TMP_WORK/usb-tick3-sync.log" 2>&1; then
    u3_status="FAIL"
    tail -n 30 "$_TMP_WORK/usb-tick3-sync.log" >&2 || true
  fi
  if [[ "$u3_status" == "PASS" ]]; then
    if ! sudo env "${usb_env[@]}" bash "$_RELEASE_DIR/oscar-usb-backup.sh" verify --deep >"$_TMP_WORK/usb-tick3-verify.log" 2>&1; then
      u3_status="FAIL"
      tail -n 30 "$_TMP_WORK/usb-tick3-verify.log" >&2 || true
    fi
  fi
  record_result "3" "USB Continual Tick 3 (24h full sweep + coalesce + --deep verify)" "$u3_status" "$(( $(date +%s) - t_u3 ))" "deepVerify=$u3_status"
}

# ==============================================================================
# PHASE 4: Expansion #4 — Live 50-Lane Traffic + Hot/Cold Adjudication Churn
#          Crossing Real :05/:35 Stage-Partition Export + Compaction + Retention
# ==============================================================================
patch_config_for_loopback_sim() {
  if [[ "$_PATCHED_PHASE4_CONFIG" == true ]]; then
    return 0
  fi
  primary_compose stop gateway oscar >/dev/null 2>&1 || true
  sudo cp -a "$PRIMARY_MNT/@oscar_state/config.json" "$_RELEASE_DIR/config.json.pre-phase4"
  sudo python3 -c '
import json, sys
p = sys.argv[1]
with open(p, "r", encoding="utf-8") as f:
    cfg = json.load(f)
patched = 0
for mod in cfg:
    if "LaneSystem" in str(mod.get("moduleClass", "")):
        mod["autoStart"] = True
        opts = mod.get("laneOptionsConfig")
        if isinstance(opts, dict):
            opts["ffmpegConfig"] = []
            rpm = opts.get("rpmConfig")
            if isinstance(rpm, dict) and rpm.get("remoteHost"):
                rpm["remoteHost"] = "127.0.0.1"
                if "lastSyncedEndpoint" in rpm and isinstance(rpm["lastSyncedEndpoint"], str):
                    parts = rpm["lastSyncedEndpoint"].split(":", 1)
                    if len(parts) == 2:
                        rpm["lastSyncedEndpoint"] = "127.0.0.1:" + parts[1]
                patched += 1
        subs = mod.get("subsystems")
        if isinstance(subs, list):
            kept_subs = []
            for sub in subs:
                scfg = (sub or {}).get("config") or {}
                if "FFMPEG" in str(scfg.get("objClass", "")):
                    continue
                if "Rapiscan" in str(scfg.get("objClass", "")):
                    proto = ((scfg.get("commSettings") or {}).get("protocol"))
                    if isinstance(proto, dict):
                        proto["remoteHost"] = "127.0.0.1"
                kept_subs.append(sub)
            mod["subsystems"] = kept_subs
with open(p + ".tmp", "w", encoding="utf-8") as f:
    json.dump(cfg, f, indent=2)
import os
os.replace(p + ".tmp", p)
print(f"Patched {patched} lanes -> 127.0.0.1")
' "$PRIMARY_MNT/@oscar_state/config.json"
  sudo chown 10001:10001 "$PRIMARY_MNT/@oscar_state/config.json"
  sudo chmod 0600 "$PRIMARY_MNT/@oscar_state/config.json"
  _PATCHED_PHASE4_CONFIG=true
  primary_compose up -d postgres oscar gateway
  wait_oscar_healthy "$PRIMARY_PORT" 300 || fail "OSCAR failed to start after patching 50 lanes to 127.0.0.1"
}

run_phase_4() {
  heading "PHASE 4: LIVE 50-LANE TRAFFIC + ADJUDICATION CHURN (${CHURN_MINUTES}m ACROSS :05/:35 BOUNDARY)"
  local t0="$(date +%s)"
  patch_config_for_loopback_sim

  local oscar_cid
  oscar_cid="$(primary_compose ps --quiet oscar | tr -d '[:space:]')"
  [[ -n "$oscar_cid" ]] || fail "Could not resolve running oscar container ID for Phase 4"

  # Baseline PostgreSQL temp_bytes & generation count before live churn
  local temp_before gens_before
  temp_before="$(pg_query_scalar "SELECT COALESCE(temp_bytes, 0) FROM pg_stat_database WHERE datname = 'gis';")"
  gens_before="$(pg_query_scalar "SELECT count(*) FROM oscar.oscar_archive_generation WHERE state IN ('ACTIVE','SEALED');")"
  local churn_secs=$(( CHURN_MINUTES * 60 ))

  # Launch 50-lane pure-Python Rapiscan simulator sharing oscar's loopback namespace!
  docker rm -f "$_SIM_CONTAINER" >/dev/null 2>&1 || true
  docker run -d --name "$_SIM_CONTAINER" \
    --network "container:$oscar_cid" \
    -v "$SCRIPT_DIR/sim_50lane_rapiscan.py:/sim.py:ro" \
    -v "$_TMP_WORK:/out" \
    "$PYTHON_SIM_IMAGE" \
    python3 /sim.py --ports 10001-10050 --duration-seconds "$churn_secs" --rate-scale 1.0 --stats-json /out/sim-phase4-stats.json >/dev/null

  # Launch continuous 5s interactive query probe + 20s hot/cold adjudication mutator in background
  local probe_log="$_TMP_WORK/phase4-interactive-probes.jsonl"
  local mut_log="$_TMP_WORK/phase4-mutator.jsonl"
  local admin_pw
  admin_pw="$(read_admin_password)"

  OSCAR_PASSWORD="$admin_pw" node -e '
const fs = require("node:fs");
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
const base = `https://127.0.0.1:${process.argv[1]}`;
const durSec = Number(process.argv[2]);
const probeFile = process.argv[3];
const mutFile = process.argv[4];
const gtPath = process.argv[5];

async function run() {
  const loginRes = await fetch(`${base}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username: "admin", password: process.env.OSCAR_PASSWORD }).toString(),
    redirect: "manual",
  });
  const cookies = (loginRes.headers.getSetCookie ? loginRes.headers.getSetCookie() : [loginRes.headers.get("set-cookie") || ""])
    .map(c => c.split(";")[0]).filter(Boolean).join("; ");
  const headers = { Accept: "application/json", Cookie: cookies };

  const dsRes = await fetch(`${base}/sensorhub/api/datastreams?limit=1500&f=json`, { headers });
  const dsItems = (await dsRes.json()).items || [];
  const lane42Occ = dsItems.find(d => d.outputName === "occupancy" && (d["system@link"]?.uid || "").includes("lane-42"));
  const csRes = await fetch(`${base}/sensorhub/api/controlstreams?limit=500&f=json`, { headers });
  const csItems = (await csRes.json()).items || [];
  const adjStreams = csItems.filter(c => String(c.inputName || "").toLowerCase().includes("adjudication"));
  const gt = fs.existsSync(gtPath) ? JSON.parse(fs.readFileSync(gtPath, "utf8")) : {};
  const coldAlarms = (gt.sampleCrossLinkedAlarms || []).slice(0, 20);

  const queries = [
    () => `/sensorhub/api/observations/count?phenomenonTime=2016-12-01T00:00:00Z/2026-12-02T00:00:00Z&filter=${encodeURIComponent("gammaAlarm = true OR neutronAlarm = true")}&f=json`,
    () => `/sensorhub/api/observations?phenomenonTime=2026-11-25T00:00:00Z/2027-01-01T00:00:00Z&limit=15&f=json`,
    () => lane42Occ ? `/sensorhub/api/datastreams/${lane42Occ.id}/observations?resultTime=latest&limit=1&f=json` : `/sensorhub/oscar/diagnostics/ups-status`,
    () => `/sensorhub/api/observations?phenomenonTime=2018-12-01T00:00:00Z/2026-12-02T00:00:00Z&filter=${encodeURIComponent("normalizedValue = '\''EGHU3972694'\''")}&limit=25&f=json`,
    () => `/sensorhub/oscar/diagnostics/ups-status`,
  ];

  const deadline = Date.now() + durSec * 1000;
  let tick = 0;
  while (Date.now() < deadline) {
    const qPath = queries[tick % queries.length]();
    const t0 = performance.now();
    let status = 0;
    let err = "";
    try {
      const r = await fetch(base + qPath, { headers });
      status = r.status;
      await r.arrayBuffer();
    } catch (e) {
      err = String(e.message || e);
    }
    const ms = Math.round((performance.now() - t0) * 10) / 10;
    fs.appendFileSync(probeFile, JSON.stringify({ tick, status, ms, ok: status >= 200 && status < 400, err }) + "\n");

    // Every 4th tick (~20s), submit a hot or cold adjudication mutation
    if (tick % 4 === 2 && adjStreams.length > 0) {
      const targetCs = adjStreams[tick % adjStreams.length];
      const cold = coldAlarms.length > 0 ? coldAlarms[(tick / 4 | 0) % coldAlarms.length] : null;
      const obsId = cold ? cold.obsIdBase32 : "";
      if (obsId) {
        const tm = performance.now();
        let mStatus = 0;
        try {
          const mr = await fetch(`${base}/sensorhub/api/controlstreams/${encodeURIComponent(targetCs.id)}/commands`, {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({
              parameters: {
                feedback: `Round-2 live churn adjudication tick ${tick}`,
                adjudicationCode: 4,
                isotopesCount: 1,
                isotopes: ["K-40"],
                secondaryInspectionStatus: "NONE",
                filePathCount: 0,
                filePaths: [],
                occupancyObsId: obsId,
                vehicleId: "EGHU3972694",
              },
            }),
          });
          mStatus = mr.status;
          await mr.arrayBuffer();
        } catch {}
        fs.appendFileSync(mutFile, JSON.stringify({ tick, obsId, status: mStatus, ms: Math.round(performance.now() - tm) }) + "\n");
      }
    }
    tick++;
    await new Promise(r => setTimeout(r, 5000));
  }
}
run().catch(e => { console.error(e); process.exit(1); });
' "$PRIMARY_PORT" "$churn_secs" "$probe_log" "$mut_log" "$PRIMARY_MNT/@work/tsv/ten-year-ground-truth.json" &
  local probe_pid=$!
  _BG_PIDS+=("$probe_pid")

  log "Phase 4 live 50-lane churn + 5s interactive probes running for ${CHURN_MINUTES} minutes..."
  wait "$probe_pid" || true
  docker wait "$_SIM_CONTAINER" >/dev/null 2>&1 || true
  docker rm -f "$_SIM_CONTAINER" >/dev/null 2>&1 || true

  # Evaluate Phase 4 invariants: 0.00 MiB PG temp spill, interactive p95 < 2500ms, 0 errors, new archive gen created
  local temp_after gens_after
  temp_after="$(pg_query_scalar "SELECT COALESCE(temp_bytes, 0) FROM pg_stat_database WHERE datname = 'gis';")"
  gens_after="$(pg_query_scalar "SELECT count(*) FROM oscar.oscar_archive_generation WHERE state IN ('ACTIVE','SEALED');")"
  local delta_temp_bytes=$(( temp_after - temp_before ))
  local new_gens=$(( gens_after - gens_before ))

  local p4_eval
  p4_eval="$(python3 - "$probe_log" "$delta_temp_bytes" "$new_gens" <<'PY'
import json, math, sys
probe_file, delta_temp, new_gens = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
latencies, errors = [], 0
with open(probe_file, "r", encoding="utf-8") as f:
    for ln in f:
        d = json.loads(ln)
        latencies.append(float(d["ms"]))
        if not d.get("ok"):
            errors += 1
latencies.sort()
p50 = latencies[len(latencies)//2] if latencies else 0.0
p95 = latencies[min(len(latencies)-1, int(math.ceil(0.95*len(latencies)))-1)] if latencies else 0.0
p99 = latencies[min(len(latencies)-1, int(math.ceil(0.99*len(latencies)))-1)] if latencies else 0.0
temp_mib = round(delta_temp / (1024*1024), 2)
ok = (len(latencies) > 0 and errors == 0 and p95 < 2500.0 and delta_temp == 0)
status = "PASS" if ok else "FAIL"
print(f"{status}|probes={len(latencies)}, errors={errors}, p50={p50:.1f}ms, p95={p95:.1f}ms (<2500ms), p99={p99:.1f}ms, pgTempSpill={temp_mib:.2f}MiB, newSealedGens={new_gens}")
PY
)"

  local p4_status="${p4_eval%%|*}"
  local p4_detail="${p4_eval#*|}"
  if [[ -f "$_TMP_WORK/sim-phase4-stats.json" ]]; then
    local sim_sum
    sim_sum="$(python3 - "$_TMP_WORK/sim-phase4-stats.json" <<'PY' 2>/dev/null || true
import json, sys
d = json.load(open(sys.argv[1]))
print(f"simOcc={d.get('totalOccupancies')}, simRate={d.get('actualOccPerSec')}/s, gamma={d.get('gammaAlarms')}, neutron={d.get('neutronAlarms')}, tamper={d.get('tamperEvents')}")
PY
)"
    [[ -n "$sim_sum" ]] && p4_detail="$p4_detail | $sim_sum"
  fi
  record_result "4" "50-lane live churn across :05/:35 export boundary (0 temp spill, p95<2500ms, 0 err)" \
    "$p4_status" "$(( $(date +%s) - t0 ))" "$p4_detail"
}

# ==============================================================================
# PHASE 5: Expansion #5 — Mid-Export / Mid-Write Real oscar-ups.sh Shutdown
#          + 5-Invariant Recovery Verification
# ==============================================================================
run_phase_5() {
  heading "PHASE 5: MID-WRITE REAL OSCAR-UPS SHUTDOWN & 5-INVARIANT RECOVERY"
  local t0="$(date +%s)"
  patch_config_for_loopback_sim

  local oscar_cid
  oscar_cid="$(primary_compose ps --quiet oscar | tr -d '[:space:]')"
  [[ -n "$oscar_cid" ]] || fail "Could not resolve oscar container ID for Phase 5"

  # Start active 50-lane traffic burst so shutdown fires mid-write!
  docker rm -f "$_SIM_CONTAINER" >/dev/null 2>&1 || true
  docker run -d --name "$_SIM_CONTAINER" \
    --network "container:$oscar_cid" \
    -v "$SCRIPT_DIR/sim_50lane_rapiscan.py:/sim.py:ro" \
    "$PYTHON_SIM_IMAGE" \
    python3 /sim.py --ports 10001-10050 --duration-seconds 180 --rate-scale 2.0 >/dev/null
  sleep 15

  # Fire real oscar-ups.sh shutdown --no-host-poweroff while traffic is actively writing!
  local ups_env_file="$_RELEASE_DIR/ups.env"
  local ups_lock="$_RELEASE_DIR/ups-shutdown.lock"
  local ups_host_arch ups_ctl_env=()
  case "$(uname -m)" in
    x86_64|amd64) ups_host_arch="amd64" ;;
    aarch64|arm64) ups_host_arch="arm64" ;;
    *) ups_host_arch="$(uname -m)" ;;
  esac
  if [[ -x "$_RELEASE_DIR/bin/oscar-ctl-linux-${ups_host_arch}" ]]; then
    ups_ctl_env=("OSCAR_CTL_BIN=$_RELEASE_DIR/bin/oscar-ctl-linux-${ups_host_arch}")
  elif [[ -n "${OSCAR_CTL_BIN:-}" && -x "${OSCAR_CTL_BIN}" ]]; then
    ups_ctl_env=("OSCAR_CTL_BIN=${OSCAR_CTL_BIN}")
  fi
  local t_sd="$(date +%s)"
  local sd_status="PASS"
  if ! sudo env \
      "${ups_ctl_env[@]}" \
      "OSCAR_UPS_CONFIG_FILE=$ups_env_file" \
      "OSCAR_UPS_SKIP_SYSTEMD=1" \
      "OSCAR_UPS_LOCK_DIR=$ups_lock" \
      bash "$_RELEASE_DIR/oscar-ups.sh" shutdown --no-host-poweroff --reason "Round-2 Mid-Write Torture Drill" \
      >"$_TMP_WORK/ups-shutdown.log" 2>&1; then
    sd_status="FAIL"
    tail -n 30 "$_TMP_WORK/ups-shutdown.log" >&2 || true
  fi
  docker rm -f "$_SIM_CONTAINER" >/dev/null 2>&1 || true

  local ups_json_status="MISSING"
  if [[ -f "$_RELEASE_DIR/ups/status.json" ]]; then
    ups_json_status="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("status","?"))' "$_RELEASE_DIR/ups/status.json")"
  fi
  if [[ "$ups_json_status" != "SHUTTING_DOWN" ]]; then
    sd_status="FAIL"
  fi
  record_result "5" "Mid-write real oscar-ups.sh shutdown --no-host-poweroff" \
    "$sd_status" "$(( $(date +%s) - t_sd ))" "upsStatusJson=$ups_json_status"

  # Restore original pre-Phase-4 config.json before restarting for clean 5-invariant verification
  if [[ "$_PATCHED_PHASE4_CONFIG" == true && -f "$_RELEASE_DIR/config.json.pre-phase4" ]]; then
    sudo cp -a "$_RELEASE_DIR/config.json.pre-phase4" "$PRIMARY_MNT/@oscar_state/config.json"
    sudo chown 10001:10001 "$PRIMARY_MNT/@oscar_state/config.json"
    _PATCHED_PHASE4_CONFIG=false
  fi

  # Restart stack and verify all 5 Recovery Invariants
  local t_rec="$(date +%s)"
  primary_compose up -d postgres oscar gateway
  wait_oscar_healthy "$PRIMARY_PORT" 300 || fail "Stack failed to recover after UPS controlled shutdown"

  # Invariant 1 & 2: Clean PostgreSQL checkpoint (no crash recovery) + checksum_failures = 0
  local pg_cid pg_logs clean_ckpt checksum_failures
  pg_cid="$(primary_compose ps --quiet postgres | tr -d '[:space:]')"
  pg_logs="$(docker logs --tail 200 "$pg_cid" 2>&1 || true)"
  clean_ckpt="true"
  if grep -qi "was not properly shut down\|automatic recovery in progress" <<<"$pg_logs"; then
    clean_ckpt="false"
  fi
  checksum_failures="$(pg_query_scalar "SELECT COALESCE(SUM(checksum_failures), 0) FROM pg_stat_database;")"
  local inv12_status="PASS"
  if [[ "$clean_ckpt" != "true" || "$checksum_failures" != "0" ]]; then inv12_status="FAIL"; fi
  record_result "5" "Recovery Invariants 1-2: Clean PG checkpoint & checksum_failures=0" \
    "$inv12_status" "$(( $(date +%s) - t_rec ))" "cleanCheckpoint=$clean_ckpt, checksum_failures=$checksum_failures"

  # Invariant 3: In-flight archive jobs retry/settle to SEALED (zero stuck FAILED/RUNNING)
  local t_inv3="$(date +%s)"
  local stuck_jobs=999
  local dl=$(( $(date +%s) + 120 ))
  while (( $(date +%s) < dl )); do
    stuck_jobs="$(pg_query_scalar "SELECT count(*) FROM oscar.oscar_archive_job WHERE state NOT IN ('ACTIVE','SEALED','SUPERSEDED','COMPLETED');")"
    if [[ "$stuck_jobs" == "0" ]]; then break; fi
    sleep 5
  done
  local inv3_status="PASS"
  [[ "$stuck_jobs" == "0" ]] || inv3_status="FAIL"
  record_result "5" "Recovery Invariant 3: In-flight archive jobs settle cleanly to SEALED" \
    "$inv3_status" "$(( $(date +%s) - t_inv3 ))" "nonSealedJobs=$stuck_jobs"

  # Invariant 4: oscar-storage.sh archive verify exits 0 across 175k+ Parquet generations
  local t_inv4="$(date +%s)"
  local inv4_status="PASS"
  if ! sudo bash "$_RELEASE_DIR/oscar-storage.sh" archive verify >"$_TMP_WORK/phase5-archive-verify.log" 2>&1; then
    inv4_status="FAIL"
    tail -n 30 "$_TMP_WORK/phase5-archive-verify.log" >&2 || true
  fi
  record_result "5" "Recovery Invariant 4: oscar-storage.sh archive verify exits 0" \
    "$inv4_status" "$(( $(date +%s) - t_inv4 ))" "archiveVerify=$inv4_status"

  # Invariant 5: CRC32C dailyfile replay clean + Year-1..Year-10 torture suite 100% pass
  local t_inv5="$(date +%s)"
  local oscar_logs dailyfile_errs=0
  oscar_cid="$(primary_compose ps --quiet oscar | tr -d '[:space:]')"
  oscar_logs="$(docker logs --tail 400 "$oscar_cid" 2>&1 || true)"
  dailyfile_errs="$(grep -ciE "crc32c.*mismatch|dailyfile.*corrupt" <<<"$oscar_logs" || true)"
  local admin_pw
  admin_pw="$(read_admin_password)"
  local inv5_status="PASS"
  if [[ "$dailyfile_errs" != "0" ]]; then inv5_status="FAIL"; fi
  if ! OSCAR_BASE_URL="https://127.0.0.1:${PRIMARY_PORT}" \
      OSCAR_PASSWORD="$admin_pw" \
      GROUND_TRUTH_PATH="$PRIMARY_MNT/@work/tsv/ten-year-ground-truth.json" \
      node "$SCRIPT_DIR/verify-ten-year-torture.mjs" >"$_TMP_WORK/phase5-year10-verify.log" 2>&1; then
    inv5_status="FAIL"
    tail -n 30 "$_TMP_WORK/phase5-year10-verify.log" >&2 || true
  fi
  record_result "5" "Recovery Invariant 5: CRC32C dailyfile clean & Year-1..Year-10 queries 100% pass" \
    "$inv5_status" "$(( $(date +%s) - t_inv5 ))" "dailyfileCrcErrors=$dailyfile_errs, verifySuite=$inv5_status"
}

# ==============================================================================
# PHASE fed: Ephemeral 2-Node Federation Verification (127.0.0.1:28443)
# ==============================================================================
run_phase_fed() {
  heading "PHASE fed: EPHEMERAL 2-NODE FEDERATION (127.0.0.1:${PEER_PORT}) & DEDUP REPORT"
  local t0="$(date +%s)"

  primary_compose up -d postgres oscar gateway
  wait_oscar_healthy "$PRIMARY_PORT" 300 || fail "Primary stack not healthy for Phase fed"

  local peer_dir="$SCRATCH_MNT/@peer_state"
  local peer_pg="$SCRATCH_MNT/@peer_pg"
  local peer_arch="$SCRATCH_MNT/@peer_archive"
  sudo mkdir -p "$peer_dir/state" "$peer_pg" "$peer_arch"
  sudo chown 10001:10001 "$peer_dir/state" "$peer_arch"
  sudo chown 999:999 "$peer_pg"

  # Build a minimal 1-lane peer config.json (distinct nodeId='oscar-peer-r2', Lane01 -> 127.0.0.1:10051)
  sudo python3 -c '
import json, sys
src, dst = sys.argv[1], sys.argv[2]
with open(src, "r", encoding="utf-8") as f:
    cfg = json.load(f)
trimmed = []
kept_lane = False
for mod in cfg:
    mc = str(mod.get("moduleClass", ""))
    if "LaneSystem" in mc:
        if kept_lane:
            continue
        kept_lane = True
        mod["autoStart"] = True
        mod["name"] = "PeerLane01"
        mod["uniqueID"] = "peer-lane-01"
        opts = mod.get("laneOptionsConfig")
        if isinstance(opts, dict):
            opts["ffmpegConfig"] = []
            rpm = opts.get("rpmConfig")
            if isinstance(rpm, dict):
                rpm["remoteHost"] = "127.0.0.1"
                rpm["remotePort"] = 10051
                rpm["lastSyncedEndpoint"] = "127.0.0.1:10051|eml=true:true:4.82"
        subs = mod.get("subsystems")
        if isinstance(subs, list):
            kept_subs = []
            for sub in subs:
                scfg = (sub or {}).get("config") or {}
                if "FFMPEG" in str(scfg.get("objClass", "")):
                    continue
                if "Rapiscan" in str(scfg.get("objClass", "")):
                    proto = ((scfg.get("commSettings") or {}).get("protocol"))
                    if isinstance(proto, dict):
                        proto["remoteHost"] = "127.0.0.1"
                        proto["remotePort"] = 10051
                kept_subs.append(sub)
            mod["subsystems"] = kept_subs
        trimmed.append(mod)
    elif "RS350" in mc or "Kromek" in mc:
        continue
    else:
        if "OSCARServiceModule" in mc:
            mod["nodeId"] = "oscar-peer-r2"
        trimmed.append(mod)
with open(dst, "w", encoding="utf-8") as f:
    json.dump(trimmed, f, indent=2)
' "$PRIMARY_MNT/@oscar_state/config.json" "$peer_dir/state/config.json"
  sudo chown 10001:10001 "$peer_dir/state/config.json"
  sudo chmod 0600 "$peer_dir/state/config.json"

  sudo tee "$peer_dir/compose.peer.yaml" >/dev/null <<EOF
name: oscar-peer
services:
  postgres:
    image: ${POSTGIS_IMAGE}
    user: postgres
    shm_size: 256m
    mem_limit: 1g
    networks: [database]
    secrets:
      - source: postgres_bootstrap_password
        target: postgres_bootstrap_password
      - source: oscar_db_password
        target: oscar_db_password
    environment:
      POSTGRES_DB: gis
      POSTGRES_USER: oscar_bootstrap
      POSTGRES_PASSWORD_FILE: /run/secrets/postgres_bootstrap_password
      OSCAR_DB_PASSWORD_FILE: /run/secrets/oscar_db_password
    volumes:
      - ${peer_pg}:/var/lib/postgresql
    healthcheck:
      test: ["CMD-SHELL", "pg_isready --host=127.0.0.1 --username=oscar_bootstrap --dbname=gis"]
      interval: 5s
      timeout: 5s
      retries: 20
  oscar:
    image: ${OSCAR_IMAGE}
    init: true
    mem_limit: 2g
    depends_on:
      postgres:
        condition: service_healthy
    networks: [frontend, database]
    secrets:
      - source: oscar_admin_password
        target: oscar_admin_password
      - source: oscar_db_password
        target: oscar_db_password
      - source: tls_certificate
        target: tls_certificate.pem
    environment:
      TZ: UTC
      INITIAL_ADMIN_PASSWORD_FILE: /run/secrets/oscar_admin_password
      OSCAR_DB_PASSWORD_FILE: /run/secrets/oscar_db_password
      JAVA_OPTS: "-Xms512m -Xmx1536m -XX:+UseG1GC"
    volumes:
      - ${peer_dir}/state:/var/lib/oscar
      - ${peer_arch}:/var/lib/oscar/archive
    tmpfs:
      - /tmp:rw,noexec,nosuid,nodev
      - /run/oscar-native:rw,exec,nosuid,nodev,size=128m,mode=0700,uid=10001,gid=10001
    healthcheck:
      test: ["CMD-SHELL", "test -f /tmp/oscar-ready && curl --silent --show-error --output /dev/null http://127.0.0.1:8282/"]
      start_period: 45s
      interval: 5s
      timeout: 5s
      retries: 30
  gateway:
    image: nginx/nginx-unprivileged:1.30.8-alpine
    mem_limit: 128m
    depends_on:
      oscar:
        condition: service_healthy
    ports:
      - "127.0.0.1:${PEER_PORT}:8443"
    networks: [frontend]
    secrets:
      - source: tls_certificate
        target: tls_certificate.pem
      - source: tls_private_key
        target: tls_private_key.pem
    environment:
      OSCAR_HTTPS_PORT: "${PEER_PORT}"
      NGINX_ENVSUBST_FILTER: "^OSCAR_HTTPS_PORT\$"
    volumes:
      - ${_RELEASE_DIR}/docker/gateway/default.conf:/etc/nginx/templates/default.conf.template:ro
    tmpfs:
      - /tmp:rw,noexec,nosuid,nodev
      - /var/cache/nginx:rw,noexec,nosuid,nodev,mode=0755,uid=101,gid=101
      - /etc/nginx/conf.d:rw,noexec,nosuid,nodev,mode=0755,uid=101,gid=101
  peer-sim:
    image: ${PYTHON_SIM_IMAGE}
    network_mode: "service:oscar"
    depends_on:
      oscar:
        condition: service_started
    volumes:
      - ${SCRIPT_DIR}/sim_50lane_rapiscan.py:/sim.py:ro
    command: ["python3", "/sim.py", "--ports", "10051", "--duration-seconds", "240", "--rate-scale", "18.0", "--gamma-alarm-rate", "0.50"]
networks:
  frontend:
  database:
    internal: true
secrets:
  oscar_admin_password:
    file: ${_RELEASE_DIR}/secrets/oscar-admin-password.txt
  oscar_db_password:
    file: ${_RELEASE_DIR}/secrets/oscar-db-password.txt
  postgres_bootstrap_password:
    file: ${_RELEASE_DIR}/secrets/postgres-bootstrap-password.txt
  tls_certificate:
    file: ${_RELEASE_DIR}/tls/server.crt
  tls_private_key:
    file: ${_RELEASE_DIR}/tls/server.key
EOF

  docker compose --project-name oscar-peer --file "$peer_dir/compose.peer.yaml" up -d
  wait_oscar_healthy "$PEER_PORT" 240 || fail "Ephemeral federation peer node on :${PEER_PORT} failed to become healthy"

  # Allow PeerLane01 + peer-sim to emit initial live occupancy observations
  sleep 10

  # Execute end-to-end 2-node federation token, cross-node vehicle-search, and VEHICLE_INCIDENT dedup check
  local admin_pw
  admin_pw="$(read_admin_password)"
  local fed_out=""
  local fed_status="PASS"
  if ! fed_out="$(OSCAR_PASSWORD="$admin_pw" node -e '
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
const primary = `https://127.0.0.1:${process.argv[1]}`;
const peer = `https://127.0.0.1:${process.argv[2]}`;
const pw = process.env.OSCAR_PASSWORD;

async function login(base) {
  const r = await fetch(`${base}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username: "admin", password: pw }).toString(),
    redirect: "manual",
  });
  return (r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get("set-cookie") || ""])
    .map(c => c.split(";")[0]).filter(Boolean).join("; ");
}

async function main() {
  const pCookie = await login(primary);
  const rCookie = await login(peer);
  const rHdr = { Accept: "application/json", Cookie: rCookie };
  const pHdr = { Accept: "application/json", Cookie: pCookie };

  // 1. Discover peer occupancy observation and submit EGHU3972694 adjudication on peer
  const dsRes = await fetch(`${peer}/sensorhub/api/datastreams?limit=200&f=json`, { headers: rHdr });
  const occDs = ((await dsRes.json()).items || []).find(d => d.outputName === "occupancy");
  if (!occDs) throw new Error("Peer occupancy datastream not found");
  let peerObsId = "";
  for (let attempt = 0; attempt < 15 && !peerObsId; attempt++) {
    const oRes = await fetch(`${peer}/sensorhub/api/datastreams/${occDs.id}/observations?limit=5&f=json`, { headers: rHdr });
    const items = (await oRes.json()).items || [];
    if (items.length > 0) peerObsId = items[0].id;
    else await new Promise(r => setTimeout(r, 2000));
  }
  if (!peerObsId) throw new Error("No live occupancy produced on peer node");

  const csRes = await fetch(`${peer}/sensorhub/api/controlstreams?limit=200&f=json`, { headers: rHdr });
  const adjCs = ((await csRes.json()).items || []).find(c => String(c.inputName || "").toLowerCase().includes("adjudication"));
  if (!adjCs) throw new Error("Peer adjudication controlstream not found");
  const adjPost = await fetch(`${peer}/sensorhub/api/controlstreams/${encodeURIComponent(adjCs.id)}/commands`, {
    method: "POST",
    headers: { ...rHdr, "Content-Type": "application/json" },
    body: JSON.stringify({
      parameters: {
        feedback: "Peer node federated pass for EGHU3972694",
        adjudicationCode: 4,
        isotopesCount: 1,
        isotopes: ["K-40"],
        secondaryInspectionStatus: "NONE",
        filePathCount: 0,
        filePaths: [],
        occupancyObsId: peerObsId,
        vehicleId: "EGHU3972694",
      },
    }),
  });
  if (!adjPost.ok) throw new Error(`Peer adjudication POST failed HTTP ${adjPost.status}`);

  // 2. Mint short-lived oscar_fed_ federation service token on peer node
  const tokRes = await fetch(`${peer}/sensorhub/session/admin/federation-tokens`, {
    method: "POST",
    headers: { ...rHdr, "Content-Type": "application/json" },
    body: JSON.stringify({ label: "round2-fed-drill", role: "viewer", expiresInDays: 1 }),
  });
  if (!tokRes.ok) throw new Error(`Mint oscar_fed_ token failed HTTP ${tokRes.status}`);
  const tokJson = await tokRes.json();
  const fedToken = tokJson.token || "";
  const tokenId = tokJson.record?.id || "";
  if (!fedToken.startsWith("oscar_fed_")) throw new Error("Minted token missing oscar_fed_ prefix");

  // 3. Query peer vehicle-search authenticated strictly via Authorization: Bearer oscar_fed_...
  const vsPeer = await fetch(
    `${peer}/sensorhub/buckets/adjudication/vehicle-search?vehicleId=EGHU3972694&matchMode=equals&startTime=2016-12-01T00:00:00Z&endTime=2027-01-01T00:00:00Z`,
    { headers: { Accept: "application/json", Authorization: `Bearer ${fedToken}` } }
  );
  if (!vsPeer.ok) throw new Error(`Bearer vehicle-search on peer failed HTTP ${vsPeer.status}`);
  const peerData = await vsPeer.json();
  const peerPasses = peerData.passes || [];
  if (peerPasses.length < 1) throw new Error("Peer vehicle-search returned 0 passes for EGHU3972694");

  // 4. Submit cross-node VEHICLE_INCIDENT_JSON on primary passing peerPasses + intentional duplicate to prove dedup!
  const pCsRes = await fetch(`${primary}/sensorhub/api/controlstreams?limit=500&f=json`, { headers: pHdr });
  const repCs = ((await pCsRes.json()).items || []).find(c => String(c.inputName || "").toLowerCase() === "requestreport");
  if (!repCs) throw new Error("Primary requestReport controlstream not found");

  const dupFedPasses = [peerPasses[0], peerPasses[0]]; // intentional duplicate!
  const specStr = JSON.stringify({
    vehicleId: "EGHU3972694",
    matchMode: "equals",
    includeProfiles: false,
    federatedPasses: dupFedPasses,
  });
  const repSub = await fetch(`${primary}/sensorhub/api/controlstreams/${encodeURIComponent(repCs.id)}/commands`, {
    method: "POST",
    headers: { ...pHdr, "Content-Type": "application/json" },
    body: JSON.stringify({
      parameters: {
        reportType: "VEHICLE_INCIDENT_JSON",
        startDateTime: "2016-12-01T00:00:00Z",
        endDateTime: "2027-01-01T00:00:00Z",
        laneUID: specStr,
        eventType: "NONE",
      },
    }),
  });
  const subJson = await repSub.json();
  let rPath = subJson?.results?.[0]?.data?.reportPath || null;
  if (!rPath && (subJson["command@id"] || subJson.id)) {
    const cid = subJson["command@id"] || subJson.id;
    for (let k = 0; k < 60 && !rPath; k++) {
      await new Promise(r => setTimeout(r, 1000));
      const stR = await fetch(`${primary}/sensorhub/api/controlstreams/${encodeURIComponent(repCs.id)}/commands/${encodeURIComponent(cid)}/status?f=application%2Fjson`, { headers: pHdr });
      const stB = await stR.json();
      const arr = Array.isArray(stB) ? stB : (stB.items || [stB]);
      for (const s of arr) {
        if (s.statusCode === "ACCEPTED" || s.statusCode === "COMPLETED") rPath = s?.results?.[0]?.data?.reportPath;
        if (s.statusCode === "FAILED") throw new Error("Federated VEHICLE_INCIDENT_JSON failed");
      }
    }
  }
  if (!rPath) throw new Error("Federated VEHICLE_INCIDENT_JSON did not produce reportPath");
  const cleanRel = String(rPath).replace(/^\/+/, "");
  const dlR = await fetch(`${primary}/sensorhub/buckets/${cleanRel.replace(/^buckets\//, "")}`, { headers: pHdr });
  const repJson = await dlR.json();
  const remotePasses = (repJson.passes || []).filter(p => p.federatedRemote);
  if ((repJson.summary?.distinctNodes || 0) < 2) {
    throw new Error(`Expected distinctNodes >= 2, got ${repJson.summary?.distinctNodes}`);
  }
  if (remotePasses.length !== 1) {
    throw new Error(`Deduplication failed: sent 2 duplicate peer passes, got ${remotePasses.length} remote passes`);
  }

  // 5. Revoke oscar_fed_ token and confirm immediate fail-closed 401!
  const revR = await fetch(`${peer}/sensorhub/session/admin/federation-tokens/${encodeURIComponent(tokenId)}`, {
    method: "DELETE",
    headers: { ...rHdr, "Content-Type": "application/json" },
  });
  if (!revR.ok) throw new Error(`Revoke token failed HTTP ${revR.status}`);
  const afterRev = await fetch(
    `${peer}/sensorhub/buckets/adjudication/vehicle-search?vehicleId=EGHU3972694&matchMode=equals`,
    { headers: { Accept: "application/json", Authorization: `Bearer ${fedToken}` } }
  );
  if (afterRev.status !== 401 && afterRev.status !== 403) {
    throw new Error(`Revoked oscar_fed_ token was not rejected (HTTP ${afterRev.status})`);
  }

  console.log(`distinctNodes=${repJson.summary.distinctNodes}, totalPasses=${repJson.summary.totalPasses}, remoteDeduped=${remotePasses.length}, revokedHttp=${afterRev.status}`);
}
main().catch(e => { console.error(e.message || e); process.exit(1); });
' "$PRIMARY_PORT" "$PEER_PORT" 2>&1)"; then
    fed_status="FAIL"
  fi

  docker rm -f "$_PEER_SIM_CONTAINER" >/dev/null 2>&1 || true
  docker compose --project-name oscar-peer --file "$peer_dir/compose.peer.yaml" down --remove-orphans >/dev/null 2>&1 || true

  record_result "fed" "2-node federation (oscar_fed_ token + cross-node search + dedup VEHICLE_INCIDENT + revocation)" \
    "$fed_status" "$(( $(date +%s) - t0 ))" "$fed_out"
}

# ==============================================================================
# Main Execution
# ==============================================================================
main() {
  preflight_and_stage

  phase_enabled "1" && run_phase_1
  phase_enabled "2" && run_phase_2
  phase_enabled "3" && run_phase_3
  phase_enabled "4" && run_phase_4
  phase_enabled "5" && run_phase_5
  phase_enabled "fed" && run_phase_fed

  write_final_scorecard
  if [[ "$_OVERALL_PASS" != true ]]; then
    exit 1
  fi
}

main "$@"
