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
  smoke|candidate-fast|windows-acceptance|full|3.9.2-release|3.11.0-release|restore-drill) ;;
  *) echo "Usage: $0 [smoke|candidate-fast|windows-acceptance|full|3.9.2-release|3.11.0-release|restore-drill] [--scenario name[,name...]] [--fail-fast-phase] [--fail-on-skip]" >&2; exit 2 ;;
esac

endurance_units_to_restore=()
hub_maintenance_target=""
hub_maintenance_slug=""
hub_maintenance_active=0
backup_timer_ssh_target=""
backup_timer_ssh_identity=""
backup_timer_paused=0
ssh_control_dir=""
ssh_mux_targets=()

read_dotenv_var() {
  local key=$1
  awk -F= -v k="$key" '$1 == k { sub(/^[^=]*=/, ""); print; exit }' .env 2>/dev/null | tr -d '\r'
}

if [[ "${OSCAR_SSH_MUX:-1}" != "0" ]] && command -v ssh >/dev/null 2>&1; then
  ssh_control_dir=$(mktemp -d /tmp/oscar-mux.XXXXXX)
  chmod 0700 "$ssh_control_dir"
  export OSCAR_SSH_CONTROL_DIR="$ssh_control_dir"
fi

ssh_mux_flags() {
  local target=$1
  local identity=${2:-}
  local -a flags=(-o BatchMode=yes -o ConnectTimeout=8)
  if [[ -n "$ssh_control_dir" ]]; then
    flags+=(-o ControlMaster=auto -o "ControlPath=$ssh_control_dir/s-%C" -o ControlPersist=180 -o ServerAliveInterval=15 -o ServerAliveCountMax=3)
  fi
  if [[ -n "$identity" ]]; then
    flags+=(-o IdentitiesOnly=yes -i "$identity")
  fi
  printf '%s\0' "${flags[@]}"
}

cleanup_regression_session() {
  local rc=$?
  if [[ "$backup_timer_paused" == "1" && -n "$backup_timer_ssh_target" ]]; then
    local -a tflags=(-o BatchMode=yes -o ConnectTimeout=8)
    [[ -n "$ssh_control_dir" ]] && tflags+=(-o "ControlPath=$ssh_control_dir/s-%C")
    [[ -n "$backup_timer_ssh_identity" ]] && tflags+=(-o IdentitiesOnly=yes -i "$backup_timer_ssh_identity")
    ssh "${tflags[@]}" "$backup_timer_ssh_target" \
      "sudo -n systemctl start oscar-continual-backup.timer" >/dev/null 2>&1 || true
    backup_timer_paused=0
  fi
  if [[ "$hub_maintenance_active" == "1" && -n "$hub_maintenance_target" && -n "$hub_maintenance_slug" ]]; then
    local -a hflags=(-o ConnectTimeout=5 -o BatchMode=yes)
    [[ -n "$ssh_control_dir" ]] && hflags+=(-o "ControlPath=$ssh_control_dir/s-%C")
    ssh "${hflags[@]}" "$hub_maintenance_target" \
      "sudo /opt/oscar-federation-hub/oscar-hub.sh maintenance off '$hub_maintenance_slug'" >/dev/null 2>&1 || true
    hub_maintenance_active=0
  fi
  if [[ "${#endurance_units_to_restore[@]}" -gt 0 ]]; then
    for unit in "${endurance_units_to_restore[@]}"; do
      systemctl --user start "$unit" >/dev/null 2>&1 || true
    done
  fi
  if [[ "${#ssh_mux_targets[@]}" -gt 0 ]]; then
    for target in "${ssh_mux_targets[@]}"; do
      ssh -o BatchMode=yes -o "ControlPath=$ssh_control_dir/s-%C" -O exit "$target" >/dev/null 2>&1 || true
    done
  fi
  if [[ -n "$ssh_control_dir" ]]; then
    rm -rf -- "$ssh_control_dir" 2>/dev/null || true
    ssh_control_dir=""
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

# Host Isolation Envelope: pause scheduled continual-backup timer on Linux targets during mutating runs
# so timer ticks never race storage-lifecycle locks; unconditionally restored in cleanup_regression_session.
if [[ "${OSCAR_SKIP_BACKUP_TIMER_QUIESCE:-0}" != "1" ]] \
  && [[ "$profile" == "full" || "$profile" == "3.9.2-release" || "$profile" == "3.11.0-release" || "$profile" == "restore-drill" ]]; then
  oscar_target="${OSCAR_SSH_TARGET:-$(read_dotenv_var OSCAR_SSH_TARGET)}"
  oscar_release_dir="${OSCAR_RELEASE_DIR:-$(read_dotenv_var OSCAR_RELEASE_DIR)}"
  oscar_identity="${SSH_IDENTITY_FILE:-$(read_dotenv_var SSH_IDENTITY_FILE)}"
  if [[ -n "$oscar_target" && "$oscar_release_dir" == /* ]]; then
    ssh_mux_targets+=("$oscar_target")
    bflags=()
    while IFS= read -r -d '' flag; do
      bflags+=("$flag")
    done < <(ssh_mux_flags "$oscar_target" "$oscar_identity")
    if ssh "${bflags[@]}" "$oscar_target" \
      "if sudo -n systemctl is-active --quiet oscar-continual-backup.timer 2>/dev/null; then
         sudo -n systemctl stop oscar-continual-backup.timer
         for _ in \$(seq 1 60); do
           sudo -n systemctl is-active --quiet oscar-continual-backup.service 2>/dev/null || break
           sleep 1
         done
         printf PAUSED
       fi" 2>/dev/null | grep -Fq 'PAUSED'; then
      backup_timer_ssh_target="$oscar_target"
      backup_timer_ssh_identity="$oscar_identity"
      backup_timer_paused=1
      echo "[isolation] Paused remote oscar-continual-backup.timer for $profile (will restore on exit)."
    fi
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
    ssh_mux_targets+=("$hub_maintenance_target")
    maint_reason="${HUB_MAINTENANCE_REASON:-Down for automated OSCAR regression testing ($profile)}"
    printf -v maint_reason_q '%q' "$maint_reason"
    hflags=()
    while IFS= read -r -d '' flag; do
      hflags+=("$flag")
    done < <(ssh_mux_flags "$hub_maintenance_target")
    if ssh "${hflags[@]}" "$hub_maintenance_target" \
      "sudo /opt/oscar-federation-hub/oscar-hub.sh maintenance on '$hub_maintenance_slug' --reason $maint_reason_q" >/dev/null 2>&1; then
      hub_maintenance_active=1
      echo "[maintenance] Enabled Federation Hub Testing/Maintenance Mode for '$hub_maintenance_slug' (Hub Admins bypass)."
    fi
  fi
fi

npm run "test:$profile" -- "$@"
