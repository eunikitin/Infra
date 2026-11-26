# Map a credential name to its KV version in OpenBao. The value at
# infra/kv/litellm/providers/<name> is the upstream API key.
provider_credentials = {}

# The map keys are model aliases used by LiteLLM clients. Set provider and
# model for each alias. Set credential to a name in provider_credentials
# if the upstream requires an API key.
models = {}

# The map keys are consumer names. Before adding a consumer, provision a
# random sk- key as value in infra/kv/litellm/keys/<consumer> in OpenBao.
# Set secret_version to the selected KV version, models to the permitted model
# aliases, and max_budget (USD), budget_duration (for example 30d), rpm_limit
# and tpm_limit to the agreed limits.
virtual_keys = {}
