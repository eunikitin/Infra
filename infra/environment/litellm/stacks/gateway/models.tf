variable "provider_credentials" {
  description = "OpenBao KV versions for the named API keys used by upstream model providers."
  type        = map(number)
  nullable    = false

  validation {
    condition = alltrue([
      for name, version in var.provider_credentials :
      can(regex("^[A-Za-z0-9][A-Za-z0-9_.-]*$", name)) && version > 0 && version == floor(version)
    ])
    error_message = "Each provider credential requires a valid OpenBao secret name and a positive integer KV version."
  }
}

variable "models" {
  description = "LiteLLM deployments keyed by the model alias exposed to clients."
  type = map(object({
    provider                       = string
    model                          = string
    api_base                       = optional(string)
    mode                           = optional(string)
    credential                     = optional(string)
    input_cost_per_million_tokens  = optional(number)
    output_cost_per_million_tokens = optional(number)
  }))
  nullable = false

  validation {
    condition = alltrue([
      for alias in keys(var.models) :
      can(regex("^\\S+$", alias)) && !strcontains(alias, "*") &&
      !contains(["all-proxy-models", "all-team-models", "no-default-models"], alias)
    ])
    error_message = "Each model alias must be non-empty and must not contain whitespace, wildcards, or a reserved model group."
  }

  validation {
    condition = alltrue([
      for model in values(var.models) :
      model.credential == null ? true : contains(keys(var.provider_credentials), model.credential)
    ])
    error_message = "Each model credential must name an entry in provider_credentials."
  }
}

ephemeral "vault_kv_secret_v2" "provider" {
  for_each = var.provider_credentials

  mount   = "kv"
  name    = "litellm/providers/${each.key}"
  version = each.value
}

resource "litellm_credential" "provider" {
  for_each = var.provider_credentials

  credential_name = each.key
  credential_values_wo = jsonencode({
    api_key = coalesce(ephemeral.vault_kv_secret_v2.provider[each.key].data["value"])
  })
  credential_values_wo_version = each.value

  lifecycle {
    prevent_destroy = true
  }
}

resource "litellm_model" "gateway" {
  for_each = var.models

  model_name                     = each.key
  custom_llm_provider            = each.value.provider
  base_model                     = each.value.model
  model_api_base                 = each.value.api_base
  mode                           = each.value.mode
  litellm_credential_name        = each.value.credential == null ? null : litellm_credential.provider[each.value.credential].credential_name
  input_cost_per_million_tokens  = each.value.input_cost_per_million_tokens
  output_cost_per_million_tokens = each.value.output_cost_per_million_tokens

  lifecycle {
    prevent_destroy = true
  }
}
