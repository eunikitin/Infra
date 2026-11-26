variable "virtual_keys" {
  description = "Inference credentials keyed by consumer, with explicit model access and usage limits."
  type = map(object({
    secret_version  = number
    models          = set(string)
    max_budget      = number
    budget_duration = string
    rpm_limit       = number
    tpm_limit       = number
  }))
  nullable = false

  validation {
    condition = alltrue([
      for consumer, key in var.virtual_keys :
      can(regex("^[A-Za-z0-9][A-Za-z0-9_.-]*$", consumer)) &&
      key.secret_version > 0 && key.secret_version == floor(key.secret_version)
    ])
    error_message = "Each consumer must have a valid name and a positive integer OpenBao KV version."
  }

  validation {
    condition = alltrue([
      for key in values(var.virtual_keys) :
      length(key.models) > 0 && alltrue([for alias in key.models : contains(keys(var.models), alias)])
    ])
    error_message = "Each consumer must list at least one model alias declared in models."
  }

  validation {
    condition = alltrue([
      for key in values(var.virtual_keys) :
      key.max_budget > 0 && trimspace(key.budget_duration) != "" &&
      key.rpm_limit > 0 && key.rpm_limit == floor(key.rpm_limit) &&
      key.tpm_limit > 0 && key.tpm_limit == floor(key.tpm_limit)
    ])
    error_message = "Each consumer requires a positive budget, a budget period, and positive integer RPM and TPM limits."
  }
}

locals {
  # Changing a KV version would change the credential. Address the key by
  # version so an ordinary apply cannot silently rotate it in place.
  consumer_keys = {
    for consumer, key in var.virtual_keys :
    "${consumer}/v${key.secret_version}" => merge(key, { consumer = consumer })
  }
}

ephemeral "vault_kv_secret_v2" "consumer" {
  for_each = local.consumer_keys

  mount   = "kv"
  name    = "litellm/keys/${each.value.consumer}"
  version = each.value.secret_version
}

resource "litellm_key" "consumer" {
  for_each = local.consumer_keys

  key             = regex("^sk-[A-Za-z0-9_-]{32,}$", ephemeral.vault_kv_secret_v2.consumer[each.key].data["value"])
  key_alias       = each.value.consumer
  key_type        = "llm_api"
  models          = [for alias in sort(tolist(each.value.models)) : litellm_model.gateway[alias].model_name]
  max_budget      = each.value.max_budget
  budget_duration = each.value.budget_duration
  rpm_limit       = each.value.rpm_limit
  tpm_limit       = each.value.tpm_limit

  lifecycle {
    prevent_destroy = true
  }
}
