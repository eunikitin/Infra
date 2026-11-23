variable "OPENTOFU_STATE_ENCRYPTION_PASSPHRASE" {
  description = "Passphrase for encrypting OpenTofu state and saved plans."
  type        = string
  sensitive   = true
  ephemeral   = true
  nullable    = false
}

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
