# Map a credential name to its KV version in OpenBao. The value at
# infra/kv/litellm/providers/<name> is the upstream API key.
provider_credentials = {}

# Set credential to a name in provider_credentials when the upstream
# requires a gateway-managed API key.
models = {
  "gpt-6-luna" = {
    provider = "chatgpt"
    model    = "gpt-6-luna"
  }
}

# Consumer model access, secret versions and limits are in keys.auto.tfvars.json.
