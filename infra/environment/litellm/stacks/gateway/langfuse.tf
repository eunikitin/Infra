variable "langfuse_projects" {
  description = "Projects from the Langfuse catalog and their ingestion availability in OpenBao."
  type = map(object({
    name                 = string
    ingestion_configured = bool
  }))
  default  = {}
  nullable = false
}

locals {
  langfuse_ingestion_projects = {
    for id, project in var.langfuse_projects : id => project.name if project.ingestion_configured
  }
}

ephemeral "vault_kv_secret_v2" "ingestion" {
  for_each = local.langfuse_ingestion_projects
  mount    = "kv"
  name     = "langfuse/projects/${each.key}"
  version  = 1
}

resource "litellm_credential" "ingestion" {
  for_each        = local.langfuse_ingestion_projects
  credential_name = "langfuse-${each.key}"
  credential_info = { description = "Langfuse ingestion" }

  credential_values_wo = jsonencode({
    langfuse_public_key = ephemeral.vault_kv_secret_v2.ingestion[each.key].data["public_key"]
    langfuse_secret_key = ephemeral.vault_kv_secret_v2.ingestion[each.key].data["secret_key"]
  })
  credential_values_wo_version = 1

  lifecycle {
    prevent_destroy = true
  }
}

resource "litellm_team" "langfuse" {
  for_each   = local.langfuse_ingestion_projects
  team_id    = "langfuse-${each.key}"
  team_alias = each.value
  models     = sort(tolist(local.public_groups))

  lifecycle {
    prevent_destroy = true
  }
}
