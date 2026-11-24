variable "nginx_dns_names" {
  description = "Explicit DNS names from infra/hosts.example for the nginx server certificate."
  type        = list(string)
  nullable    = false

  validation {
    condition = length(var.nginx_dns_names) > 0 && alltrue([
      for name in var.nginx_dns_names : can(regex("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.lan$", name))
    ])
    error_message = "Provide at least one explicit lowercase hostname with a single DNS label under .lan."
  }
}

locals {
  nginx_dns_names   = sort(distinct(var.nginx_dns_names))
  nginx_ttl_seconds = 30 * 24 * 60 * 60
}

resource "vault_pki_secret_backend_role" "nginx" {
  backend    = vault_mount.pki.path
  name       = "nginx"
  issuer_ref = "default"
  ttl        = local.nginx_ttl_seconds
  max_ttl    = local.nginx_ttl_seconds

  key_type    = "ec"
  key_bits    = 256
  key_usage   = ["DigitalSignature"]
  server_flag = true
  client_flag = false

  allowed_domains             = local.nginx_dns_names
  allow_bare_domains          = true
  allow_subdomains            = false
  allow_wildcard_certificates = false
  allow_localhost             = false
  allow_ip_sans               = false
  use_csr_common_name         = false
  use_csr_sans                = false
}

resource "vault_policy" "nginx_sign" {
  name            = "nginx-sign"
  allow_overwrite = false

  # The client supplies the complete DNS list as one CSV string alongside the CSR.
  policy = <<-POLICY
    path "${vault_mount.pki.path}/sign/${vault_pki_secret_backend_role.nginx.name}" {
      capabilities        = ["update"]
      required_parameters = ["csr", "common_name", "alt_names"]
      allowed_parameters = {
        "csr"         = []
        "common_name" = ${jsonencode([local.nginx_dns_names[0]])}
        "alt_names"   = ${jsonencode([join(",", local.nginx_dns_names)])}
      }
    }
  POLICY
}
