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
  description = "LiteLLM models keyed by deployment name, with an alias exposed to clients."
  type = map(object({
    alias                          = string
    provider                       = string
    model                          = string
    api_base                       = optional(string)
    mode                           = optional(string)
    credential                     = optional(string)
    order                          = optional(number)
    chatgpt_auth_file              = optional(string)
    chatgpt_plans                  = optional(set(string), [])
    chatgpt_account_id             = optional(string)
    input_cost_per_million_tokens  = optional(number)
    output_cost_per_million_tokens = optional(number)
  }))
  nullable = false

  validation {
    condition = alltrue([
      for deployment in values(var.models) : deployment.alias == null ? false : (
        can(regex("^\\S+$", deployment.alias)) && !strcontains(deployment.alias, "*") &&
        !contains(["all-proxy-models", "all-team-models", "no-default-models"], deployment.alias)
      )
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

  validation {
    condition = alltrue([
      for deployment in values(var.models) : deployment.order == null ? true : (
        deployment.order >= 1 && deployment.order == floor(deployment.order)
      )
    ])
    error_message = "A deployment order must be a positive integer."
  }

  validation {
    condition = alltrue([
      for deployment in values(var.models) : deployment.chatgpt_auth_file == null ? (
        length(deployment.chatgpt_plans) == 0 && deployment.chatgpt_account_id == null
        ) : (
        deployment.provider == "chatgpt" && deployment.credential == null &&
        can(regex("^/auth/[a-z0-9][a-z0-9_-]*/auth\\.json$", deployment.chatgpt_auth_file))
      )
    ])
    error_message = "Server-owned ChatGPT deployments require /auth/<account>/auth.json and cannot use a named API key. Plan and account checks require an auth file."
  }

  validation {
    condition = alltrue([
      for deployment in values(var.models) :
      alltrue([for plan in deployment.chatgpt_plans : can(regex("^[a-z0-9][a-z0-9_-]*$", plan))]) &&
      (deployment.chatgpt_account_id == null || can(regex("^[A-Za-z0-9_-]+$", deployment.chatgpt_account_id)))
    ])
    error_message = "ChatGPT plan codes and optional account IDs must be nonempty identifiers."
  }
}

locals {
  model_aliases = toset([for deployment in values(var.models) : deployment.alias])

  deployment_params = {
    for name, deployment in var.models : name => merge(
      deployment.order == null ? {} : { order = tostring(deployment.order) },
      deployment.chatgpt_auth_file == null ? {} : { chatgpt_auth_file = deployment.chatgpt_auth_file },
    )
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

  model_name                     = each.value.alias
  custom_llm_provider            = each.value.provider
  base_model                     = each.value.model
  model_api_base                 = each.value.api_base
  mode                           = each.value.mode
  litellm_credential_name        = each.value.credential == null ? null : litellm_credential.provider[each.value.credential].credential_name
  input_cost_per_million_tokens  = each.value.input_cost_per_million_tokens
  output_cost_per_million_tokens = each.value.output_cost_per_million_tokens

  # The provider converts integer strings in this map to JSON numbers.
  additional_litellm_params = length(local.deployment_params[each.key]) == 0 ? null : local.deployment_params[each.key]

  lifecycle {
    prevent_destroy = true
  }
}

output "gateway_deployments" {
  description = "Deployment IDs and nonsecret settings for targeted bootstrap readiness checks."
  value = {
    for name, deployment in var.models : name => {
      alias     = deployment.alias
      auth_file = deployment.chatgpt_auth_file
      id        = litellm_model.gateway[name].id
      order     = deployment.order
    }
  }
}

moved {
  from = litellm_model.gateway["gpt-6-luna"]
  to   = litellm_model.gateway["luna-chatgpt"]
}
