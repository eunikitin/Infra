variable "langfuse_oidc_client_secret" {
  type      = string
  sensitive = true
  ephemeral = true
  nullable  = false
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

# Authentik returns client_secret in the response. Keep only the ID and scopes.
resource "restful_resource" "langfuse" {
  path          = "/api/v3/providers/oauth2/"
  read_path     = "/api/v3/providers/oauth2/$(body.pk)/"
  update_method = "PATCH"
  output_attrs  = ["pk", "property_mappings"]

  body = {
    name               = "Langfuse"
    authorization_flow = data.authentik_flow.authorization.id
    invalidation_flow  = data.authentik_flow.invalidation.id
    client_type        = "confidential"
    client_id          = "langfuse"
    grant_types        = ["authorization_code"]
    property_mappings  = sort(data.authentik_property_mapping_provider_scope.openid.ids)
    signing_key        = data.authentik_certificate_key_pair.oidc_signing.id
    redirect_uris = [{
      matching_mode     = "strict"
      redirect_uri_type = "authorization"
      url               = "https://langfuse.lan/api/auth/callback/authentik"
    }]
  }

  ephemeral_body = {
    client_secret = var.langfuse_oidc_client_secret
  }

  lifecycle {
    prevent_destroy = true
    # Authentik returns scope IDs in database order.
    ignore_changes = [body.property_mappings]

    postcondition {
      condition     = toset(self.output.property_mappings) == toset(data.authentik_property_mapping_provider_scope.openid.ids)
      error_message = "The Authentik Langfuse client must have the configured openid, email and profile scopes."
    }
  }
}

resource "authentik_application" "langfuse" {
  name               = "Langfuse"
  slug               = "langfuse"
  protocol_provider  = restful_resource.langfuse.output.pk
  meta_launch_url    = "https://langfuse.lan/"
  policy_engine_mode = "all"

  lifecycle {
    prevent_destroy = true
  }
}

resource "authentik_policy_binding" "langfuse_access" {
  target = authentik_application.langfuse.uuid
  group  = data.authentik_group.admins.id
  order  = 0

  lifecycle {
    prevent_destroy = true
  }
}
