#!/bin/bash
set -Eeuo pipefail
umask 077

die() { printf 'PKI: %s\n' "$*" >&2; exit 1; }
log() { printf 'PKI: %s\n' "$*"; }

# Deliberately accept only explicit single-label .lan hostnames. Comments and
# IPs in the hosts file are not certificate identifiers.
read_hosts() {
    local hosts_file=${HOSTS_FILE:-/config/hosts}
    [[ -f "$hosts_file" ]] || die "Missing hostname configuration: $hosts_file"
    mapfile -t hosts < <(awk '{sub(/#.*/, ""); for(i=2;i<=NF;i++) {gsub(/\r/, "", $i); print $i}}' "$hosts_file" | LC_ALL=C sort -u)
    (( ${#hosts[@]} > 0 )) || die 'Hostname allowlist is empty'
    local name
    for name in "${hosts[@]}"; do
        [[ "$name" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?\.lan$ ]] || die "Unsupported hostname in allowlist: $name"
        (( ${#name} <= 67 )) || die "Hostname is too long: $name"
    done
    printf '%s\n' "${hosts[@]}" | jq -Rsc 'split("\n") | map(select(length > 0))' > "$work/hosts.json"
}

atomic_copy() {
    local source=$1 target=$2 mode=${3:-644}
    cp "$source" "$target.new"
    chmod "$mode" "$target.new"
    mv -f "$target.new" "$target"
}
