"""Run one temporary Python preview to prove Windmill propagates CA settings.

Run inside the configured windmill-worker container. Use WINDMILL_TEST_TOKEN or
explicit --use-default-login for a fresh instance; credentials are never printed.
Only this test's preview job is canceled/cleared, and its login is logged out.
"""

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid


JOB_CODE = '''# py: 3.13
import os
import socket
import ssl

def main():
    bundle = "/run/infra-pki/trust/ca-bundle.crt"
    root = "/run/infra-pki/trust/root_ca.crt"
    expected = {"SSL_CERT_FILE": bundle, "REQUESTS_CA_BUNDLE": bundle,
                "CURL_CA_BUNDLE": bundle, "GIT_SSL_CAINFO": bundle,
                "NODE_EXTRA_CA_CERTS": root, "DENO_CERT": root,
                "DENO_TLS_CA_STORE": "system,mozilla"}
    missing = [name for name, value in expected.items() if os.environ.get(name) != value]
    assert not missing, "CA environment missing from job: " + ",".join(missing)
    context = ssl.create_default_context()
    assert context.cert_store_stats()["x509_ca"] > 50, "Public roots missing"
    def handshake(ctx, hostname):
        with socket.create_connection(("windmill.lan", 443), timeout=10) as conn:
            with ctx.wrap_socket(conn, server_hostname=hostname) as secure:
                return secure.version()
    version = handshake(context, "windmill.lan")
    try:
        handshake(context, "unknown.lan")
    except ssl.SSLCertVerificationError as error:
        assert error.verify_code == 62
    else:
        raise AssertionError("Mismatched hostname accepted")
    try:
        handshake(ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT), "windmill.lan")
    except ssl.SSLCertVerificationError:
        pass
    else:
        raise AssertionError("Empty CA trust store accepted")
    return {"runtime": "windmill-python-job", "tls": version,
            "ca_envs_forwarded": sorted(expected),
            "public_roots": context.cert_store_stats()["x509_ca"],
            "negative_checks": "passed"}
'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="https://windmill.lan")
    parser.add_argument("--workspace")
    parser.add_argument("--use-default-login", action="store_true")
    options = parser.parse_args()
    assert options.url.startswith("https://"), "HTTPS is required"
    base = options.url.rstrip("/") + "/api"
    token = os.environ.get("WINDMILL_TEST_TOKEN", "")
    logged_in = False
    job_id = None
    completed = False
    workspace = None
    cleanup_failed = False

    def api(method, path, payload=None, raw=False):
        headers = {"Accept": "application/json"}
        if token:
            headers.update({"Authorization": "Bearer " + token, "Cookie": "token=" + token})
        data = None
        if payload is not None:
            data = json.dumps(payload).encode()
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(base + path, data=data, headers=headers, method=method)
        with urllib.request.urlopen(request, timeout=20) as response:
            body = response.read().decode()
            return body if raw else json.loads(body)

    try:
        if not token:
            if not options.use_default_login:
                raise RuntimeError("Set WINDMILL_TEST_TOKEN or explicitly pass --use-default-login")
            try:
                token = api("POST", "/auth/login", {"email": "admin@windmill.dev", "password": "changeme"}, raw=True).strip().strip('"')
            except urllib.error.HTTPError as error:
                raise RuntimeError(f"Default login rejected (HTTP {error.code}); no other credentials attempted") from None
            logged_in = True
        workspaces = api("GET", "/workspaces/list")
        ids = [item["id"] for item in workspaces]
        if options.workspace:
            # A superadmin can explicitly target an existing seeded workspace
            # even when the membership-based listing is empty. The API still
            # authorizes the preview request; no membership is changed here.
            workspace = options.workspace
        else:
            if not ids:
                raise RuntimeError("No existing workspace; this check does not create one")
            workspace = "admins" if "admins" in ids else ids[0]
        prefix = "/w/" + urllib.parse.quote(workspace, safe="")
        job_id = api("POST", prefix + "/jobs/run/preview?timeout=60", {
            "content": JOB_CODE, "language": "python3", "args": {}, "lock": "",
            "path": "u/admin/infra_pki_smoke_" + uuid.uuid4().hex,
        }, raw=True).strip().strip('"')
        uuid.UUID(job_id)
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            try:
                job = api("GET", prefix + "/jobs_u/completed/get/" + job_id)
            except urllib.error.HTTPError as error:
                if error.code != 404:
                    raise
                time.sleep(1)
                continue
            completed = True
            if not job.get("success"):
                raise RuntimeError("Windmill test job failed: " + json.dumps(job.get("result"), ensure_ascii=False))
            result = job.get("result")
            assert isinstance(result, dict) and result.get("negative_checks") == "passed", result
            print(json.dumps({"job_id": job_id, "workspace": workspace, "result": result}))
            break
        else:
            raise RuntimeError("Timed out waiting for own Windmill preview job")
    finally:
        if job_id and workspace:
            prefix = "/w/" + urllib.parse.quote(workspace, safe="")
            try:
                if not completed:
                    api("POST", prefix + "/jobs_u/queue/cancel/" + job_id,
                        {"reason": "Infra PKI smoke cleanup"}, raw=True)
                    deadline = time.monotonic() + 15
                    while time.monotonic() < deadline:
                        try:
                            api("GET", prefix + "/jobs_u/completed/get/" + job_id)
                            completed = True
                            break
                        except urllib.error.HTTPError as error:
                            if error.code != 404:
                                raise
                            time.sleep(1)
                if completed:
                    api("POST", prefix + "/jobs/completed/delete/" + job_id, raw=True)
                    print("Own preview job content cleared; audit/run ID retained.")
                else:
                    cleanup_failed = True
                    print("Own job cancellation requested; cleanup still pending: " + job_id, file=sys.stderr)
            except Exception as error:
                cleanup_failed = True
                print("Own job cleanup failed: " + type(error).__name__, file=sys.stderr)
        if logged_in:
            try:
                api("POST", "/auth/logout", raw=True)
                print("Own test login revoked.")
            except Exception as error:
                cleanup_failed = True
                print("Own test logout failed: " + type(error).__name__, file=sys.stderr)
        if cleanup_failed:
            raise RuntimeError("Own test resources could not be fully cleaned")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
