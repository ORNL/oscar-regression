#!/usr/bin/env bash
set -euo pipefail
ACTION="${1:-}"
NAME="${2:-baseline}"
MNT="${3:-${OSCAR_10YR_MNT:-/mnt/oscar-10yr}}"
SUBS=(@postgres @archive @oscar_state @uff_share)

case "$ACTION" in
  save)
    sudo mkdir -p "$MNT/snapshots/$NAME"
    for s in "${SUBS[@]}"; do
      dest="$MNT/snapshots/$NAME/$s"
      [ -e "$dest" ] && sudo btrfs subvolume delete "$dest"
      sudo btrfs subvolume snapshot -r "$MNT/$s" "$dest"
    done
    echo "Saved read-only btrfs snapshot set '$NAME' under $MNT/snapshots/$NAME"
    ;;
  restore)
    for s in "${SUBS[@]}"; do
      src="$MNT/snapshots/$NAME/$s"
      [ -d "$src" ] || { echo "Missing snapshot $src" >&2; exit 1; }
      [ -d "$MNT/$s" ] && sudo btrfs subvolume delete "$MNT/$s"
      sudo btrfs subvolume snapshot "$src" "$MNT/$s"
    done
    echo "Restored writable subvolumes from '$NAME' in < 2s."
    ;;
  list)
    sudo btrfs subvolume list "$MNT"
    ;;
  *)
    echo "Usage: $0 {save|restore|list} [snapshot-name] [mountpoint]" >&2
    exit 1
    ;;
esac
