"""Offline regression checks; these tests start no infrastructure services."""

import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError

import bootstrap
import client
import render


DEMO_CREDENTIALS = {
    "clientId": "synthetic-client", "clientSecret": "synthetic-client-secret",
    "identityId": "synthetic-identity", "projectId": "allowed-project",
    "deniedProjectId": "foreign-project", "environment": "dev", "secretPath": "/",
    "secretName": "INFRA_DEMO_SECRET",
}


class AccessChecks(unittest.TestCase):
    def test_success_requires_read_foreign_denial_and_write_denial(self):
        api = Mock()
        api.request.side_effect = [
            {"secret": {"secretValue": "synthetic-value"}},
            client.ApiError(403, "/api/v4/secrets/INFRA_DEMO_SECRET"),
            client.ApiError(403, "/api/v4/secrets/INFRA_DEMO_SECRET"),
        ]
        self.assertEqual(client.verify_access(api, DEMO_CREDENTIALS), "synthetic-value")
        self.assertEqual(api.request.call_args_list[1].kwargs["query"]["projectId"], "foreign-project")

    def test_expired_token_is_not_a_successful_foreign_project_denial(self):
        api = Mock()
        api.request.side_effect = [
            {"secret": {"secretValue": "synthetic-value"}},
            client.ApiError(401, "/api/v4/secrets/INFRA_DEMO_SECRET"),
        ]
        with self.assertRaises(client.ApiError):
            client.verify_access(api, DEMO_CREDENTIALS)

    def test_unexpected_write_permission_fails_acceptance(self):
        api = Mock()
        api.request.side_effect = [
            {"secret": {"secretValue": "synthetic-value"}},
            client.ApiError(403, "/api/v4/secrets/INFRA_DEMO_SECRET"), {},
        ]
        with self.assertRaisesRegex(RuntimeError, "write permission"):
            client.verify_access(api, DEMO_CREDENTIALS)

    def test_api_errors_do_not_reveal_response_or_credentials(self):
        api = client.Api("http://infisical:8080", token="synthetic-bearer")
        api.opener = Mock()
        api.opener.open.side_effect = HTTPError(
            "http://infisical:8080/api/test", 403, "error", {}, io.BytesIO(b"LEAKED_RESPONSE_SECRET")
        )
        with self.assertRaises(client.ApiError) as caught:
            api.request("POST", "/api/test", {"password": "synthetic-password"})
        self.assertNotIn("LEAKED_RESPONSE_SECRET", str(caught.exception))
        self.assertNotIn("synthetic-password", str(caught.exception))
        self.assertNotIn("synthetic-bearer", str(caught.exception))

    def test_machine_redirect_is_never_followed(self):
        self.assertIsNone(client.NoRedirect().redirect_request(None, None, 302, "", {}, "http://idp/"))


class LifecycleChecks(unittest.TestCase):
    def test_completed_bootstrap_does_not_read_admin_password_or_login(self):
        state = {"completed": True}

        def local_json(path):
            if Path(path).name == "infisical-bootstrap.json":
                return state
            if Path(path).name == "infisical-dagu-identity.json":
                return DEMO_CREDENTIALS
            raise AssertionError("Completed bootstrap unexpectedly read admin credentials")

        with patch("sys.argv", ["bootstrap.py"]), patch.object(bootstrap.Path, "exists", return_value=True), \
             patch.object(bootstrap, "load_json", side_effect=local_json), \
             patch.object(bootstrap, "Api"), patch.object(bootstrap, "machine_login"), \
             patch.object(bootstrap, "verify_access"), patch.object(bootstrap, "login_admin") as login, \
             patch("sys.stdout", new_callable=io.StringIO):
            bootstrap.main()
            login.assert_not_called()

    def test_render_does_not_replace_last_good_file_when_vault_read_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "demo-secret"
            output.write_bytes(b"previous-synthetic-value")
            with patch("sys.argv", ["render.py", "--output", str(output)]), \
                 patch.object(render, "load_json", return_value=DEMO_CREDENTIALS), \
                 patch.object(render, "machine_login"), \
                 patch.object(render, "verify_access", side_effect=RuntimeError("vault unavailable")):
                with self.assertRaisesRegex(RuntimeError, "vault unavailable"):
                    render.main()
            self.assertEqual(output.read_bytes(), b"previous-synthetic-value")

    def test_render_has_no_newline_and_no_dotenv_wrapper(self):
        with patch("sys.argv", ["render.py"]), \
             patch.object(render, "load_json", return_value=DEMO_CREDENTIALS), \
             patch.object(render, "machine_login"), \
             patch.object(render, "verify_access", return_value="synthetic-delivered-value"), \
             patch.object(render, "atomic_write") as write, \
             patch.object(render.Path, "read_bytes", return_value=b"synthetic-delivered-value"), \
             patch("sys.stdout", new_callable=io.StringIO) as stdout:
            render.main()
            write.assert_called_once_with(Path("/rendered/demo-secret"), b"synthetic-delivered-value", mode=0o644)
            self.assertNotIn("synthetic-delivered-value", stdout.getvalue())


if __name__ == "__main__":
    unittest.main()
