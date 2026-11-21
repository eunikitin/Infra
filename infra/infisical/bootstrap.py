"""Idempotent Infisical initialization, executed inside the bootstrap container."""

import argparse
from datetime import datetime, timezone
import os
from pathlib import Path
import secrets
import sys

from client import Api, ApiError, load_json, machine_login, read_demo, save_json, verify_access


ORG_NAME = "Infra"
PROJECT_SLUG = "infra-dagu-demo"
DENIED_SLUG = "infra-denied-demo"
IDENTITY_NAME = "infra-dagu-reader"
SECRET_NAME = "INFRA_DEMO_SECRET"
CLIENT_SECRET_DESCRIPTION = "infra-dagu-demo-bootstrap"


def login_admin(api, account):
    config = api.request("GET", "/api/v1/admin/config")["config"]
    if not config.get("initialized"):
        result = api.request("POST", "/api/v1/admin/signup", {
            "email": account["email"], "password": account["password"],
            "firstName": account.get("firstName", "Infra"),
            "lastName": account.get("lastName", "Admin"), "organizationName": ORG_NAME,
        })
        api.token = result["token"]
    else:
        result = api.request("POST", "/api/v3/auth/login", {
            "email": account["email"], "password": account["password"],
        })
        api.token = result["accessToken"]
    organizations = api.request("GET", "/api/v1/organization")["organizations"]
    matches = [org for org in organizations if org["name"] == ORG_NAME]
    if len(matches) != 1:
        raise RuntimeError("Expected exactly one Infra organization owned by the configured admin")
    organization = matches[0]
    result = api.request("POST", "/api/v3/auth/select-organization", {
        "organizationId": organization["id"],
    })
    if result.get("isMfaEnabled"):
        raise RuntimeError("Admin MFA requires interactive access; machine delivery remains independent")
    api.token = result["token"]
    # Self-hosted signup is disabled after initialization as an explicit invariant.
    api.request("PATCH", "/api/v1/admin/config", {"allowSignUp": False})
    return organization


def ensure_project(api, slug, description):
    matches = [p for p in api.request("GET", "/api/v1/projects")["projects"] if p["slug"] == slug]
    if len(matches) > 1:
        raise RuntimeError("Duplicate bootstrap project slug")
    if matches:
        project = matches[0]
    else:
        project = api.request("POST", "/api/v1/projects", {
            "projectName": slug, "slug": slug, "projectDescription": description,
            "shouldCreateDefaultEnvs": True,
        })["project"]
    if "dev" not in [environment["slug"] for environment in project.get("environments", [])]:
        raise RuntimeError("Bootstrap project has no dev environment; reconcile explicitly in Infisical")
    return project


def ensure_demo_secret(api, credentials):
    try:
        return read_demo(api, credentials)
    except ApiError as error:
        if error.status != 404:
            raise
    value = secrets.token_urlsafe(32)
    api.request("POST", "/api/v4/secrets/" + SECRET_NAME, {
        "projectId": credentials["projectId"], "environment": "dev", "secretPath": "/",
        "secretValue": value, "secretComment": "Synthetic Infra delivery demo; no production credentials",
    })
    return value


def ensure_identity(api, org_id, state):
    records = api.request("GET", "/api/v1/identities", query={"orgId": org_id})["identities"]
    matches = [record["identity"] for record in records if record["identity"]["name"] == IDENTITY_NAME]
    if len(matches) > 1:
        raise RuntimeError("Duplicate bootstrap machine identity name")
    if matches:
        identity = matches[0]
        if state.get("identityId") and state["identityId"] != identity["id"]:
            raise RuntimeError("Stored machine identity does not match the existing identity")
    else:
        # Omitting role uses the v0.167.14 NoAccess organization-role default.
        identity = api.request("POST", "/api/v1/identities", {
            "name": IDENTITY_NAME, "organizationId": org_id,
            "metadata": [{"key": "managed-by", "value": "infra-dagu-demo-bootstrap"}],
        })["identity"]
    state["identityId"] = identity["id"]
    return identity


def ensure_viewer(api, project_id, identity_id):
    path = f"/api/v1/projects/{project_id}/memberships/identities/{identity_id}"
    try:
        membership = api.request("GET", path)["identityMembership"]
    except ApiError as error:
        if error.status != 404:
            raise
        api.request("POST", path, {"roles": [{"role": "viewer", "isTemporary": False}]})
        return
    roles = membership.get("roles", [])
    if len(roles) != 1 or roles[0].get("role") != "viewer" or roles[0].get("isTemporary"):
        raise RuntimeError("Existing demo identity membership is not Viewer; review its permissions manually")


def ensure_universal_auth(api, identity_id):
    path = f"/api/v1/auth/universal-auth/identities/{identity_id}"
    try:
        config = api.request("GET", path)["identityUniversalAuth"]
    except ApiError as error:
        if error.status != 404:
            raise
        config = api.request("POST", path, {
            "accessTokenTTL": 300, "accessTokenMaxTTL": 600, "accessTokenNumUsesLimit": 0,
        })["identityUniversalAuth"]
    if not config.get("clientId"):
        raise RuntimeError("Universal Auth did not return a client ID")
    return config


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state-dir", default="/state")
    parser.add_argument("--admin-file", default="/state/admin-credentials.json")
    parser.add_argument("--reconcile", action="store_true", help="Use admin API to finish a partial bootstrap")
    parser.add_argument("--rotate-demo", action="store_true", help="Explicitly replace only the synthetic demo value")
    args = parser.parse_args()
    state_dir = Path(args.state_dir)
    state_path = state_dir / "infisical-bootstrap.json"
    identity_path = state_dir / "infisical-dagu-identity.json"
    state = load_json(state_path) if state_path.exists() else {}
    url = os.environ.get("INFISICAL_URL", "http://infisical:8080")
    api = Api(url)
    api.wait_ready()

    if state.get("completed") and not args.reconcile and not args.rotate_demo:
        credentials = load_json(identity_path)
        verify_access(machine_login(url, credentials), credentials)
        print("Infisical already initialized; machine read and both access denials verified.")
        return

    account = load_json(args.admin_file)["infisical"]
    organization = login_admin(api, account)
    if state.get("organizationId") and state["organizationId"] != organization["id"]:
        raise RuntimeError("Stored organization does not match this Infisical instance")
    state.update({"schemaVersion": 1, "organizationId": organization["id"], "completed": False})
    save_json(state_path, state)
    project = ensure_project(api, PROJECT_SLUG, "Synthetic Dagu secret delivery: read-only machine identity")
    denied_project = ensure_project(api, DENIED_SLUG, "Negative authorization test: Dagu must not access this project")
    base = {
        "projectId": project["id"], "deniedProjectId": denied_project["id"],
        "environment": "dev", "secretPath": "/", "secretName": SECRET_NAME,
    }
    old_value = ensure_demo_secret(api, base)
    # A real same-named secret in the foreign project makes a 404 denial meaningful.
    ensure_demo_secret(api, {**base, "projectId": denied_project["id"]})
    identity = ensure_identity(api, organization["id"], state)
    save_json(state_path, state)
    ensure_viewer(api, project["id"], identity["id"])
    ua = ensure_universal_auth(api, identity["id"])

    existing = load_json(identity_path) if identity_path.exists() else {}
    if existing.get("identityId") == identity["id"] and existing.get("clientSecret"):
        credentials = {**existing, **base, "apiUrl": url}
    else:
        result = api.request("POST", f"/api/v1/auth/universal-auth/identities/{identity['id']}/client-secrets", {
            "description": CLIENT_SECRET_DESCRIPTION, "numUsesLimit": 0, "ttl": 0,
        })
        credentials = {
            **base, "apiUrl": url, "identityId": identity["id"], "clientId": ua["clientId"],
            "clientSecret": result["clientSecret"], "clientSecretId": result["clientSecretData"]["id"],
        }
        # Persist before further calls so retrying does not keep issuing credentials.
        save_json(identity_path, credentials)

    machine = machine_login(url, credentials)
    if verify_access(machine, credentials) != old_value:
        raise RuntimeError("Machine read differs from admin demo value")
    rotated = False
    if args.rotate_demo:
        new_value = secrets.token_urlsafe(32)
        api.request("PATCH", "/api/v4/secrets/" + SECRET_NAME, {
            "projectId": project["id"], "environment": "dev", "secretPath": "/", "secretValue": new_value,
        })
        if new_value == old_value or verify_access(machine, credentials) != new_value:
            raise RuntimeError("Demo rotation did not become visible to the read-only machine")
        rotated = True

    state.update({
        **base, "projectSlug": PROJECT_SLUG, "deniedProjectSlug": DENIED_SLUG,
        "identityId": identity["id"], "completed": True,
        "verifiedAt": datetime.now(timezone.utc).isoformat(),
        "checks": {"machineRead": True, "foreignProjectDenied": True, "writeDenied": True},
    })
    if rotated:
        state["demoRotatedAt"] = datetime.now(timezone.utc).isoformat()
    save_json(state_path, state)
    print("Infisical initialized; machine read and both access denials verified." +
          (" Synthetic demo rotated; run infisical-render before the next Dagu job." if rotated else ""))


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, ValueError, KeyError) as error:
        # Response bodies and values are never interpolated into these diagnostics.
        if isinstance(error, RuntimeError):
            print(str(error), file=sys.stderr)
        else:
            print("Infisical bootstrap failed: invalid local state or credential file", file=sys.stderr)
        sys.exit(1)
