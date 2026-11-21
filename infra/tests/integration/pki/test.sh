#!/bin/bash
# Run only in a disposable container with pki-ca resolving to 127.0.0.1.
source /opt/pki/common.sh
work=$(mktemp -d /tmp/pki-tests.XXXXXX)
for directory in /ca /offline /issuer /public /tls; do
    [[ ! -e "$directory" ]] || die 'Tests require a disposable container without persistent PKI mounts'
    mkdir "$directory"
done
ca_pid=
trap '[[ -z "$ca_pid" ]] || kill "$ca_pid" 2>/dev/null || true' EXIT

log 'TEST: initialize and repeat without rotating root'
/opt/pki/init.sh > /tmp/init.log 2>&1 || { cat /tmp/init.log; exit 1; }
before=$(step certificate fingerprint /ca/certs/root_ca.crt)
/opt/pki/init.sh > /tmp/init.log 2>&1 || { cat /tmp/init.log; exit 1; }
[[ "$before" == "$(step certificate fingerprint /ca/certs/root_ca.crt)" ]] || die 'Initializer rotated root'
[[ ! -e /ca/secrets/root_ca_key ]] || die 'Root key leaked into online CA'
[[ -z "$(find /ca /offline /issuer -type f -perm /077 -print -quit)" ]] || die 'Private PKI state grants group or other permissions'
openssl x509 -inform DER -in /public/root_ca.cer -out /tmp/exported-root.crt
cmp /tmp/exported-root.crt /public/root_ca.crt

log 'TEST: refuse partial state instead of creating a new root'
mv /ca/initialized /ca/initialized.saved
if /opt/pki/init.sh > /tmp/partial.log 2>&1; then die 'Partial state incorrectly accepted'; fi
mv /ca/initialized.saved /ca/initialized
[[ "$before" == "$(step certificate fingerprint /ca/certs/root_ca.crt)" ]] || die 'Partial state changed root'

log 'TEST: start CA and issue certificate for every configured hostname'
/opt/pki/ca.sh > /tmp/ca.log 2>&1 &
ca_pid=$!
ready=false
for ((attempt=0; attempt<30; attempt++)); do
    if step ca health --ca-url https://pki-ca:9000 --root /ca/certs/root_ca.crt > /dev/null 2>&1; then ready=true; break; fi
    sleep 1
done
$ready || { cat /tmp/ca.log; die 'CA failed health check'; }
/opt/pki/certificates.sh --once
first=$(cat /tls/generation)
key_before=$(sha256sum /tls/current/privkey.pem)
read_hosts
for host in "${hosts[@]}"; do
    openssl verify -purpose sslserver -verify_hostname "$host" -CAfile /public/root_ca.crt \
        -untrusted /tls/current/fullchain.pem /tls/current/fullchain.pem > /dev/null
done
if openssl verify -purpose sslclient -CAfile /public/root_ca.crt -untrusted /tls/current/fullchain.pem /tls/current/fullchain.pem > /dev/null 2>&1; then die 'Leaf incorrectly grants client authentication'; fi

log 'TEST: normal check retains certificate; forced renewal rotates certificate and key'
/opt/pki/certificates.sh --once
[[ "$first" == "$(cat /tls/generation)" ]] || die 'Fresh certificate unnecessarily renewed'
/opt/pki/certificates.sh --once --force
[[ "$first" != "$(cat /tls/generation)" ]] || die 'Forced renewal did not publish a new generation'
[[ "$key_before" != "$(sha256sum /tls/current/privkey.pem)" ]] || die 'Forced renewal did not rotate private key'
[[ "$before" == "$(step certificate fingerprint /public/root_ca.crt)" ]] || die 'Renewal rotated root'

log 'TEST: repair interrupted generation publication without changing certificate'
generation=$(cat /tls/generation)
rm /tls/generation
/opt/pki/certificates.sh --once
[[ "$generation" == "$(cat /tls/generation)" ]] || die 'Generation repair changed certificate'

log 'TEST: recover automatically when the previous leaf is already expired'
expired_args=()
for host in "${hosts[@]}"; do expired_args+=(--san "$host"); done
step certificate create infra.lan /tmp/expired.crt /tmp/expired.key \
    --ca /ca/certs/intermediate_ca.crt --ca-key /ca/secrets/intermediate_ca_key \
    --ca-password-file /ca/secrets/ca-password --no-password --insecure \
    --not-before 2020-01-01T00:00:00Z --not-after 2020-01-02T00:00:00Z "${expired_args[@]}" >/dev/null 2>&1
cat /tmp/expired.crt /ca/certs/intermediate_ca.crt > /tls/current/fullchain.pem
cp /tmp/expired.key /tls/current/privkey.pem
/opt/pki/certificates.sh --once
[[ "$generation" != "$(cat /tls/generation)" ]] || die 'Expired certificate was not replaced'
[[ "$before" == "$(step certificate fingerprint /public/root_ca.crt)" ]] || die 'Expired leaf recovery rotated root'

log 'TEST: reject unrelated DNS, wildcard, IP, email, and URI identifiers'
for identifier in example.com unlisted.lan '*.lan' 127.0.0.1 user@example.com https://infra.lan; do
    if step ca certificate infra.lan /tmp/disallowed.crt /tmp/disallowed.key \
        --ca-url https://pki-ca:9000 --root /public/root_ca.crt \
        --provisioner infra-nginx --provisioner-password-file /issuer/provisioner-password \
        --san "$identifier" > /tmp/disallowed.log 2>&1; then
        die "Policy allowed forbidden identifier: $identifier"
    fi
done

log 'TEST: failed issuance preserves current generation'
generation=$(cat /tls/generation)
kill "$ca_pid"
wait "$ca_pid" || true
ca_pid=
if /opt/pki/certificates.sh --once --force > /tmp/failed-issuance.log 2>&1; then die 'Issuance unexpectedly succeeded without CA'; fi
[[ "$generation" == "$(cat /tls/generation)" ]] || die 'Failed issuance changed generation'
openssl verify -purpose sslserver -CAfile /public/root_ca.crt -untrusted /tls/current/fullchain.pem /tls/current/fullchain.pem > /dev/null
log 'All PKI integration tests passed'
