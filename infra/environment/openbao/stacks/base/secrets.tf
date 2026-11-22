resource "vault_kv_secret_v2" "litellm_master_key" {
  namespace = vault_namespace.infra.path
  mount     = vault_mount.infra_kv.path
  name      = "litellm/master-key"

  data_json = jsonencode({
    value = var.litellm_master_key
  })

  disable_read        = false
  delete_all_versions = false

  lifecycle {
    prevent_destroy = true
  }
}
