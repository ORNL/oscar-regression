#!/usr/bin/env bash
set -euo pipefail

# Fast, portable, idempotent 10-Year Health Enrichment Patcher wrapper.
# Works on Ubuntu Server 24.04, Staging Server OpenZFS, and Windows 11 + WSL 2
# using OSCAR's own Java runtime + /opt/oscar/lib classpath (DuckDB JDBC,
# PostgreSQL JDBC, Gson, sensorhub-datastore-postgis) with zero host Python deps.
#
# Examples:
#   # 1. Enrich any running Docker Compose OSCAR deployment (Ubuntu / Staging / WSL 2):
#   ./enrich-health-signals.sh --container oscar-oscar-1 --anchor-date now
#
#   # 2. Enrich a 10-year Btrfs loopback fixture (anchor 2026-12-01):
#   ./enrich-health-signals.sh --container oscar-10yr-oscar-1 --anchor-date 2026-12-01
#
#   # 3. Direct host JVM execution against localhost:15432:
#   PGPASSWORD="$PG_PASS" ./enrich-health-signals.sh \
#     --oscar-lib /path/to/oscar-lib \
#     --pg-url jdbc:postgresql://127.0.0.1:15432/gis \
#     --pg-user oscar_bootstrap \
#     --archive-root /mnt/oscar-10yr/@archive \
#     --state-root /mnt/oscar-10yr/@oscar_state \
#     --anchor-date 2026-12-01
#
#   # 4. Cleanly revert ONLY the enrichment generations & Parquet files:
#   ./enrich-health-signals.sh --container oscar-oscar-1 --revert

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_DIR="${SCRIPT_DIR}/src"
CACHE_DIR="${OSCAR_ENRICH_CACHE_DIR:-${SCRIPT_DIR}/.enrich-build}"
JAR_PATH="${CACHE_DIR}/health-enricher.jar"

CONTAINER=""
OSCAR_IMAGE=""
OSCAR_LIB=""
PG_URL=""
PG_USER=""
PG_PASS_FILE=""
ARCHIVE_ROOT=""
STATE_ROOT=""
ANCHOR_DATE="2026-12-01"
TRAILING_DAYS="45"
HISTORICAL_ANCHORS="true"
SEED_HOST_HISTORY="true"
THREADS=""
FORCE="false"
REVERT="false"
REBUILD_JAR="false"
SELF_TEST=""
JDK_IMAGE="${OSCAR_JDK_IMAGE:-eclipse-temurin:21-jdk}"
EXTRA_ARGS=()

usage() {
  cat <<'EOF'
Usage: enrich-health-signals.sh [options]

Target selection (pick --container OR direct --oscar-lib/--archive-root/--state-root):
  --container <name>        Running OSCAR container (e.g. oscar-oscar-1, oscar-10yr-oscar-1).
                            Automatically mounts its /var/lib/oscar, /var/lib/oscar/archive,
                            secrets, network, image, and UID 10001:10001.
  --oscar-image <img:tag>   Override OSCAR Docker image (defaults to container's image).
  --oscar-lib <dir>         Host directory containing OSCAR runtime JARs (duckdb_jdbc, postgresql, gson, postgis).

Database & storage overrides:
  --pg-url <jdbc-url>       JDBC URL (container mode default: jdbc:postgresql://postgres:5432/gis;
                            host mode default: jdbc:postgresql://127.0.0.1:15432/gis)
  --pg-user <user>          PostgreSQL user (container mode default: oscar; host mode: oscar_bootstrap)
  --pg-pass-file <path>     Path to password file (container mode default: /run/secrets/oscar_db_password)
  --archive-root <dir>      Archive root (container mode: /var/lib/oscar/archive)
  --state-root <dir>        OSCAR state root (container mode: /var/lib/oscar)

Enrichment options:
  --anchor-date <YYYY-MM-DD|now>  Anchor date for trailing window (default: 2026-12-01)
  --trailing-days <N>             Trailing days to enrich, 7..90 (default: 45)
  --historical-anchors <bool>     Include 2024 & 2025 7-day recurrence windows (default: true)
  --seed-host-history <bool>      Write host-only rollups/host/YYYY-MM.ndjson.gz (default: true)
  --threads <N>                   DuckDB worker threads (default: min(8, nproc))
  --force                         Revert prior enrichment marker first, then re-apply cleanly
  --revert                        Cleanly delete ONLY enrichment generations, Parquet files, & host shards
  --rebuild-jar                   Force recompile of cached health-enricher.jar
  --self-test [dir]               Run zero-PostgreSQL DuckDB Parquet V2 + SHA-256 self-test
  -h, --help                      Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --container) CONTAINER="$2"; shift 2 ;;
    --container=*) CONTAINER="${1#*=}"; shift ;;
    --oscar-image) OSCAR_IMAGE="$2"; shift 2 ;;
    --oscar-image=*) OSCAR_IMAGE="${1#*=}"; shift ;;
    --oscar-lib) OSCAR_LIB="$2"; shift 2 ;;
    --oscar-lib=*) OSCAR_LIB="${1#*=}"; shift ;;
    --pg-url) PG_URL="$2"; shift 2 ;;
    --pg-url=*) PG_URL="${1#*=}"; shift ;;
    --pg-user) PG_USER="$2"; shift 2 ;;
    --pg-user=*) PG_USER="${1#*=}"; shift ;;
    --pg-pass-file) PG_PASS_FILE="$2"; shift 2 ;;
    --pg-pass-file=*) PG_PASS_FILE="${1#*=}"; shift ;;
    --archive-root) ARCHIVE_ROOT="$2"; shift 2 ;;
    --archive-root=*) ARCHIVE_ROOT="${1#*=}"; shift ;;
    --state-root) STATE_ROOT="$2"; shift 2 ;;
    --state-root=*) STATE_ROOT="${1#*=}"; shift ;;
    --anchor-date) ANCHOR_DATE="$2"; shift 2 ;;
    --anchor-date=*) ANCHOR_DATE="${1#*=}"; shift ;;
    --trailing-days) TRAILING_DAYS="$2"; shift 2 ;;
    --trailing-days=*) TRAILING_DAYS="${1#*=}"; shift ;;
    --historical-anchors) HISTORICAL_ANCHORS="$2"; shift 2 ;;
    --historical-anchors=*) HISTORICAL_ANCHORS="${1#*=}"; shift ;;
    --seed-host-history) SEED_HOST_HISTORY="$2"; shift 2 ;;
    --seed-host-history=*) SEED_HOST_HISTORY="${1#*=}"; shift ;;
    --threads) THREADS="$2"; shift 2 ;;
    --threads=*) THREADS="${1#*=}"; shift ;;
    --force) FORCE="true"; shift ;;
    --force=*) FORCE="${1#*=}"; shift ;;
    --revert) REVERT="true"; shift ;;
    --revert=*) REVERT="${1#*=}"; shift ;;
    --rebuild-jar) REBUILD_JAR="true"; shift ;;
    --self-test)
      if [[ $# -gt 1 && "$2" != --* ]]; then
        SELF_TEST="$2"; shift 2
      else
        SELF_TEST="true"; shift
      fi
      ;;
    --self-test=*) SELF_TEST="${1#*=}"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) EXTRA_ARGS+=("$1"); shift ;;
  esac
done

mkdir -p "${CACHE_DIR}"

if [[ -n "${CONTAINER}" && -z "${OSCAR_IMAGE}" ]]; then
  OSCAR_IMAGE="$(docker inspect --format='{{.Config.Image}}' "${CONTAINER}")"
fi

# Resolve OSCAR runtime lib directory for compilation
LIB_DIR_TO_USE="${OSCAR_LIB}"
TEMP_LIB_DIR=""
cleanup() {
  if [[ -n "${TEMP_LIB_DIR}" && -d "${TEMP_LIB_DIR}" ]]; then
    rm -rf "${TEMP_LIB_DIR}"
  fi
}
trap cleanup EXIT

need_compile="false"
if [[ "${REBUILD_JAR}" == "true" || ! -f "${JAR_PATH}" ]]; then
  need_compile="true"
else
  for src_file in \
    "${SRC_DIR}/org/sensorhub/impl/datastore/postgis/archive/SeederArchiveBridge.java" \
    "${SRC_DIR}/org/ornl/oscar/seeder/CatalogMetadata.java" \
    "${SRC_DIR}/org/ornl/oscar/seeder/TenYearTimeline.java" \
    "${SRC_DIR}/org/ornl/oscar/seeder/HealthSignalEnricher.java"; do
    if [[ "${src_file}" -nt "${JAR_PATH}" ]]; then
      need_compile="true"
      break
    fi
  done
fi

if [[ "${need_compile}" == "true" ]]; then
  if [[ -z "${LIB_DIR_TO_USE}" ]]; then
    if [[ -n "${CONTAINER}" ]]; then
      TEMP_LIB_DIR="$(mktemp -d)"
      echo "[enrich-health-signals] Extracting /opt/oscar/lib from container ${CONTAINER} for compilation..."
      docker cp "${CONTAINER}:/opt/oscar/lib/." "${TEMP_LIB_DIR}/"
      LIB_DIR_TO_USE="${TEMP_LIB_DIR}"
    elif [[ -n "${OSCAR_IMAGE}" ]]; then
      TEMP_LIB_DIR="$(mktemp -d)"
      echo "[enrich-health-signals] Extracting /opt/oscar/lib from image ${OSCAR_IMAGE} for compilation..."
      cid="$(docker create "${OSCAR_IMAGE}")"
      docker cp "${cid}:/opt/oscar/lib/." "${TEMP_LIB_DIR}/"
      docker rm -f "${cid}" >/dev/null
      LIB_DIR_TO_USE="${TEMP_LIB_DIR}"
    else
      echo "ERROR: Specify --container <name>, --oscar-image <image>, or --oscar-lib <dir>." >&2
      exit 2
    fi
  fi

  CLASSES_DIR="$(mktemp -d)"
  echo "[enrich-health-signals] Compiling HealthSignalEnricher.java (Java 21 bytecode)..."
  if command -v javac >/dev/null 2>&1 && command -v jar >/dev/null 2>&1; then
    javac --release 21 -cp "${LIB_DIR_TO_USE}/*" -d "${CLASSES_DIR}" \
      "${SRC_DIR}/org/sensorhub/impl/datastore/postgis/archive/SeederArchiveBridge.java" \
      "${SRC_DIR}/org/ornl/oscar/seeder/CatalogMetadata.java" \
      "${SRC_DIR}/org/ornl/oscar/seeder/TenYearTimeline.java" \
      "${SRC_DIR}/org/ornl/oscar/seeder/HealthSignalEnricher.java"
    jar cf "${JAR_PATH}" -C "${CLASSES_DIR}" .
  else
    echo "[enrich-health-signals] Host javac not found; compiling via ephemeral ${JDK_IMAGE} container..."
    docker run --rm \
      -v "${SRC_DIR}:/src:ro" \
      -v "${LIB_DIR_TO_USE}:/lib:ro" \
      -v "${CLASSES_DIR}:/out:rw" \
      "${JDK_IMAGE}" sh -c \
      'javac --release 21 -cp "/lib/*" -d /out \
        /src/org/sensorhub/impl/datastore/postgis/archive/SeederArchiveBridge.java \
        /src/org/ornl/oscar/seeder/CatalogMetadata.java \
        /src/org/ornl/oscar/seeder/TenYearTimeline.java \
        /src/org/ornl/oscar/seeder/HealthSignalEnricher.java'
    docker run --rm \
      -v "${CLASSES_DIR}:/out:ro" \
      -v "${CACHE_DIR}:/jarout:rw" \
      "${JDK_IMAGE}" jar cf "/jarout/$(basename "${JAR_PATH}")" -C /out .
  fi
  rm -rf "${CLASSES_DIR}"
  chmod 0644 "${JAR_PATH}"
fi

JAVA_CLI_ARGS=(
  "--anchor-date=${ANCHOR_DATE}"
  "--trailing-days=${TRAILING_DAYS}"
  "--historical-anchors=${HISTORICAL_ANCHORS}"
  "--seed-host-history=${SEED_HOST_HISTORY}"
)
[[ -n "${THREADS}" ]] && JAVA_CLI_ARGS+=("--threads=${THREADS}")
[[ "${FORCE}" == "true" ]] && JAVA_CLI_ARGS+=("--force")
[[ "${REVERT}" == "true" ]] && JAVA_CLI_ARGS+=("--revert")
[[ -n "${SELF_TEST}" ]] && JAVA_CLI_ARGS+=("--self-test=${SELF_TEST}")
if [[ ${#EXTRA_ARGS[@]} -gt 0 ]]; then
  JAVA_CLI_ARGS+=("${EXTRA_ARGS[@]}")
fi

if [[ -n "${CONTAINER}" ]]; then
  EFFECTIVE_PG_URL="${PG_URL:-jdbc:postgresql://postgres:5432/gis}"
  if [[ -n "${PG_USER}" ]]; then
    EFFECTIVE_PG_USER="${PG_USER}"
  else
    DETECTED_PG_USER="$(docker exec "${CONTAINER}" sh -c 'grep -o "\"login\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" /var/lib/oscar/config.json 2>/dev/null | head -n 1 | cut -d\" -f4' 2>/dev/null || true)"
    EFFECTIVE_PG_USER="${DETECTED_PG_USER:-oscar_app}"
  fi
  EFFECTIVE_ARCHIVE="${ARCHIVE_ROOT:-/var/lib/oscar/archive}"
  EFFECTIVE_STATE="${STATE_ROOT:-/var/lib/oscar}"
  JAVA_CLI_ARGS+=(
    "--pg-url=${EFFECTIVE_PG_URL}"
    "--pg-user=${EFFECTIVE_PG_USER}"
    "--archive-root=${EFFECTIVE_ARCHIVE}"
    "--state-root=${EFFECTIVE_STATE}"
  )
  if [[ -n "${PG_PASS_FILE}" ]]; then
    JAVA_CLI_ARGS+=("--pg-pass-file=${PG_PASS_FILE}")
  elif [[ -z "${PGPASSWORD:-}" ]]; then
    JAVA_CLI_ARGS+=("--pg-pass-file=/run/secrets/oscar_db_password")
  fi

  DOCKER_ENV_ARGS=()
  if [[ -n "${PGPASSWORD:-}" ]]; then
    DOCKER_ENV_ARGS+=(-e "PGPASSWORD=${PGPASSWORD}")
  fi

  echo "[enrich-health-signals] Running inside ephemeral helper container sharing volumes & network with ${CONTAINER}..."
  exec docker run --rm \
    --user 10001:10001 \
    --volumes-from "${CONTAINER}" \
    --network "container:${CONTAINER}" \
    --tmpfs /run/enrich-tmp:rw,exec,nosuid,nodev,size=512m,mode=0700,uid=10001,gid=10001 \
    -v "${JAR_PATH}:/opt/enrich/health-enricher.jar:ro" \
    "${DOCKER_ENV_ARGS[@]}" \
    --entrypoint java \
    "${OSCAR_IMAGE}" \
    --enable-native-access=ALL-UNNAMED \
    -Djava.io.tmpdir=/run/enrich-tmp \
    -Xms512m -Xmx3g \
    -cp "/opt/enrich/health-enricher.jar:/opt/oscar/lib/*" \
    org.ornl.oscar.seeder.HealthSignalEnricher \
    "${JAVA_CLI_ARGS[@]}"
else
  if [[ -z "${LIB_DIR_TO_USE}" ]]; then
    echo "ERROR: Host mode requires --oscar-lib <dir> (or use --container <name>)." >&2
    exit 2
  fi
  EFFECTIVE_PG_URL="${PG_URL:-jdbc:postgresql://127.0.0.1:15432/gis}"
  EFFECTIVE_PG_USER="${PG_USER:-oscar_bootstrap}"
  EFFECTIVE_ARCHIVE="${ARCHIVE_ROOT:-/mnt/oscar-10yr/@archive}"
  EFFECTIVE_STATE="${STATE_ROOT:-/mnt/oscar-10yr/@oscar_state}"
  if [[ -z "${SELF_TEST}" ]]; then
    JAVA_CLI_ARGS+=(
      "--pg-url=${EFFECTIVE_PG_URL}"
      "--pg-user=${EFFECTIVE_PG_USER}"
      "--archive-root=${EFFECTIVE_ARCHIVE}"
      "--state-root=${EFFECTIVE_STATE}"
    )
    [[ -n "${PG_PASS_FILE}" ]] && JAVA_CLI_ARGS+=("--pg-pass-file=${PG_PASS_FILE}")
  fi
  exec java --enable-native-access=ALL-UNNAMED \
    -Xms512m -Xmx3g \
    -cp "${JAR_PATH}:${LIB_DIR_TO_USE}/*" \
    org.ornl.oscar.seeder.HealthSignalEnricher \
    "${JAVA_CLI_ARGS[@]}"
fi
