"""Configure the local Authentik gateway through its supported API.

Run inside the Compose authentik-bootstrap container, after server and worker.
No credentials are printed or written by this script.
"""

from __future__ import annotations

import json
import os
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


MANAGER = "infra-authentik-bootstrap-v1"
MANAGED_OUTPOST = "goauthentik.io/outposts/embedded"
GROUP_NAMES = ("infra-admins", "infra-operators", "infra-viewers")
APPLICATIONS = (
    ("infra-dagu", "Dagu", "https://dagu.lan"),
    ("infra-infisical", "Infisical", "https://infisical.lan"),
)


class BootstrapError(RuntimeError):
    """An actionable failure without secret values in its message."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def origin(value: str, name: str) -> str:
    parsed = urlsplit(value)
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.netloc
        or parsed.username
        or parsed.password
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
    ):
        raise BootstrapError(f"{name} must be an HTTP(S) origin without a path")
    return value.rstrip("/")


class API:
    def __init__(self, base: str, token: str):
        self.base = base
        self.token = token
        self.opener = build_opener(ProxyHandler({}), NoRedirect())

    def request(self, method: str, path: str, body=None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Authorization": f"Bearer {self.token}", "Accept": "application/json"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        request = Request(f"{self.base}/api/v3/{path}", data=data, headers=headers, method=method)
        try:
            with self.opener.open(request, timeout=15) as response:
                result = response.read()
                return json.loads(result) if result else None
        except HTTPError as exc:
            # Response bodies and request headers may contain sensitive data.
            raise BootstrapError(f"Authentik API {method} {path.split('?')[0]}: HTTP {exc.code}") from None
        except (URLError, TimeoutError, OSError, json.JSONDecodeError):
            raise BootstrapError(f"Authentik API {method} {path.split('?')[0]} is unavailable") from None

    def list(self, path: str, **query):
        results = []
        page = 1
        while True:
            response = self.request("GET", f"{path}?{urlencode({**query, 'page': page, 'page_size': 100})}")
            results.extend(response["results"])
            if not response.get("pagination", {}).get("next"):
                return results
            page += 1

    def unique(self, path: str, *, field: str, value: str):
        matches = [item for item in self.list(path, **{field: value}) if item.get(field) == value]
        if len(matches) > 1:
            raise BootstrapError(f"Multiple objects found in {path}; resolve duplicates in the Admin UI")
        return matches[0] if matches else None


def wait_for_defaults(api: API, timeout: int):
    deadline = time.monotonic() + timeout
    last_error = "Initial Authentik objects have not been created"
    while time.monotonic() < deadline:
        try:
            admin = api.unique("core/users/", field="username", value="akadmin")
            authorization = api.unique(
                "flows/instances/", field="slug", value="default-provider-authorization-implicit-consent"
            )
            invalidation = api.unique(
                "flows/instances/", field="slug", value="default-provider-invalidation-flow"
            )
            outpost = api.unique("outposts/instances/", field="managed", value=MANAGED_OUTPOST)
            if admin and authorization and invalidation and outpost:
                if not admin.get("is_active") or not admin.get("is_superuser"):
                    raise BootstrapError("akadmin must be an active administrator before gateway configuration")
                return admin, authorization, invalidation, outpost
        except BootstrapError as exc:
            last_error = str(exc)
        time.sleep(3)
    raise BootstrapError(f"Timed out waiting for worker bootstrap/default blueprints: {last_error}")


def ensure_group(api: API, name: str, admin: dict):
    group = api.unique("core/groups/", field="name", value=name)
    if group is None:
        group = api.request(
            "POST", "core/groups/",
            {"name": name, "is_superuser": False, "attributes": {"infra_manager": MANAGER}},
        )
    elif group.get("attributes", {}).get("infra_manager") != MANAGER:
        raise BootstrapError(f"Group {name} already exists outside this bootstrap; review it before adoption")
    if group.get("is_superuser"):
        raise BootstrapError(f"Managed access group {name} unexpectedly grants Authentik superuser rights")
    if name == "infra-admins" and admin["pk"] not in group.get("users", []):
        api.request("POST", f"core/groups/{group['pk']}/add_user/", {"pk": admin["pk"]})
    return group


def ensure_application(api: API, slug: str, label: str, external_host: str, flows: tuple, admins: dict):
    authorization, invalidation = flows
    provider_name = f"Infra / {label} / forward auth"
    application = api.unique("core/applications/", field="slug", value=slug)
    provider = api.unique("providers/proxy/", field="name", value=provider_name)
    if application and application.get("meta_publisher") != MANAGER:
        raise BootstrapError(f"Application {slug} already exists outside this bootstrap")
    if provider:
        if application and application.get("provider") != provider["pk"]:
            raise BootstrapError(f"Provider for {slug} is not owned by its managed application")
        if not application and (
            provider.get("assigned_application_slug")
            or provider.get("mode") != "forward_single"
            or provider.get("external_host") != external_host
        ):
            raise BootstrapError(f"Provider for {slug} already exists with unexpected ownership/configuration")

    # Check an already exposed application's bindings before changing its mode.
    bindings = []
    expected = []
    if application:
        bindings = [
            item for item in api.list("policies/bindings/")
            if str(item.get("target")) == str(application["pk"])
        ]
        expected = [
            item for item in bindings
            if str(item.get("group")) == str(admins["pk"])
            and item.get("policy") is None and item.get("user") is None
        ]
        if len(bindings) != len(expected) or len(expected) > 1:
            raise BootstrapError(f"Unexpected policy bindings on {slug}; review them in the Admin UI")

    provider_data = {
        "name": provider_name,
        "mode": "forward_single",
        "external_host": external_host,
        "internal_host": "",
        "authorization_flow": authorization["pk"],
        "invalidation_flow": invalidation["pk"],
        "cookie_domain": "",
        "skip_path_regex": "",
        "intercept_header_auth": False,
        "basic_auth_enabled": False,
        "access_token_validity": "minutes=15",
    }
    if provider:
        provider = api.request("PATCH", f"providers/proxy/{provider['pk']}/", provider_data)
    else:
        provider = api.request("POST", "providers/proxy/", provider_data)

    application_data = {
        "name": label,
        "slug": slug,
        "provider": provider["pk"],
        "meta_launch_url": external_host,
        "meta_publisher": MANAGER,
        "meta_description": "Local browser gateway. Access is limited to infra-admins.",
        "policy_engine_mode": "any",
        "group": "Infra",
    }
    if application:
        application = api.request("PATCH", f"core/applications/{slug}/", application_data)
    else:
        application = api.request("POST", "core/applications/", application_data)

    binding_data = {
        "target": application["pk"], "group": admins["pk"],
        "enabled": True, "negate": False, "order": 0, "failure_result": False,
    }
    if expected:
        api.request("PATCH", f"policies/bindings/{expected[0]['pk']}/", binding_data)
    else:
        api.request("POST", "policies/bindings/", binding_data)
    return provider


def ensure_outpost(api: API, outpost: dict, providers: list, public_url: str):
    # Keep unrelated providers already assigned to the embedded outpost.
    provider_ids = sorted(set(outpost.get("providers", [])) | {item["pk"] for item in providers})
    configuration = dict(outpost.get("config", {}))
    configuration.update({
        # The embedded outpost uses authentik_host for browser redirects, while
        # its API/backchannel connection remains local to the Authentik server.
        # Splitting this to an internal Docker hostname breaks browser login.
        "authentik_host": public_url,
        "authentik_host_browser": public_url,
        "authentik_host_insecure": False,
        "log_level": "info",
    })
    api.request("PATCH", f"outposts/instances/{outpost['pk']}/", {
        "type": "proxy", "providers": provider_ids,
        "service_connection": None, "config": configuration,
    })


def wait_for_gateway(api: API, external_host: str, timeout: int):
    """A missing browser session must be rejected by the loaded outpost."""
    deadline = time.monotonic() + timeout
    host = urlsplit(external_host).netloc
    while time.monotonic() < deadline:
        request = Request(f"{api.base}/outpost.goauthentik.io/auth/nginx", headers={
            "Host": host, "X-Original-URL": external_host + "/",
            "X-Forwarded-Proto": urlsplit(external_host).scheme,
        })
        try:
            with api.opener.open(request, timeout=10):
                raise BootstrapError(f"Gateway unexpectedly permits an anonymous session for {host}")
        except HTTPError as exc:
            if exc.code == 401:
                return
        except (URLError, TimeoutError, OSError):
            pass
        time.sleep(2)
    raise BootstrapError(f"Embedded outpost is not ready to reject anonymous requests for {host}")


def main():
    token = os.environ.get("AUTHENTIK_BOOTSTRAP_TOKEN", "")
    if len(token) < 32:
        raise BootstrapError("AUTHENTIK_BOOTSTRAP_TOKEN must be configured with at least 32 characters")
    internal_url = origin(os.environ.get("AUTHENTIK_URL", "http://authentik:9000"), "AUTHENTIK_URL")
    public_url = origin(
        os.environ.get("PUBLIC_URL", os.environ.get("AUTHENTIK_PUBLIC_URL", "https://authentik.lan")),
        "PUBLIC_URL",
    )
    timeout = int(os.environ.get("AUTHENTIK_BOOTSTRAP_TIMEOUT", "300"))
    api = API(internal_url, token)
    admin, authorization, invalidation, outpost = wait_for_defaults(api, timeout)
    groups = {name: ensure_group(api, name, admin) for name in GROUP_NAMES}
    providers = [
        ensure_application(api, slug, label, url, (authorization, invalidation), groups["infra-admins"])
        for slug, label, url in APPLICATIONS
    ]
    ensure_outpost(api, outpost, providers, public_url)
    for _, _, url in APPLICATIONS:
        wait_for_gateway(api, url, timeout)
    print("Authentik bootstrap complete: two single-application gateways; infra-admins only; anonymous access rejected.")


if __name__ == "__main__":
    try:
        main()
    except (BootstrapError, ValueError, KeyError, TypeError) as exc:
        print(f"Authentik bootstrap failed: {exc}", file=sys.stderr)
        sys.exit(1)
