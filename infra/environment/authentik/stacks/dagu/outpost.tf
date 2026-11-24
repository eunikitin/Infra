data "authentik_outpost" "embedded" {
  name = "authentik Embedded Outpost"
}

resource "authentik_outpost_provider_attachment" "dagu" {
  outpost           = data.authentik_outpost.embedded.id
  protocol_provider = authentik_provider_proxy.dagu.id

  depends_on = [authentik_policy_binding.dagu_access]

  lifecycle {
    prevent_destroy = true
  }
}
