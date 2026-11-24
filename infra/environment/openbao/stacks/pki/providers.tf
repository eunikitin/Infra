terraform {
  required_version = "= 1.13.9"

  required_providers {
    vault = {
      source  = "hashicorp/vault"
      version = "= 5.13.0"
    }
  }
}

provider "vault" {
  namespace                = "infra"
  set_namespace_from_token = false
  skip_child_token         = true
}
