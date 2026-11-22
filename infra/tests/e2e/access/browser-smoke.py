"""Browser acceptance from an isolated Docker network; persist sanitized evidence only.

Mount this directory at /checks and the public root CA at
/run/infra-pki/trust/root_ca.crt.
No HAR, traces, page dumps, screenshots, cookies, or request bodies are saved.
AUTHENTIK_TEST_USERNAME and AUTHENTIK_TEST_PASSWORD optionally enable login
checks for an existing, manually configured user. No users or policies are created.
Infisical setup and its local login are never submitted by this verifier.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import shutil
import socket
import ssl
import subprocess
import sys
import time
from urllib.parse import urlsplit

from playwright.sync_api import BrowserContext, Page, sync_playwright


AUTHENTIK = os.environ.get("AUTHENTIK_PUBLIC_URL", "https://authentik.lan").rstrip("/")
DAGU = os.environ.get("DAGU_PUBLIC_URL", "https://dagu.lan").rstrip("/")
INFISICAL = os.environ.get("INFISICAL_PUBLIC_URL", "https://infisical.lan").rstrip("/")
CA_CERT = Path(os.environ.get("INFRA_CA_CERT", "/run/infra-pki/trust/root_ca.crt"))
TIMEOUT = int(os.environ.get("BROWSER_SMOKE_TIMEOUT", "90"))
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
    hosts = {urlsplit(url).hostname for url in (AUTHENTIK, DAGU)}
    cookies = [cookie for cookie in context.cookies() if cookie["domain"].lstrip(".") in hosts]
    session_cookies = [cookie for cookie in cookies if any(
        marker in cookie["name"].lower()
        for marker in ("session", "authentik_proxy")
    )]
    require(all(any(cookie["domain"].lstrip(".") == host for cookie in session_cookies) for host in hosts),
            "An authenticated public service has no session cookie")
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


def skip(name: str, reason: str, *, optional: bool = False) -> None:
    CHECKS.append({"name": name, "status": "skipped", "reason": reason, "optional": optional})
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


def infisical_manual_page(context: BrowserContext) -> dict:
    """Open Infisical without an Authentik session, leaving its setup manual."""
    page = context.new_page()
    authentik_requested = False

    def permit_reads(route) -> None:
        nonlocal authentik_requested
        if urlsplit(route.request.url).hostname == urlsplit(AUTHENTIK).hostname:
            authentik_requested = True
            route.abort()
        elif route.request.method in {"GET", "HEAD", "OPTIONS"}:
            route.continue_()
        else:
            route.abort()

    # A frontend must not submit local login/signup/setup requests in this check.
    page.route("**/*", permit_reads)
    try:
        require(not context.cookies(), "Infisical public check requires a fresh anonymous browser")
        response = context.request.get(
            INFISICAL + "/api/v1/admin/config", max_redirects=0, timeout=15000
        )
        require(response.status == 200, "Public Infisical config did not return HTTP 200")
        initialized = response.json().get("config", {}).get("initialized")
        require(isinstance(initialized, bool), "Infisical setup status is missing")
        # Test the page without any cookies the public API response may set.
        context.clear_cookies()
        document = page.goto(INFISICAL + "/", wait_until="domcontentloaded")
        require(document is not None and document.status == 200,
                "Public Infisical page did not return HTTP 200")
        require("text/html" in document.headers.get("content-type", ""),
                "Public Infisical page did not return HTML")
        deadline = time.monotonic() + TIMEOUT
        while time.monotonic() < deadline:
            require(not authentik_requested, "Public Infisical page attempted to use Authentik")
            if urlsplit(page.url).hostname == urlsplit(INFISICAL).hostname:
                require(page.evaluate("window.isSecureContext"),
                        "Infisical is not a browser secure context")
                return {"initialAdminSetupPending": not initialized,
                        "localApplicationLogin": False, "readOnlyCheck": True,
                        "withoutAuthentikSession": True, "secureContext": True,
                        "pageHttpStatus": document.status, "apiHttpStatus": response.status}
            page.wait_for_timeout(400)
        raise CheckFailed("Anonymous browser did not reach the manual Infisical page")
    finally:
        page.close()


def run() -> None:
    # A caller's debugging environment must not enable Playwright payload logs.
    os.environ.pop("DEBUG", None)
    os.environ.pop("PWDEBUG", None)
    configure_container_trust()
    if not record("trusted-https-certificates", trusted_tls):
        return
    username = os.environ.get("AUTHENTIK_TEST_USERNAME", "")
    password = os.environ.get("AUTHENTIK_TEST_PASSWORD", "")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
        try:
            anonymous = browser.new_context()
            record("infisical-manual-page-read-only", lambda: infisical_manual_page(anonymous))
            for name, url in (
                ("anonymous-dagu-ui", DAGU + "/"),
                ("anonymous-dagu-health", DAGU + "/api/v1/health"),
                ("anonymous-dagu-api", DAGU + "/api/v1/dags"),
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

            require(bool(username) == bool(password),
                    "Set both AUTHENTIK_TEST_USERNAME and AUTHENTIK_TEST_PASSWORD, or neither")
            authenticated_checks = (
                "test-user-authentik-login", "test-user-dagu-no-second-login",
                "secure-session-cookies",
            )
            if not username:
                for name in authenticated_checks:
                    skip(name, "Optional manual test-user credentials are not configured", optional=True)
                return

            authenticated = browser.new_context()
            pages = []

            def test_user_login():
                pages.append(authentik_login(authenticated, {"username": username, "password": password}))

            if record("test-user-authentik-login", test_user_login):
                page = pages[0]
                record("test-user-dagu-no-second-login", lambda: dagu_browser(authenticated, page))
                record("secure-session-cookies", lambda: secure_session_cookies(authenticated))
            else:
                skip("test-user-dagu-no-second-login", "Authentik browser login failed")
                skip("secure-session-cookies", "Authentik browser login failed")
            authenticated.close()
        finally:
            browser.close()


def main() -> int:
    try:
        run()
    except Exception as error:
        # Do not print a traceback: library diagnostics may contain credentials.
        CHECKS.append({"name": "verification-run", "status": "failed", "reason": type(error).__name__})
        print("FAIL verification-run: " + type(error).__name__)
    complete = bool(CHECKS) and all(
        check["status"] == "passed" or (check["status"] == "skipped" and check.get("optional"))
        for check in CHECKS
    )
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
