#!/bin/bash
source /opt/pki/common.sh

work=$(mktemp -d /tmp/pki-init.XXXXXX)
trap 'rm -rf "$work"' EXIT
read_hosts
[[ -s /config/server.tpl ]] || die 'Required certificate template missing: /config/server.tpl'
for directory in /ca /offline /issuer /public; do
    [[ -d "$directory" ]] || die "Required persistent mount missing: $directory"
done
exec 9>/ca/.init.lock
flock -n 9 || die 'Another initializer is running'

if [[ ! -f /ca/initialized ]]; then
    # Failure during bootstrap is intentionally visible. Never replace a root
    # because a configuration file, password, or initialization marker is lost.
    for directory in /ca /offline /issuer /public; do
        [[ -z "$(find "$directory" -mindepth 1 -maxdepth 1 ! -name .init.lock -print -quit)" ]] || die "Incomplete PKI state in $directory; restore a consistent backup. Refusing to create another root."
    done
    mkdir -p "$work/offline" "$work/ca/secrets" "$work/issuer"
    step crypto rand 64 --format hex > "$work/offline/root-password"
    step crypto rand 64 --format hex > "$work/ca/secrets/ca-password"
    step crypto rand 64 --format hex > "$work/issuer/provisioner-password"
    step certificate create 'Infra Local Root CA' "$work/offline/root_ca.crt" "$work/offline/root_ca_key" \
        --profile root-ca --kty EC --curve P-384 --not-after 87600h \
        --password-file "$work/offline/root-password"
    STEPPATH="$work/ca" step ca init --deployment-type standalone \
        --name 'Infra Local CA' --dns pki-ca --address :9000 \
        --provisioner infra-nginx --with-ca-url https://pki-ca:9000 \
        --root "$work/offline/root_ca.crt" --key "$work/offline/root_ca_key" \
        --key-password-file "$work/offline/root-password" \
        --password-file "$work/ca/secrets/ca-password" \
        --provisioner-password-file "$work/issuer/provisioner-password"
    # step records staging paths. Only the intermediate key enters /ca.
    cp "$work/offline/root_ca.crt" "$work/ca/certs/root_ca.crt"
    jq '.root = "/ca/certs/root_ca.crt" |
        .crt = "/ca/certs/intermediate_ca.crt" |
        .key = "/ca/secrets/intermediate_ca_key" |
        .db.dataSource = "/ca/db"' "$work/ca/config/ca.json" > "$work/ca/config/ca.json.new"
    mv "$work/ca/config/ca.json.new" "$work/ca/config/ca.json"
    # Generated defaults can reference a staging directory; clients receive
    # explicit --ca-url and --root arguments instead.
    rm -f "$work/ca/config/defaults.json"
    [[ ! -e "$work/ca/secrets/root_ca_key" ]] || die 'Root key unexpectedly copied into online CA state'
    # New state is copied under umask 077. Do not preserve ownership or
    # timestamps: Windows bind mounts do not implement those POSIX metadata.
    cp -R "$work/ca/." /ca/
    cp -R "$work/offline/." /offline/
    cp -R "$work/issuer/." /issuer/
    printf '1\n' > /ca/initialized
    log 'Created root CA and online intermediate; root private key is confined to the offline mount'
fi

for file in /ca/config/ca.json /ca/certs/root_ca.crt /ca/certs/intermediate_ca.crt /ca/secrets/intermediate_ca_key /ca/secrets/ca-password /offline/root_ca.crt /offline/root_ca_key /offline/root-password /issuer/provisioner-password; do
    [[ -s "$file" ]] || die "Incomplete PKI state: $file; restore a consistent backup"
done
[[ ! -e /ca/secrets/root_ca_key ]] || die 'Root private key must not exist in the online CA mount'
cmp -s /offline/root_ca.crt /ca/certs/root_ca.crt || die 'Offline and online root certificates differ'
openssl pkey -in /offline/root_ca_key -passin file:/offline/root-password -pubout -out "$work/root.pub" 2>/dev/null
openssl x509 -in /offline/root_ca.crt -pubkey -noout > "$work/root-cert.pub"
cmp -s "$work/root.pub" "$work/root-cert.pub" || die 'Root certificate and private key differ'
openssl verify -CAfile /ca/certs/root_ca.crt /ca/certs/intermediate_ca.crt >/dev/null
openssl pkey -in /ca/secrets/intermediate_ca_key -passin file:/ca/secrets/ca-password -pubout -out "$work/intermediate.pub" 2>/dev/null
openssl x509 -in /ca/certs/intermediate_ca.crt -pubkey -noout > "$work/intermediate-cert.pub"
cmp -s "$work/intermediate.pub" "$work/intermediate-cert.pub" || die 'Intermediate certificate and private key differ'

# Authority policy applies to every issuance path, including possession of the
# JWK password. No remote admin, ACME, SSH, wildcard, IP, email, or URI issuance.
atomic_copy /config/server.tpl /ca/config/server.tpl 600
jq --slurpfile names "$work/hosts.json" '
    .authority.provisioners |= map(select(.name == "infra-nginx" and .type == "JWK")) |
    if (.authority.provisioners | length) != 1 then error("Expected exactly one infra-nginx JWK provisioner") else . end |
    .authority.enableAdmin = false |
    .authority.claims = {minTLSCertDuration:"5m",maxTLSCertDuration:"720h",defaultTLSCertDuration:"720h",disableRenewal:true} |
    .authority.provisioners[0].claims = {minTLSCertDuration:"5m",maxTLSCertDuration:"720h",defaultTLSCertDuration:"720h",disableRenewal:true} |
    .authority.provisioners[0].options.x509.templateFile = "/ca/config/server.tpl" |
    .authority.policy = {x509:{allow:{dns:$names[0]},allowWildcardNames:false}}' \
    /ca/config/ca.json > "$work/ca.json"
atomic_copy "$work/ca.json" /ca/config/ca.json 600
atomic_copy "$work/hosts.json" /ca/config/allowed-hosts.json 600

atomic_copy /ca/certs/root_ca.crt /public/root_ca.crt
step certificate format /ca/certs/root_ca.crt --out "$work/root_ca.cer"
atomic_copy "$work/root_ca.cer" /public/root_ca.cer
cat /etc/ssl/certs/ca-certificates.crt /ca/certs/root_ca.crt > "$work/ca-bundle.crt"
atomic_copy "$work/ca-bundle.crt" /public/ca-bundle.crt
step certificate fingerprint /ca/certs/root_ca.crt > "$work/root_ca.sha256"
atomic_copy "$work/root_ca.sha256" /public/root_ca.sha256
log 'PKI initialized; exported root_ca.crt, root_ca.cer, ca-bundle.crt, and root_ca.sha256'
