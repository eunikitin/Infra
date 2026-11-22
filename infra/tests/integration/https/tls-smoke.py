"""Check public HTTPS routing and certificate validation from Docker only."""

import json
from pathlib import Path
import socket
import ssl


root = "/run/infra-pki/trust/root_ca.crt"
trusted = ssl.create_default_context(cafile=root)
address = socket.gethostbyname("infra.lan")


def connect(host, context=trusted):
    connection = socket.create_connection((address, 443), timeout=15)
    try:
        return context.wrap_socket(connection, server_hostname=host)
    except BaseException:
        connection.close()
        raise


def request(host, path="/", tls=True):
    connection = connect(host) if tls else socket.create_connection((address, 80), timeout=15)
    with connection:
        connection.sendall(
            f"GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n".encode("ascii")
        )
        data = b""
        while b"\r\n\r\n" not in data:
            chunk = connection.recv(4096)
            assert chunk, "Server closed before response headers"
            data += chunk
            assert len(data) < 65536, "Oversized HTTP headers"
    lines = data.split(b"\r\n\r\n", 1)[0].decode("latin1").split("\r\n")
    return int(lines[0].split()[1]), {
        name.lower(): value.strip()
        for line in lines[1:] if ":" in line
        for name, value in [line.split(":", 1)]
    }


hosts = sorted({
    host
    for line in Path("/config/hosts").read_text().splitlines()
    for host in line.split("#", 1)[0].split()[1:]
})
assert len(hosts) >= 7
for host in hosts:
    with connect(host) as connection:
        assert connection.version() in ("TLSv1.2", "TLSv1.3")
        assert connection.getpeercert(), "TLS peer certificate missing"

assert request("infra.lan", "/healthz")[0] == 200
assert request("litellm.lan", "/health/readiness")[0] == 200
assert request("windmill.lan", "/api/health/status")[0] == 200
status, headers = request("dagu.lan")
assert status == 302, ("dagu.lan", status)
assert "https://" in headers["location"], ("dagu.lan", "Auth redirect lost HTTPS")
status, headers = request("infisical.lan")
assert status == 200, ("infisical.lan", status)
assert "text/html" in headers.get("content-type", ""), "Infisical page did not return HTML"
status, headers = request("infisical.lan", "/api/v1/admin/config")
assert status == 200, ("Infisical public config", status)
assert "application/json" in headers.get("content-type", ""), "Infisical config did not return JSON"
for host in ("infra.lan", "dagu.lan", "infisical.lan", "windmill.lan", "litellm.lan", "grafana.lan"):
    status, headers = request(host, "/tls-smoke?check=1", tls=False)
    assert status == 308 and headers["location"] == f"https://{host}/tls-smoke?check=1", host
assert request("grafana.lan")[0] == 503
assert request("unknown.lan", tls=False)[0] == 404

for host, context in (
    ("unknown.lan", trusted),
    ("infra.lan", ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)),
):
    try:
        with connect(host, context):
            pass
    except ssl.SSLCertVerificationError:
        pass
    else:
        raise AssertionError("Invalid hostname or unknown CA unexpectedly accepted")

print(json.dumps({"status": "passed", "certificateNames": len(hosts),
                  "checks": ["trusted-chain", "all-names", "http-redirects", "health", "auth-redirects",
                             "infisical-public-page", "infisical-public-config", "planned-service",
                             "unknown-host", "hostname-rejection", "unknown-ca-rejection"]}))
