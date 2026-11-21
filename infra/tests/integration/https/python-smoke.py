"""Verify the process CA environment without bypassing TLS or needing app auth."""

import importlib.util
import json
import socket
import ssl
import sys


host = sys.argv[1]
port = int(sys.argv[2]) if len(sys.argv) > 2 else 443
context = ssl.create_default_context()
assert context.verify_mode == ssl.CERT_REQUIRED and context.check_hostname
assert context.cert_store_stats()["x509_ca"] > 50, "Public CA roots missing"


def handshake(ctx, name):
    with socket.create_connection((host, port), timeout=10) as connection:
        with ctx.wrap_socket(connection, server_hostname=name) as secure:
            return secure.version()


version = handshake(context, host)
try:
    handshake(context, "unknown.lan")
except ssl.SSLCertVerificationError as error:
    assert error.verify_code == 62, error  # X509_V_ERR_HOSTNAME_MISMATCH
else:
    raise AssertionError("Mismatched hostname unexpectedly accepted")

try:
    handshake(ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT), host)
except ssl.SSLCertVerificationError:
    pass
else:
    raise AssertionError("Empty trust store unexpectedly accepted the local CA")

# Check installed Python HTTP clients using their default trust configuration.
# HTTP status is deliberately ignored: these URLs may require authentication.
clients = []
url = f"https://{host}:{port}/"
if importlib.util.find_spec("requests"):
    import requests

    response = requests.get(url, timeout=10, allow_redirects=False)
    clients.append({"requests": response.status_code})
if importlib.util.find_spec("httpx"):
    import httpx

    with httpx.Client(timeout=10, follow_redirects=False) as client:
        response = client.get(url)
    clients.append({"httpx": response.status_code})

print(json.dumps({"host": host, "runtime": "python", "tls": version,
                  "public_roots": context.cert_store_stats()["x509_ca"],
                  "clients": clients, "negative_checks": "passed"}))
