variable "provider_credentials" {
  description = "OpenBao KV versions for the named API keys used by upstream model providers."
  type        = map(number)
  default     = {}
  nullable    = false

  validation {
    condition = alltrue([
      for name, version in var.provider_credentials :
      can(regex("^[A-Za-z0-9][A-Za-z0-9_.-]*$", name)) && version > 0 && version == floor(version)
    ])
    error_message = "Each provider credential requires a valid OpenBao secret name and a positive integer KV version."
  }
}

variable "sources" {
  description = "Upstream sources with default routing priorities and reusable connection settings."
  type = map(object({
    provider   = string
    priority   = number
    api_base   = optional(string)
    credential = optional(string)
    chatgpt_oauth = optional(object({
      auth_file  = string
      plans      = set(string)
      account_id = optional(string)
    }))
  }))
  nullable = false

  validation {
    condition = alltrue([
      for name, source in var.sources :
      can(regex("^[a-z0-9][a-z0-9_-]*$", name)) &&
      can(regex("^[A-Za-z0-9][A-Za-z0-9_.-]*$", source.provider)) &&
      source.priority >= 1 && source.priority == floor(source.priority) &&
      (source.credential == null ? true : contains(keys(var.provider_credentials), source.credential))
    ])
    error_message = "Each source needs a valid name and provider, a positive integer priority, and an existing named credential if specified."
  }

  validation {
    condition = alltrue([
      for source in values(var.sources) : source.chatgpt_oauth == null ? true : (
        source.provider == "chatgpt" && source.credential == null &&
        can(regex("^/auth/[a-z0-9][a-z0-9_-]*/auth\\.json$", source.chatgpt_oauth.auth_file)) &&
        length(source.chatgpt_oauth.plans) > 0 &&
        alltrue([for plan in source.chatgpt_oauth.plans : can(regex("^[a-z0-9][a-z0-9_-]*$", plan))]) &&
        (source.chatgpt_oauth.account_id == null || can(regex("^[A-Za-z0-9_-]+$", source.chatgpt_oauth.account_id)))
      )
    ])
    error_message = "A server-owned ChatGPT OAuth source requires an auth file and plan codes and cannot use a named API key."
  }

  validation {
    condition = length([
      for source in values(var.sources) : source.chatgpt_oauth.auth_file if source.chatgpt_oauth != null
      ]) == length(distinct([
        for source in values(var.sources) : source.chatgpt_oauth.auth_file if source.chatgpt_oauth != null
    ]))
    error_message = "ChatGPT OAuth sources must have distinct auth files."
  }
}

variable "models" {
  description = "Public models keyed by stable model ID, with deployments configured by source."
  type = map(object({
    display_name = string
    description  = string
    codex = optional(object({
      reasoning_efforts            = list(string)
      default_reasoning_effort     = string
      multi_agent_reasoning_effort = optional(string)
    }))
    deployments = map(object({
      model                          = optional(string)
      mode                           = optional(string)
      input_cost_per_million_tokens  = optional(number)
      output_cost_per_million_tokens = optional(number)
      priority                       = optional(number)
    }))
  }))
  nullable = false

  validation {
    condition = alltrue([
      for key, model in var.models :
      can(regex("^[a-z0-9][a-z0-9_.-]*$", key)) &&
      can(regex("^\\S+$", model.display_name)) && !strcontains(model.display_name, "*") &&
      !contains(["default", "all-proxy-models", "all-team-models", "no-default-models"], lower(model.display_name)) &&
      trimspace(model.description) != "" &&
      length(model.deployments) > 0 &&
      alltrue([for source in keys(model.deployments) : contains(keys(var.sources), source)])
    ])
    error_message = "Each model needs a stable key, a public model name, a description, and at least one deployment on a configured source."
  }

  validation {
    condition = alltrue([
      for model in values(var.models) : model.codex == null ? true : (
        length(distinct(model.codex.reasoning_efforts)) == length(model.codex.reasoning_efforts) &&
        alltrue([for effort in model.codex.reasoning_efforts : contains(["none", "minimal", "low", "medium", "high", "xhigh", "max"], effort)]) &&
        contains(model.codex.reasoning_efforts, model.codex.default_reasoning_effort) &&
        (model.codex.multi_agent_reasoning_effort == null ? true : contains(model.codex.reasoning_efforts, model.codex.multi_agent_reasoning_effort))
      )
    ])
    error_message = "Codex metadata needs distinct reasoning efforts that include the default and optional multi-agent effort."
  }

  validation {
    condition = alltrue(flatten([
      for model in values(var.models) : [
        for deployment in values(model.deployments) :
        (deployment.model == null ? true : can(regex("^\\S+$", deployment.model))) &&
        (deployment.priority == null ? true : (
          deployment.priority >= 1 && deployment.priority == floor(deployment.priority)
        ))
      ]
    ]))
    error_message = "Deployment model overrides must be nonempty and contain no whitespace, and priority overrides must be positive integers."
  }

  validation {
    condition = (
      length(var.models) > 0 &&
      length(var.models) == length(distinct([for model in values(var.models) : lower(model.display_name)]))
    )
    error_message = "At least one public model is required and public model names must be unique."
  }
}

locals {
  public_groups = toset([for model in values(var.models) : model.display_name])

  deployments = {
    for deployment in flatten([
      for key, model in var.models : [
        for source, deployment in model.deployments : {
          address                        = "${key}-${source}"
          name                           = "${model.display_name}-${title(source)}"
          group                          = model.display_name
          model                          = coalesce(deployment.model, key)
          description                    = model.description
          provider                       = var.sources[source].provider
          api_base                       = var.sources[source].api_base
          credential                     = var.sources[source].credential
          auth_file                      = try(var.sources[source].chatgpt_oauth.auth_file, null)
          priority                       = coalesce(deployment.priority, var.sources[source].priority)
          mode                           = deployment.mode
          input_cost_per_million_tokens  = deployment.input_cost_per_million_tokens
          output_cost_per_million_tokens = deployment.output_cost_per_million_tokens
        }
      ]
    ]) : deployment.address => deployment
  }

  gateway_model_names = [
    for name in concat(tolist(local.public_groups), [for deployment in values(local.deployments) : deployment.name]) : lower(name)
  ]

  routing_group_priorities = {
    for group in local.public_groups : group => {
      for deployment in values(local.deployments) : deployment.name => deployment.priority if deployment.group == group
    }
  }

  used_credentials = toset([
    for deployment in values(local.deployments) : deployment.credential if deployment.credential != null
  ])
}

ephemeral "vault_kv_secret_v2" "provider" {
  for_each = local.used_credentials

  mount   = "kv"
  name    = "litellm/providers/${each.key}"
  version = var.provider_credentials[each.key]
}

resource "litellm_credential" "provider" {
  for_each = local.used_credentials

  credential_name = each.key
  credential_values_wo = jsonencode({
    api_key = coalesce(ephemeral.vault_kv_secret_v2.provider[each.key].data["value"])
  })
  credential_values_wo_version = var.provider_credentials[each.key]

  lifecycle {
    prevent_destroy = true
  }
}

resource "litellm_routing_groups" "gateway" {
  dynamic "groups" {
    for_each = local.routing_group_priorities
    content {
      group_name       = groups.key
      routing_strategy = "priority"
      model_priorities = groups.value
    }
  }

  lifecycle {
    prevent_destroy = true

    precondition {
      condition     = length(local.gateway_model_names) == length(distinct(local.gateway_model_names))
      error_message = "Public model names and deployment names must be unique."
    }
  }
}

resource "litellm_model" "gateway" {
  for_each = local.deployments

  model_name                     = each.value.name
  custom_llm_provider            = each.value.provider
  base_model                     = each.value.model
  description                    = each.value.description
  model_api_base                 = each.value.api_base
  mode                           = each.value.mode
  litellm_credential_name        = each.value.credential == null ? null : litellm_credential.provider[each.value.credential].credential_name
  input_cost_per_million_tokens  = each.value.input_cost_per_million_tokens
  output_cost_per_million_tokens = each.value.output_cost_per_million_tokens

  additional_litellm_params = each.value.auth_file == null ? null : {
    chatgpt_auth_file = each.value.auth_file
  }

  # Renaming a model can rewrite allowlists that still contain its old name.
  depends_on = [litellm_key.consumer]

  lifecycle {
    prevent_destroy = true
  }
}

output "gateway_deployments" {
  description = "Deployment IDs and nonsecret settings for targeted bootstrap readiness checks."
  value = {
    for address, deployment in local.deployments : address => {
      id          = litellm_model.gateway[address].id
      name        = deployment.name
      group       = deployment.group
      upstream    = "${deployment.provider}/${deployment.model}"
      description = deployment.description
      auth_file   = deployment.auth_file
      priority    = deployment.priority
    }
  }
}

moved {
  from = litellm_model.gateway["luna-chatgpt"]
  to   = litellm_model.gateway["gpt-6-luna-plus"]
}

moved {
  from = litellm_model.gateway["luna-chatgpt-pro"]
  to   = litellm_model.gateway["gpt-6-luna-pro"]
}
