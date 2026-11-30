#!/usr/bin/env bash
set -euo pipefail
umask 077

suite_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$suite_dir"

if ! command -v node >/dev/null 2>&1; then
  runner_user_home=$(getent passwd "$(id -un)" | cut -d: -f6)
  node_binary=$(find "$runner_user_home/.nvm/versions/node" -mindepth 3 -maxdepth 3 -type f -name node 2>/dev/null | sort -V | tail -n 1)
  if [[ -z "$node_binary" ]]; then
    echo "Node.js 20 or newer was not found." >&2
    exit 2
  fi
  export PATH="$(dirname -- "$node_binary"):$PATH"
fi

if ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 20 || (major === 20 && minor >= 16) ? 0 : 1)' \
  || ! command -v npm >/dev/null 2>&1; then
  echo "Node.js 20.16 or newer and npm are required." >&2
  exit 2
fi

if [[ ! -f .env ]]; then
  echo "Missing $suite_dir/.env; copy .env.example and configure the test target." >&2
  exit 2
fi

profile=${1:-smoke}
shift || true
case "$profile" in
  smoke|full|3.9.2-release|3.11.0-release|restore-drill) ;;
  *) echo "Usage: $0 [smoke|full|3.9.2-release|3.11.0-release|restore-drill] [--scenario name[,name...]]" >&2; exit 2 ;;
esac

endurance_units_to_restore=()
hub_maintenance_target=""
hub_maintenance_slug=""
hub_maintenance_active=0

read_dotenv_var() {
  local key=$1
  awk -F= -v k="$key" '$1 == k { sub(/^[^=]*=/, ""); print; exit }' .env 2>/dev/null | tr -d '\r'
}

cleanup_regression_session() {
  local rc=$?
  if [[ "$hub_maintenance_active" == "1" && -n "$hub_maintenance_target" && -n "$hub_maintenance_slug" ]]; then
    ssh -o ConnectTimeout=5 -o BatchMode=yes "$hub_maintenance_target" \
      "sudo /opt/oscar-federation-hub/oscar-hub.sh maintenance off '$hub_maintenance_slug'" >/dev/null 2>&1 || true
    hub_maintenance_active=0
  fi
  if [[ "${#endurance_units_to_restore[@]}" -gt 0 ]]; then
    for unit in "${endurance_units_to_restore[@]}"; do
      systemctl --user start "$unit" >/dev/null 2>&1 || true
    done
  fi
  return "$rc"
}

trap cleanup_regression_session EXIT INT TERM

if [[ "${OSCAR_SKIP_ENDURANCE_HANDOFF:-0}" != "1" ]] \
  && [[ "$profile" != "smoke" ]] \
  && command -v systemctl >/dev/null 2>&1; then
  for unit in oscar-ui-endurance.service oscar-ui-endurance-windows.service; do
    if systemctl --user is-enabled "$unit" >/dev/null 2>&1; then
      endurance_units_to_restore+=("$unit")
    fi
  done
  if [[ "${#endurance_units_to_restore[@]}" -gt 0 ]]; then
    for unit in "${endurance_units_to_restore[@]}"; do
      if systemctl --user is-active "$unit" >/dev/null 2>&1; then
        systemctl --user stop "$unit" >/dev/null 2>&1 || true
      fi
    done
  fi
fi

# Optional automatic Federation Hub Maintenance / Testing Mode banner during non-smoke regression runs
if [[ "${OSCAR_SKIP_HUB_MAINTENANCE:-0}" != "1" ]] && [[ "$profile" != "smoke" ]]; then
  hub_maintenance_target="${HUB_MAINTENANCE_SSH_TARGET:-$(read_dotenv_var HUB_MAINTENANCE_SSH_TARGET)}"
  hub_maintenance_slug="${HUB_MAINTENANCE_SITE_SLUG:-$(read_dotenv_var HUB_MAINTENANCE_SITE_SLUG)}"
  if [[ -z "$hub_maintenance_slug" ]]; then
    effective_base_url="${OSCAR_BASE_URL:-$(read_dotenv_var OSCAR_BASE_URL)}"
    site_map="${HUB_MAINTENANCE_SITE_MAP:-$(read_dotenv_var HUB_MAINTENANCE_SITE_MAP)}"
    IFS=',' read -r -a map_entries <<<"$site_map"
    for entry in "${map_entries[@]}"; do
      host_key=${entry%%=*}
      slug_val=${entry#*=}
      if [[ -n "$host_key" && -n "$slug_val" && "$effective_base_url" == *"$host_key"* ]]; then
        hub_maintenance_slug="$slug_val"
        break
      fi
    done
  fi
  if [[ -n "$hub_maintenance_target" && -n "$hub_maintenance_slug" && "$hub_maintenance_slug" =~ ^[a-z0-9-]+$ ]]; then
    maint_reason="${HUB_MAINTENANCE_REASON:-Down for automated OSCAR regression testing ($profile)}"
    printf -v maint_reason_q '%q' "$maint_reason"
    if ssh -o ConnectTimeout=5 -o BatchMode=yes "$hub_maintenance_target" \
      "sudo /opt/oscar-federation-hub/oscar-hub.sh maintenance on '$hub_maintenance_slug' --reason $maint_reason_q" >/dev/null 2>&1; then
      hub_maintenance_active=1
      echo "[maintenance] Enabled Federation Hub Testing/Maintenance Mode for '$hub_maintenance_slug' (Hub Admins bypass)."
    fi
  fi
fi

npm run "test:$profile" -- "$@"
