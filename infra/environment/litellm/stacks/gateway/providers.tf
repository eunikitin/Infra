terraform {
  required_version = "= 1.13.9"

  required_providers {
    litellm = {
      source  = "registry.terraform.io/berriai/litellm"
      version = "= 1.111.0-infra.3"
    }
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

ephemeral "vault_kv_secret_v2" "master_key" {
  mount = "kv"
  name  = "litellm/master-key"
}

provider "litellm" {
  api_base = "http://litellm:4000"
  api_key  = ephemeral.vault_kv_secret_v2.master_key.data["value"]
}
