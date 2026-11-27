variable "virtual_keys" {
  description = "Inference credentials keyed by consumer, with access to public model groups and an optional Langfuse project."
  type = map(object({
    secret_version   = number
    models           = optional(set(string), [])
    all_model_groups = optional(bool, false)
    langfuse_project = optional(string)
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
      key.all_model_groups ? length(key.models) == 0 : (
        length(key.models) > 0 && alltrue([for name in key.models : contains(local.public_groups, name)])
      )
    ])
    error_message = "Each consumer must select all public model groups or name at least one public model group."
  }

  validation {
    condition = alltrue([
      for key in values(var.virtual_keys) :
      key.langfuse_project == null ? true : contains(keys(var.langfuse_projects), key.langfuse_project)
    ])
    error_message = "Each Langfuse project assigned to a consumer must be declared in the project catalog."
  }
}

locals {
  # Changing a KV version would change the credential. Address the key by
  # version so an ordinary apply cannot silently rotate it in place.
  consumer_keys = {
    for consumer, key in var.virtual_keys :
    "${consumer}/v${key.secret_version}" => merge(key, {
      consumer = consumer
      export_to_langfuse = key.langfuse_project == null ? false : contains(
        keys(local.langfuse_ingestion_projects), key.langfuse_project
      )
    })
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

  key       = regex("^sk-[A-Za-z0-9_-]{32,}$", ephemeral.vault_kv_secret_v2.consumer[each.key].data["value"])
  key_alias = each.value.consumer
  key_type  = "llm_api"
  models    = sort(tolist(each.value.all_model_groups ? local.public_groups : each.value.models))
  team_id   = each.value.export_to_langfuse ? litellm_team.langfuse[each.value.langfuse_project].id : null
  metadata = {
    logging = each.value.export_to_langfuse ? jsonencode([{
      callback_name           = "langfuse_otel"
      callback_type           = "success_and_failure"
      litellm_credential_name = litellm_credential.ingestion[each.value.langfuse_project].credential_name
      callback_vars           = { excluded_services = "postgres,redis" }
    }]) : "[]"
  }

  depends_on = [litellm_routing_groups.gateway]

  lifecycle {
    prevent_destroy = true
  }
}
