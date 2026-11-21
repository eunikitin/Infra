#!/bin/bash
source /opt/pki/common.sh

once=false
force=false
for argument in "$@"; do
    case "$argument" in
        --once) once=true ;;
        --force) force=true ;;
        *) die "Unknown argument: $argument" ;;
    esac
done
work=$(mktemp -d /tmp/pki-certificates.XXXXXX)
trap 'rm -rf "$work"' EXIT
trap 'exit 0' TERM INT
read_hosts
[[ -s /issuer/provisioner-password ]] || die 'Missing issuing credential; run pki-init'
[[ -s /public/root_ca.crt ]] || die 'Missing root certificate; run pki-init'
[[ -d /tls ]] || die 'Missing TLS output mount'
mkdir -p /tls/versions
exec 9>/tls/.lock

validate() {
    local directory=$1
    [[ -s "$directory/fullchain.pem" && -s "$directory/privkey.pem" ]] || return 1
    # Verify all SANs, the chain, server usage, and the certificate/key pair.
    openssl verify -purpose sslserver -CAfile /public/root_ca.crt \
        -untrusted "$directory/fullchain.pem" "$directory/fullchain.pem" >/dev/null 2>&1 || return 1
    openssl x509 -in "$directory/fullchain.pem" -pubkey -noout > "$work/cert.pub" || return 1
    openssl pkey -in "$directory/privkey.pem" -pubout > "$work/key.pub" 2>/dev/null || return 1
    cmp -s "$work/cert.pub" "$work/key.pub" || return 1
    openssl x509 -in "$directory/fullchain.pem" -noout -ext subjectAltName |
        tail -n +2 | tr ',' '\n' | sed 's/^[[:space:]]*DNS://' | sed 's/[[:space:]]*$//' |
        LC_ALL=C sort | jq -Rsc 'split("\n") | map(select(length > 0))' > "$work/certificate-hosts.json" || return 1
    cmp -s "$work/certificate-hosts.json" "$work/hosts.json"
}

publish_if_needed() {
    flock -x 9 || return 1
    # The mounted allowlist can change while this daemon is running.
    read_hosts
    if ! $force && validate /tls/current && openssl x509 -in /tls/current/fullchain.pem -checkend 864000 -noout >/dev/null 2>&1; then
        # Repair an interrupted publication between pointer and generation
        # replacement, so nginx observes the certificate on the next check.
        local active
        active=$(basename "$(readlink /tls/current)")
        [[ "$active" =~ ^[0-9]{8}T[0-9]{6}Z-[a-f0-9]{12}$ ]] || { flock -u 9; return 1; }
        if [[ ! -s /tls/generation ]] || [[ "$(cat /tls/generation)" != "$active" ]]; then
            printf '%s\n' "$active" > /tls/.generation.new || { flock -u 9; return 1; }
            chmod 644 /tls/.generation.new || { flock -u 9; return 1; }
            mv -f /tls/.generation.new /tls/generation || { flock -u 9; return 1; }
        fi
        flock -u 9
        return 0
    fi
    local name directory
    name="$(date -u +%Y%m%dT%H%M%SZ)-$(step crypto rand 12 --format hex)"
    directory="/tls/versions/$name"
    mkdir "$directory" || { flock -u 9; return 1; }
    local args=() host
    for host in "${hosts[@]}"; do args+=(--san "$host"); done
    # Reissue with a fresh key rather than mTLS renewal: leaf keys only have
    # serverAuth, and a stopped workstation recovers even after leaf expiry.
    if ! step ca certificate "${hosts[0]}" "$directory/fullchain.pem" "$directory/privkey.pem" \
        --ca-url https://pki-ca:9000 --root /public/root_ca.crt \
        --provisioner infra-nginx --provisioner-password-file /issuer/provisioner-password \
        --not-after 720h --kty EC --curve P-256 "${args[@]}"; then
        rm -rf "$directory"
        flock -u 9
        return 1
    fi
    if ! validate "$directory"; then
        log 'Rejected generated certificate: chain, names, usage, or private key validation failed'
        rm -rf "$directory"
        flock -u 9
        return 1
    fi
    chmod 700 "$directory" || { flock -u 9; return 1; }
    chmod 600 "$directory/privkey.pem" || { flock -u 9; return 1; }
    chmod 644 "$directory/fullchain.pem" || { flock -u 9; return 1; }
    rm -f /tls/.current.new || { flock -u 9; return 1; }
    ln -s "versions/$name" /tls/.current.new || { flock -u 9; return 1; }
    mv -Tf /tls/.current.new /tls/current || { flock -u 9; return 1; }
    printf '%s\n' "$name" > /tls/.generation.new || { flock -u 9; return 1; }
    chmod 644 /tls/.generation.new || { flock -u 9; return 1; }
    mv -f /tls/.generation.new /tls/generation || { flock -u 9; return 1; }
    # Keep old versions for rollback/debugging. Cleanup is bounded and never
    # touches the current version, even if filesystem enumeration changes.
    local old count=0
    while IFS= read -r old; do
        count=$((count + 1))
        if (( count > 3 )) && [[ "$old" != "$name" ]] && [[ "$old" =~ ^[0-9]{8}T[0-9]{6}Z-[a-f0-9]{12}$ ]]; then rm -rf "/tls/versions/$old"; fi
    done < <(printf '%s\n' /tls/versions/* | sed 's|.*/||' | LC_ALL=C sort -r)
    log "Published TLS certificate generation $name"
    flock -u 9
}

if $once; then
    publish_if_needed
else
    # Initial issuance is a Compose dependency; later outages retry every five
    # minutes without replacing the last usable certificate.
    while true; do
        if ! publish_if_needed; then log 'Issuance failed; retaining current certificate and retrying in five minutes'; fi
        sleep 300 &
        wait $!
    done
fi
