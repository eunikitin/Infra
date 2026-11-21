"""Offline checks for access policy reconciliation; no Authentik is started."""

from copy import deepcopy
import unittest

from bootstrap import BootstrapError, MANAGER, ensure_application, ensure_outpost


class MemoryAPI:
    def __init__(self):
        self.objects = {"providers/proxy/": [], "core/applications/": [], "policies/bindings/": []}
        self.writes = []

    def unique(self, path, *, field, value):
        return next((deepcopy(item) for item in self.objects[path] if item.get(field) == value), None)

    def list(self, path):
        return deepcopy(self.objects[path])

    def request(self, method, path, body):
        self.writes.append((method, path, deepcopy(body)))
        if path.startswith("outposts/instances/"):
            return body
        resource = "/".join(path.split("/")[:2]) + "/"
        if method == "POST":
            item = {"pk": len(self.objects[resource]) + 1, **deepcopy(body)}
            self.objects[resource].append(item)
            return deepcopy(item)
        lookup = path.split("/")[2]
        item = next(
            item for item in self.objects[resource]
            if str(item.get("slug") if resource == "core/applications/" else item["pk"]) == lookup
        )
        item.update(deepcopy(body))
        return deepcopy(item)


class BootstrapPolicyTests(unittest.TestCase):
    def setUp(self):
        self.api = MemoryAPI()
        self.flows = ({"pk": "authorize-flow"}, {"pk": "invalidate-flow"})
        self.admins = {"pk": "admins-only"}

    def apply(self):
        return ensure_application(self.api, "infra-dagu", "Dagu", "https://dagu.lan", self.flows, self.admins)

    def test_repeat_does_not_duplicate_objects_or_widen_access(self):
        self.apply()
        self.apply()
        self.assertEqual({name: len(items) for name, items in self.api.objects.items()}, {
            "providers/proxy/": 1, "core/applications/": 1, "policies/bindings/": 1,
        })
        binding = self.api.objects["policies/bindings/"][0]
        self.assertEqual(binding["group"], "admins-only")
        self.assertTrue(binding["enabled"])
        self.assertFalse(binding["negate"])
        self.assertFalse(binding["failure_result"])
        provider = self.api.objects["providers/proxy/"][0]
        self.assertEqual(provider["mode"], "forward_single")
        self.assertEqual(provider["skip_path_regex"], "")
        self.assertEqual(provider["cookie_domain"], "")

    def test_unknown_binding_fails_before_any_configuration_write(self):
        self.apply()
        self.api.objects["policies/bindings/"].append({
            "pk": 99, "target": 1, "group": "unexpected-group", "policy": None, "user": None,
        })
        self.api.writes.clear()
        with self.assertRaises(BootstrapError):
            self.apply()
        self.assertEqual(self.api.writes, [])

    def test_http_to_https_updates_managed_provider_without_replacing_access_policy(self):
        ensure_application(self.api, "infra-dagu", "Dagu", "http://dagu.lan", self.flows, self.admins)
        original_binding = deepcopy(self.api.objects["policies/bindings/"][0])
        original_provider_id = self.api.objects["providers/proxy/"][0]["pk"]
        self.apply()
        self.assertEqual(self.api.objects["providers/proxy/"][0]["pk"], original_provider_id)
        self.assertEqual(self.api.objects["providers/proxy/"][0]["external_host"], "https://dagu.lan")
        self.assertEqual(self.api.objects["core/applications/"][0]["meta_launch_url"], "https://dagu.lan")
        self.assertEqual(self.api.objects["policies/bindings/"], [original_binding])

    def test_incomplete_first_run_can_resume_after_provider_creation(self):
        self.api.objects["providers/proxy/"].append({
            "pk": 1, "name": "Infra / Dagu / forward auth", "mode": "forward_single",
            "external_host": "https://dagu.lan", "assigned_application_slug": None,
        })
        self.apply()
        self.assertEqual(len(self.api.objects["providers/proxy/"]), 1)
        self.assertEqual(len(self.api.objects["policies/bindings/"]), 1)

    def test_foreign_application_is_never_adopted(self):
        self.api.objects["core/applications/"].append({"pk": 1, "slug": "infra-dagu", "meta_publisher": "someone-else"})
        with self.assertRaises(BootstrapError):
            self.apply()
        self.assertEqual(self.api.writes, [])

    def test_embedded_outpost_preserves_unrelated_providers_and_has_no_integration(self):
        ensure_outpost(self.api, {"pk": "embedded", "providers": [99], "config": {"refresh_interval": "minutes=5"}},
                       [{"pk": 2}, {"pk": 3}], "https://authentik.lan")
        body = self.api.writes[-1][2]
        self.assertEqual(body["providers"], [2, 3, 99])
        self.assertIsNone(body["service_connection"])
        self.assertEqual(body["config"]["authentik_host"], "https://authentik.lan")
        self.assertEqual(body["config"]["authentik_host_browser"], "https://authentik.lan")
        self.assertFalse(body["config"]["authentik_host_insecure"])
        self.assertEqual(body["config"]["refresh_interval"], "minutes=5")


if __name__ == "__main__":
    unittest.main()
