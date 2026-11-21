"""Browser acceptance from an isolated Docker network; persist sanitized evidence only.

Mount bootstrap credentials read-only at /state, this directory at /checks,
and the public root CA at /run/infra-pki/trust/root_ca.crt.
No HAR, traces, page dumps, screenshots, cookies, or request bodies are saved.
AUTHENTIK_BOOTSTRAP_TOKEN enables temporary unprivileged-user negative tests.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import ssl
import subprocess
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPSHandler, ProxyHandler, Request, build_opener

from playwright.sync_api import BrowserContext, Page, sync_playwright


AUTHENTIK = os.environ.get("AUTHENTIK_PUBLIC_URL", "https://authentik.lan").rstrip("/")
DAGU = os.environ.get("DAGU_PUBLIC_URL", "https://dagu.lan").rstrip("/")
INFISICAL = os.environ.get("INFISICAL_PUBLIC_URL", "https://infisical.lan").rstrip("/")
CA_CERT = Path(os.environ.get("INFRA_CA_CERT", "/run/infra-pki/trust/root_ca.crt"))
TIMEOUT = int(os.environ.get("BROWSER_SMOKE_TIMEOUT", "90"))
PROJECT_NAME = os.environ.get("INFISICAL_DEMO_PROJECT", "infra-dagu-demo")
EVIDENCE_FILE = Path(os.environ.get("BROWSER_SMOKE_EVIDENCE", "/evidence/browser-summary.json"))
CHECKS: list[dict] = []


class CheckFailed(RuntimeError):
    """Only use constant, nonsensitive diagnostic messages."""


def require(condition: bool, message: str) -> None:
    if not condition:
        raise CheckFailed(message)


def tls_context() -> ssl.SSLContext:
    context = ssl.create_default_context()
    context.load_verify_locations(cafile=str(CA_CERT))
    return context


def configure_container_trust() -> None:
    """Trust the mounted public CA inside this disposable verifier only."""
    require(CA_CERT.is_file(), "Public infrastructure root CA is not mounted")
    # Playwright API requests use Node TLS; the browser uses its NSS store.
    # Set this before sync_playwright starts its Node driver.
    os.environ["NODE_EXTRA_CA_CERTS"] = str(CA_CERT)
    shutil.copyfile(CA_CERT, "/usr/local/share/ca-certificates/infra-root-ca.crt")
    subprocess.run(["update-ca-certificates"], check=True, capture_output=True)
    database = Path.home() / ".pki" / "nssdb"
    database.mkdir(parents=True, exist_ok=True)
    database_url = "sql:" + str(database)
    if not (database / "cert9.db").exists():
        subprocess.run(["certutil", "-N", "-d", database_url, "--empty-password"],
                       check=True, capture_output=True)
    subprocess.run(["certutil", "-A", "-d", database_url, "-n", "Infra Local Root CA",
                    "-t", "C,,", "-i", str(CA_CERT)], check=True, capture_output=True)


def trusted_tls() -> dict:
    context = tls_context()
    for url in (AUTHENTIK, DAGU, INFISICAL):
        address = urlsplit(url)
        require(address.scheme == "https" and bool(address.hostname),
                "Browser acceptance requires HTTPS public URLs")
        with socket.create_connection((address.hostname, address.port or 443), timeout=15) as connection:
            with context.wrap_socket(connection, server_hostname=address.hostname):
                pass
    return {"verifiedPublicServices": 3, "certificateVerification": True}


def secure_session_cookies(context: BrowserContext) -> dict:
    hosts = {urlsplit(url).hostname for url in (AUTHENTIK, DAGU, INFISICAL)}
    # Collect every path: Infisical's refresh cookie is scoped to /api.
    cookies = [cookie for cookie in context.cookies() if cookie["domain"].lstrip(".") in hosts]
    session_cookies = [cookie for cookie in cookies if any(
        marker in cookie["name"].lower()
        for marker in ("session", "authentik_proxy", "refreshtoken", "accesstoken")
    ) or cookie["name"] == "jid"]
    require(all(any(cookie["domain"].lstrip(".") == host for cookie in session_cookies) for host in hosts),
            "An authenticated public service has no session cookie")
    require(any(cookie["name"] == "jid" and cookie["domain"].lstrip(".") == urlsplit(INFISICAL).hostname
                for cookie in session_cookies), "Infisical refresh cookie was not observed")
    require(all(cookie["secure"] for cookie in session_cookies),
            "An authenticated session cookie is missing Secure")
    return {"secureSessionCookies": len(session_cookies)}


def record(name: str, action) -> bool:
    try:
        detail = action()
        CHECKS.append({"name": name, "status": "passed", **(detail or {})})
        print(f"PASS {name}")
        return True
    except Exception as error:
        # Playwright exception text may include fill values and request headers.
        # Never serialize it; CheckFailed messages are fixed strings in this file.
        detail = str(error) if isinstance(error, CheckFailed) else type(error).__name__
        CHECKS.append({"name": name, "status": "failed", "reason": detail})
        print(f"FAIL {name}: {detail}")
        return False


def skip(name: str, reason: str) -> None:
    CHECKS.append({"name": name, "status": "skipped", "reason": reason})
    print(f"SKIP {name}: {reason}")


def first_visible(page: Page, selectors: list[str]):
    for selector in selectors:
        for item in page.locator(selector).all():
            if item.is_visible():
                return item
    return None


def click_submit(page: Page) -> bool:
    candidate = first_visible(page, ["button[type=submit]", "input[type=submit]"])
    if candidate:
        candidate.click()
        return True
    buttons = page.get_by_role("button", name=re.compile(r"^(continue|log in|login|sign in|next)$", re.I))
    for button in buttons.all():
        if button.is_visible() and button.is_enabled():
            button.click()
            return True
    return False


def whoami(context: BrowserContext, expected_username: str) -> bool:
    response = context.request.get(
        AUTHENTIK + "/api/v3/core/users/me/", max_redirects=0, timeout=10000
    )
    if response.status != 200:
        return False
    try:
        body = response.json()
    except Exception:
        return False
    return body.get("user", body).get("username") == expected_username


def authentik_login(context: BrowserContext, account: dict) -> Page:
    page = context.new_page()
    page.goto(
        AUTHENTIK + "/if/flow/default-authentication-flow/?next=%2Fif%2Fuser%2F",
        wait_until="domcontentloaded",
    )
    deadline = time.monotonic() + TIMEOUT
    submitted_username = False
    submitted_password = False
    while time.monotonic() < deadline:
        if whoami(context, account["username"]):
            return page
        # Authentik also renders a top-level autofill proxy form. Its password
        # input can satisfy is_visible() while the identification stage is still
        # active; filling it must not mark the actual password stage submitted.
        # Playwright CSS locators pierce the stage components' shadow roots.
        username = first_visible(page, [
            "ak-stage-identification input[name=uidField]",
            "ak-stage-identification input[name=uid]",
            "ak-stage-identification input[autocomplete=username]",
            "ak-stage-identification input[type=email]",
        ])
        password = first_visible(page, ["ak-stage-password input[type=password]"])
        if username and not submitted_username:
            username.fill(account["username"])
        if password and not submitted_password:
            password.fill(account["password"])
            require(click_submit(page), "Authentik password submit control missing")
            submitted_username = submitted_username or username is not None
            submitted_password = True
        elif username and not submitted_username:
            require(click_submit(page), "Authentik identification submit control missing")
            submitted_username = True
        page.wait_for_timeout(400)
    raise CheckFailed("Authentik browser login did not establish the expected user session")


def gateway_denied(context: BrowserContext, url: str, headers: dict | None = None) -> dict:
    response = context.request.get(
        url, headers=headers, max_redirects=0, fail_on_status_code=False, timeout=20000
    )
    require(response.status in {301, 302, 303, 307, 308, 401, 403},
            "Gateway returned an unexpected status for an unauthorized request")
    if response.status in {301, 302, 303, 307, 308}:
        location = response.headers.get("location", "")
        parsed = urlsplit(location)
        require(
            (not parsed.netloc and location.startswith("/outpost.goauthentik.io/"))
            or parsed.hostname == urlsplit(AUTHENTIK).hostname
            or (parsed.hostname == urlsplit(url).hostname
                and parsed.path.startswith("/outpost.goauthentik.io/")),
            "Unauthorized redirect does not lead to the configured gateway",
        )
    return {"httpStatus": response.status}


def nginx_wrong_host(context: BrowserContext, host: str) -> dict:
    response = context.request.get(
        "http://nginx/", headers={"Host": host}, max_redirects=0, timeout=15000
    )
    require(response.status == 404, "Unknown or IP Host did not reach the rejecting nginx vhost")
    return {"httpStatus": response.status}


def isolated_backend(name: str, port: int) -> dict:
    try:
        addresses = socket.getaddrinfo(name, port, type=socket.SOCK_STREAM)
    except socket.gaierror:
        return {"backendReachable": False}
    for family, socktype, protocol, _, address in addresses:
        with socket.socket(family, socktype, protocol) as connection:
            connection.settimeout(3)
            if connection.connect_ex(address) == 0:
                raise CheckFailed("Verification network can reach an unprotected backend")
    return {"backendReachable": False}


def dagu_browser(context: BrowserContext, page: Page) -> dict:
    page.goto(DAGU + "/", wait_until="domcontentloaded")
    deadline = time.monotonic() + TIMEOUT
    while time.monotonic() < deadline:
        if urlsplit(page.url).hostname == urlsplit(DAGU).hostname:
            text = page.locator("body").inner_text()
            if re.search(r"\b(Dagu|DAGs|Workflows)\b", text, re.I):
                break
        page.wait_for_timeout(400)
    else:
        raise CheckFailed("Authenticated browser did not reach the Dagu UI")
    require(first_visible(page, ["input[type=password]"]) is None,
            "Dagu unexpectedly presents a second password login")
    response = context.request.get(DAGU + "/api/v1/health", max_redirects=0, timeout=15000)
    require(response.status == 200, "Authenticated Dagu health did not return HTTP 200")
    payload = response.json()
    require(payload.get("status") == "healthy", "Dagu health status is not healthy")
    require(str(payload.get("version", "")).lstrip("v").startswith("2.27.0"),
            "Dagu health reported an unexpected version")
    return {"secondApplicationLogin": False, "httpStatus": response.status}


def infisical_browser(context: BrowserContext, page: Page, account: dict) -> dict:
    authenticated_responses: set[str] = set()

    def remember_authenticated_response(response) -> None:
        address = urlsplit(response.url)
        if address.hostname == urlsplit(INFISICAL).hostname and response.status == 200:
            if address.path in {"/api/v3/auth/login", "/api/v3/auth/select-organization", "/api/v1/user"}:
                authenticated_responses.add(address.path)

    page.on("response", remember_authenticated_response)
    page.goto(INFISICAL + "/", wait_until="domcontentloaded")
    deadline = time.monotonic() + TIMEOUT
    submitted = False
    while time.monotonic() < deadline:
        if urlsplit(page.url).hostname != urlsplit(INFISICAL).hostname:
            page.wait_for_timeout(400)
            continue
        project = page.get_by_text(PROJECT_NAME, exact=True)
        if any(item.is_visible() for item in project.all()):
            require(submitted, "Infisical project appeared without testing its local login")
            require(page.evaluate("window.isSecureContext"), "Infisical is not a browser secure context")
            page.remove_listener("response", remember_authenticated_response)
            return {
                "localApplicationLogin": True,
                "projectListVisible": True,
                "initialAdminSetupPending": False,
                "secureContext": True,
            }
        if submitted and urlsplit(page.url).path == "/admin/setup" and {
            "/api/v3/auth/login", "/api/v3/auth/select-organization", "/api/v1/user",
        }.issubset(authenticated_responses):
            # A freshly bootstrapped server may still show its admin setup
            # wizard after a successful local login. Prove authentication using
            # statuses only, and leave configuration/MFA choices to the operator.
            require(page.evaluate("window.isSecureContext"), "Infisical is not a browser secure context")
            page.remove_listener("response", remember_authenticated_response)
            return {
                "localApplicationLogin": True,
                "projectListVisible": False,
                "initialAdminSetupPending": True,
                "secureContext": True,
            }
        email = first_visible(page, ["input[type=email]", "input[name=email]"])
        password = first_visible(page, ["input[type=password]"])
        if email and password and not submitted:
            email.fill(account["email"])
            password.fill(account["password"])
            require(click_submit(page), "Infisical local login submit control missing")
            submitted = True
        elif submitted:
            # A single organization may be selected automatically; otherwise choose
            # the known bootstrap organization, without opening project secrets.
            choices = page.get_by_text("Infra", exact=True)
            for choice in choices.all():
                if choice.is_visible() and "/login" in urlsplit(page.url).path:
                    choice.click()
                    break
        page.wait_for_timeout(400)
    page.remove_listener("response", remember_authenticated_response)
    raise CheckFailed("Infisical browser login did not establish an authenticated application page")


class AuthentikAPI:
    def __init__(self, token: str):
        self.token = token
        self.opener = build_opener(ProxyHandler({}), HTTPSHandler(context=tls_context()))

    def request(self, method: str, path: str, body=None):
        payload = json.dumps(body).encode("utf-8") if body is not None else None
        request = Request(
            AUTHENTIK + "/api/v3/" + path,
            data=payload,
            method=method,
            headers={"Authorization": "Bearer " + self.token, "Content-Type": "application/json"},
        )
        try:
            with self.opener.open(request, timeout=20) as response:
                content = response.read()
                return json.loads(content) if content else None
        except HTTPError as error:
            raise CheckFailed(f"Temporary-user API returned HTTP {error.code}") from None
        except (URLError, OSError, ValueError):
            raise CheckFailed("Temporary-user API request failed") from None


def denied_user_checks(browser) -> None:
    token = os.environ.get("AUTHENTIK_BOOTSTRAP_TOKEN", "")
    if not token:
        for name in ("denied-user-login", "denied-user-dagu", "denied-user-infisical"):
            skip(name, "AUTHENTIK_BOOTSTRAP_TOKEN is not configured")
        return
    api = AuthentikAPI(token)
    temporary_id = None
    context = None
    try:
        account = {
            "username": "infra-browser-denied-" + secrets.token_hex(8),
            "password": secrets.token_urlsafe(40),
        }
        user = api.request("POST", "core/users/", {
            "username": account["username"], "name": "Temporary gateway acceptance user",
            "email": account["username"] + "@infra.invalid", "is_active": True,
            "groups": [], "path": "users", "type": "internal",
        })
        temporary_id = user["pk"]
        require(not user.get("is_superuser") and not user.get("groups"),
                "Temporary negative-test user unexpectedly has privileged membership")
        api.request("POST", f"core/users/{temporary_id}/set_password/", {"password": account["password"]})
        context = browser.new_context()
        if not record("denied-user-login", lambda: authentik_login(context, account) and None):
            skip("denied-user-dagu", "Negative-test browser login failed")
            skip("denied-user-infisical", "Negative-test browser login failed")
            return
        record("denied-user-dagu", lambda: denied_browser(context, DAGU))
        record("denied-user-infisical", lambda: denied_browser(context, INFISICAL))
    finally:
        if context:
            context.close()
        if temporary_id is not None:
            record("temporary-user-cleanup", lambda: api.request("DELETE", f"core/users/{temporary_id}/"))


def denied_browser(context: BrowserContext, destination: str) -> dict:
    page = context.new_page()
    try:
        page.goto(destination + "/", wait_until="domcontentloaded")
        deadline = time.monotonic() + TIMEOUT
        while time.monotonic() < deadline:
            text = page.locator("body").inner_text()
            if re.search(
                r"(access denied|permission denied|request (?:has been|was) denied|"
                r"not (?:been )?authorized|not allowed|no permission|"
                r"(?:do not|don't) have permission|access_denied|permission_denied|^forbidden$)",
                text.strip(), re.I,
            ):
                # An Infisical login page alone is not a policy denial.
                require(first_visible(page, ["input[type=password]"]) is None,
                        "Unauthorized user reached an application password form")
                return {"policyDenied": True}
            if urlsplit(page.url).hostname == urlsplit(destination).hostname:
                require(first_visible(page, ["input[type=password]"]) is None,
                        "Unauthorized user reached the application login")
                require(not any(item.is_visible() for item in page.get_by_text(PROJECT_NAME, exact=True).all()),
                        "Unauthorized user reached Infisical projects")
            page.wait_for_timeout(400)
        raise CheckFailed("Authenticated unprivileged user did not receive an explicit gateway denial")
    finally:
        page.close()


def run() -> None:
    # A caller's debugging environment must not enable Playwright payload logs.
    os.environ.pop("DEBUG", None)
    os.environ.pop("PWDEBUG", None)
    configure_container_trust()
    if not record("trusted-https-certificates", trusted_tls):
        return
    account = json.loads(Path("/state/admin-credentials.json").read_text(encoding="utf-8"))
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
        try:
            anonymous = browser.new_context()
            for name, url in (
                ("anonymous-dagu-ui", DAGU + "/"),
                ("anonymous-dagu-health", DAGU + "/api/v1/health"),
                ("anonymous-dagu-api", DAGU + "/api/v1/dags"),
                ("anonymous-infisical", INFISICAL + "/"),
                ("anonymous-infisical-api", INFISICAL + "/api/v1/admin/config"),
            ):
                record(name, lambda url=url: gateway_denied(anonymous, url))
            record("spoofed-dagu-identity", lambda: gateway_denied(
                anonymous, DAGU + "/api/v1/health", {
                    "X-authentik-username": "akadmin", "X-authentik-groups": "infra-admins",
                    "X-Forwarded-User": "akadmin", "Authorization": "Bearer deliberately-invalid",
                },
            ))
            record("unknown-host", lambda: nginx_wrong_host(anonymous, "infra-unknown.invalid"))
            record("ip-host", lambda: nginx_wrong_host(anonymous, "127.0.0.1"))
            record("dagu-backend-isolation", lambda: isolated_backend("dagu", 8080))
            record("infisical-backend-isolation", lambda: isolated_backend("infisical", 8080))
            anonymous.close()

            admin = browser.new_context()
            pages = []

            def admin_login():
                pages.append(authentik_login(admin, account["authentik"]))

            if record("admin-authentik-login", admin_login):
                page = pages[0]
                record("admin-dagu-no-second-login", lambda: dagu_browser(admin, page))
                record("admin-infisical-local-login", lambda: infisical_browser(admin, page, account["infisical"]))
                record("secure-session-cookies", lambda: secure_session_cookies(admin))
            else:
                skip("admin-dagu-no-second-login", "Authentik browser login failed")
                skip("admin-infisical-local-login", "Authentik browser login failed")
            admin.close()
            record("unprivileged-user-scenario", lambda: denied_user_checks(browser))
        finally:
            browser.close()


def main() -> int:
    try:
        run()
    except Exception as error:
        # Do not print a traceback: library diagnostics may contain credentials.
        CHECKS.append({"name": "verification-run", "status": "failed", "reason": type(error).__name__})
        print("FAIL verification-run: " + type(error).__name__)
    complete = bool(CHECKS) and all(check["status"] == "passed" for check in CHECKS)
    failed = any(check["status"] == "failed" for check in CHECKS)
    summary = {
        "schemaVersion": 1,
        "checkedAt": datetime.now(timezone.utc).isoformat(),
        "complete": complete,
        "status": "failed" if failed else "passed" if complete else "incomplete",
        "checks": CHECKS,
        "evidencePolicy": "Sanitized summary only; no credentials, tokens, cookies, traces, or page captures",
    }
    EVIDENCE_FILE.parent.mkdir(parents=True, exist_ok=True)
    EVIDENCE_FILE.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Browser acceptance: " + summary["status"])
    return 1 if failed else 0 if complete else 2


if __name__ == "__main__":
    sys.exit(main())
