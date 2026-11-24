data "authentik_flow" "authorization" {
  slug = "default-provider-authorization-implicit-consent"
}

data "authentik_flow" "invalidation" {
  slug = "default-provider-invalidation-flow"
}

data "authentik_group" "admins" {
  name          = "authentik Admins"
  include_users = false
}

data "authentik_outpost" "embedded" {
  name = "authentik Embedded Outpost"
}

resource "authentik_provider_proxy" "dagu" {
  name               = "Dagu"
  external_host      = "https://dagu.lan"
  mode               = "forward_single"
  authorization_flow = data.authentik_flow.authorization.id
  invalidation_flow  = data.authentik_flow.invalidation.id

  lifecycle {
    prevent_destroy = true
  }
}

resource "authentik_application" "dagu" {
  name               = "Dagu"
  slug               = "dagu"
  protocol_provider  = authentik_provider_proxy.dagu.id
  policy_engine_mode = "all"

  lifecycle {
    prevent_destroy = true
  }
}

resource "authentik_policy_binding" "dagu_access" {
  target = authentik_application.dagu.uuid
  group  = data.authentik_group.admins.id
  order  = 0

  lifecycle {
    prevent_destroy = true
  }
}

resource "authentik_outpost_provider_attachment" "dagu" {
  outpost           = data.authentik_outpost.embedded.id
  protocol_provider = authentik_provider_proxy.dagu.id

  depends_on = [authentik_policy_binding.dagu_access]

  lifecycle {
    prevent_destroy = true
  }
}
