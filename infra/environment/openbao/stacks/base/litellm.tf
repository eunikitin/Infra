variable "litellm_master_key" {
  description = "Existing LiteLLM master key supplied by the launcher from its local environment file."
  type        = string
  sensitive   = true
  nullable    = false

  validation {
    condition = (
      length(trimspace(var.litellm_master_key)) > 0 &&
      !strcontains(var.litellm_master_key, "\n") &&
      !strcontains(var.litellm_master_key, "\r")
    )
    error_message = "LITELLM_MASTER_KEY must contain a non-empty single-line value."
  }
}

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
