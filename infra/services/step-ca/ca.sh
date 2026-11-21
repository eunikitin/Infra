#!/bin/bash
source /opt/pki/common.sh
[[ -f /ca/initialized ]] || die 'Run pki-init before starting the CA'
[[ ! -e /ca/secrets/root_ca_key ]] || die 'Root private key must not be mounted in the online CA'
exec step-ca /ca/config/ca.json --password-file /ca/secrets/ca-password
