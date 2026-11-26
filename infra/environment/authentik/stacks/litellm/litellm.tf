variable "litellm_oidc_client_secret" {
  description = "LiteLLM OIDC client secret from OpenBao."
  type        = string
  sensitive   = true
  nullable    = false
}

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

data "authentik_property_mapping_provider_scope" "openid" {
  managed_list = [
    "goauthentik.io/providers/oauth2/scope-openid",
    "goauthentik.io/providers/oauth2/scope-profile",
    "goauthentik.io/providers/oauth2/scope-email",
  ]
}

data "authentik_certificate_key_pair" "oidc_signing" {
  name              = "authentik Self-signed Certificate"
  fetch_certificate = false
  fetch_key         = false
}

resource "authentik_provider_oauth2" "litellm" {
  name               = "LiteLLM"
  authorization_flow = data.authentik_flow.authorization.id
  invalidation_flow  = data.authentik_flow.invalidation.id
  client_type        = "confidential"
  client_id          = "litellm"
  client_secret      = var.litellm_oidc_client_secret
  grant_types        = ["authorization_code"]
  property_mappings  = data.authentik_property_mapping_provider_scope.openid.ids
  signing_key        = data.authentik_certificate_key_pair.oidc_signing.id

  allowed_redirect_uris = [{
    matching_mode     = "strict"
    redirect_uri_type = "authorization"
    url               = "https://litellm.lan/sso/callback"
  }]

  lifecycle {
    prevent_destroy = true
  }
}

resource "authentik_application" "litellm" {
  name               = "LiteLLM"
  slug               = "litellm"
  protocol_provider  = authentik_provider_oauth2.litellm.id
  meta_launch_url    = "https://litellm.lan/ui"
  policy_engine_mode = "all"

  lifecycle {
    prevent_destroy = true
  }
}

resource "authentik_policy_binding" "litellm_access" {
  target = authentik_application.litellm.uuid
  group  = data.authentik_group.admins.id
  order  = 0

  lifecycle {
    prevent_destroy = true
  }
}
