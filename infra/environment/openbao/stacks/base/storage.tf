resource "vault_namespace" "infra" {
  path = "infra"

  lifecycle {
    prevent_destroy = true
  }
}

resource "vault_mount" "infra_kv" {
  namespace   = vault_namespace.infra.path
  path        = "kv"
  type        = "kv"
  description = "Infrastructure secrets"

  options = {
    version = "2"
  }

  lifecycle {
    prevent_destroy = true
  }
}

removed {
  from = vault_kv_secret_v2.litellm_master_key

  lifecycle {
    destroy = false
  }
}
