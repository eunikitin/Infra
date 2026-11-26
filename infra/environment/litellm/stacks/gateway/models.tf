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

variable "chatgpt_accounts" {
  description = "ChatGPT OAuth accounts, their accepted subscription plans, and their routing priority."
  type = map(object({
    auth_file  = string
    plans      = set(string)
    order      = number
    account_id = optional(string)
  }))
  nullable = false

  validation {
    condition = alltrue([
      for name, account in var.chatgpt_accounts :
      can(regex("^[a-z][a-z0-9]*$", name)) &&
      can(regex("^/auth/[a-z0-9][a-z0-9_-]*/auth\\.json$", account.auth_file)) &&
      length(account.plans) > 0 &&
      alltrue([for plan in account.plans : can(regex("^[a-z0-9][a-z0-9_-]*$", plan))]) &&
      account.order >= 1 && account.order == floor(account.order) &&
      (account.account_id == null || can(regex("^[A-Za-z0-9_-]+$", account.account_id)))
    ])
    error_message = "Each ChatGPT account needs a valid name, a server-owned OAuth file, plan codes, and a positive integer priority."
  }

  validation {
    condition = (
      length(distinct([for account in values(var.chatgpt_accounts) : account.auth_file])) == length(var.chatgpt_accounts) &&
      length(distinct([for account in values(var.chatgpt_accounts) : account.order])) == length(var.chatgpt_accounts)
    )
    error_message = "ChatGPT accounts must have distinct OAuth files and routing priorities."
  }
}

variable "models" {
  description = "Codex models keyed by exact upstream slug, with public metadata and the accounts that can serve them."
  type = map(object({
    display_name                 = string
    description                  = string
    reasoning_efforts            = list(string)
    default_reasoning_effort     = string
    multi_agent_reasoning_effort = optional(string)
    accounts                     = set(string)
  }))
  nullable = false

  validation {
    condition = alltrue([
      for slug, model in var.models :
      can(regex("^[a-z0-9][a-z0-9.-]*$", slug)) &&
      can(regex("^GPT-[A-Za-z0-9][A-Za-z0-9.-]*$", model.display_name)) &&
      trimspace(model.description) != "" &&
      length(model.accounts) > 0 &&
      alltrue([for account in model.accounts : contains(keys(var.chatgpt_accounts), account)])
    ])
    error_message = "Each model needs its upstream slug, a public GPT name, a description, and at least one configured ChatGPT account."
  }

  validation {
    condition = alltrue([
      for model in values(var.models) :
      length(distinct(model.reasoning_efforts)) == length(model.reasoning_efforts) &&
      alltrue([for effort in model.reasoning_efforts : contains(["none", "minimal", "low", "medium", "high", "xhigh", "max"], effort)]) &&
      contains(model.reasoning_efforts, model.default_reasoning_effort) &&
      (model.multi_agent_reasoning_effort == null ? true : contains(model.reasoning_efforts, model.multi_agent_reasoning_effort))
    ])
    error_message = "Each model needs distinct reasoning efforts that include its default and optional multi-agent effort."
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

  deployment_names = {
    for slug, model in var.models : slug => {
      for account in model.accounts : account => "${model.display_name}-${title(account)}"
    }
  }

  gateway_model_names = [
    for name in flatten([
      [for model in values(var.models) : model.display_name],
      [for deployments in values(local.deployment_names) : values(deployments)],
    ]) : lower(name)
  ]

  # Keep the addresses of the existing Luna deployments so their stored IDs survive the rename.
  existing_luna_addresses = {
    plus = "luna-chatgpt"
    pro  = "luna-chatgpt-pro"
  }

  deployments = {
    for deployment in flatten([
      for slug, model in var.models : [
        for account in model.accounts : {
          address     = slug == "gpt-6-luna" ? lookup(local.existing_luna_addresses, account, "${slug}-${account}") : "${slug}-${account}"
          name        = local.deployment_names[slug][account]
          group       = model.display_name
          slug        = slug
          description = model.description
          auth_file   = var.chatgpt_accounts[account].auth_file
          priority    = var.chatgpt_accounts[account].order
        }
      ]
    ]) : deployment.address => deployment
  }

  routing_group_priorities = {
    for slug, model in var.models : model.display_name => {
      for account, name in local.deployment_names[slug] : name => var.chatgpt_accounts[account].order
    }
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

  model_name          = each.value.name
  custom_llm_provider = "chatgpt"
  base_model          = each.value.slug
  description         = each.value.description

  additional_litellm_params = {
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
      upstream    = "chatgpt/${deployment.slug}"
      description = deployment.description
      auth_file   = deployment.auth_file
      priority    = deployment.priority
    }
  }
}
