locals {
  # The gateway runner verifies this release artifact at image build time.
  codex_stock_models = {
    for stock in jsondecode(file("/opt/codex/models.json")).models :
    format("%08d:%s", stock.priority, stock.slug) => stock
    if contains(keys(var.models), stock.slug)
  }

  client_reasoning_efforts = {
    for slug, model in var.models : slug => concat(
      model.reasoning_efforts,
      model.multi_agent_reasoning_effort == null ? [] : ["ultra"],
    )
  }

  codex_reasoning_descriptions = {
    for stock in values(local.codex_stock_models) : stock.slug => {
      for level in stock.supported_reasoning_levels : level.effort => level.description
    }
  }
}

output "codex_model_catalog" {
  description = "Native Codex model_catalog_json with public LiteLLM groups and official protocol metadata."
  # Keep upstream prompt bodies out of the interactive plan.
  sensitive = true

  value = {
    models = [
      for stock in values(local.codex_stock_models) : merge(stock, {
        slug                         = var.models[stock.slug].display_name
        display_name                 = var.models[stock.slug].display_name
        description                  = var.models[stock.slug].description
        default_reasoning_level      = var.models[stock.slug].default_reasoning_effort
        multi_agent_reasoning_effort = var.models[stock.slug].multi_agent_reasoning_effort
        upgrade                      = null
        availability_nux             = null
        supported_reasoning_levels = [
          for effort in local.client_reasoning_efforts[stock.slug] : {
            effort      = effort
            description = local.codex_reasoning_descriptions[stock.slug][effort]
          }
        ]
      })
    ]
  }

  precondition {
    condition     = length(local.codex_stock_models) == length(var.models)
    error_message = "The Codex release metadata must cover every model in the gateway catalog."
  }
}
