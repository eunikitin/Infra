terraform {
  required_version = "= 1.13.9"

  required_providers {
    vault = {
      source  = "hashicorp/vault"
      version = "= 5.13.0"
    }
  }
}

# VAULT_ADDR and VAULT_TOKEN are supplied by the Docker runtime.
provider "vault" {
  # Manage top-level namespaces, independently of the token's namespace.
  # The runtime also clears namespace-related environment overrides.
  namespace                = ""
  set_namespace_from_token = false

  # Use the supplied credential without creating additional API tokens.
  skip_child_token = true
}
