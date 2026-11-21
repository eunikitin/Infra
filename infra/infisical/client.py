"""Small Infisical HTTP client shared by the container-only bootstrap and renderer.

Never include response bodies, credentials, or secret values in diagnostics.
API contracts are pinned to Infisical v0.167.14; see README.md.
"""

import json
import os
from pathlib import Path
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class ApiError(RuntimeError):
    def __init__(self, status, path):
        self.status = status
        super().__init__(f"Infisical API returned HTTP {status} for {path.split('?')[0]}")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # A machine endpoint must never redirect to an IdP or forward its bearer token.
        return None


class Api:
    def __init__(self, base_url, token=None):
        parts = urlsplit(base_url)
        if parts.scheme not in ("http", "https") or not parts.hostname or parts.username:
            raise RuntimeError("Invalid Infisical API URL")
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.opener = build_opener(NoRedirect())

    def request(self, method, path, payload=None, query=None):
        url = self.base_url + path
        if query:
            url += "?" + urlencode(query)
        headers = {"Accept": "application/json", "User-Agent": "infra-infisical-bootstrap/1"}
        if self.token:
            headers["Authorization"] = "Bearer " + self.token
        body = None
        if payload is not None:
            body = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = Request(url, data=body, headers=headers, method=method)
        try:
            with self.opener.open(request, timeout=30) as response:
                raw = response.read()
                return json.loads(raw) if raw else {}
        except HTTPError as error:
            error.close()
            raise ApiError(error.code, path) from None
        except (URLError, TimeoutError):
            raise RuntimeError("Infisical API connection failed") from None

    def wait_ready(self, seconds=240):
        deadline = time.monotonic() + seconds
        while True:
            try:
                status = self.request("GET", "/api/status")
                if status.get("message") == "Ok" and status.get("redisConfigured") is True:
                    return
            except RuntimeError:
                pass
            if time.monotonic() >= deadline:
                raise RuntimeError("Infisical readiness deadline exceeded")
            time.sleep(2)


def load_json(path):
    with Path(path).open(encoding="utf-8-sig") as source:
        return json.load(source)


def atomic_write(path, content, mode=0o600):
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(prefix="." + target.name + ".", dir=target.parent)
    try:
        os.fchmod(handle, mode)
        with os.fdopen(handle, "wb") as destination:
            destination.write(content)
            destination.flush()
            os.fsync(destination.fileno())
        os.replace(temporary, target)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def save_json(path, value):
    atomic_write(path, (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))


def machine_login(base_url, credentials):
    api = Api(base_url)
    result = api.request("POST", "/api/v1/auth/universal-auth/login", {
        "clientId": credentials["clientId"],
        "clientSecret": credentials["clientSecret"],
    })
    if not result.get("accessToken"):
        raise RuntimeError("Universal Auth did not return an access token")
    api.token = result["accessToken"]
    return api


def secret_query(credentials, project_id=None):
    return {
        "projectId": project_id or credentials["projectId"],
        "environment": credentials["environment"],
        "secretPath": credentials["secretPath"],
    }


def read_demo(api, credentials):
    result = api.request("GET", "/api/v4/secrets/" + credentials["secretName"],
                         query=secret_query(credentials))
    secret = result.get("secret", {})
    value = secret.get("secretValue")
    if secret.get("secretValueHidden") or not isinstance(value, str) or not value:
        raise RuntimeError("Demo secret is missing or its value is hidden")
    return value


def verify_access(api, credentials):
    """Require successful read, foreign-project denial, and same-project write denial."""
    value = read_demo(api, credentials)
    try:
        api.request("GET", "/api/v4/secrets/" + credentials["secretName"],
                    query=secret_query(credentials, credentials["deniedProjectId"]))
    except ApiError as error:
        # An expired/invalid identity (401) is not evidence of a project access boundary.
        if error.status not in (403, 404):
            raise
    else:
        raise RuntimeError("Machine identity unexpectedly read the foreign project")
    try:
        # Using the existing value avoids corrupting the demo if permissions drifted.
        api.request("PATCH", "/api/v4/secrets/" + credentials["secretName"], {
            **secret_query(credentials), "secretValue": value,
        })
    except ApiError as error:
        if error.status != 403:
            raise
    else:
        raise RuntimeError("Machine identity unexpectedly has write permission")
    return value
