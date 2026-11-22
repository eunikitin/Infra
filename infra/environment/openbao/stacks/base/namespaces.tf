resource "vault_namespace" "infra" {
  path = "infra"

  lifecycle {
    prevent_destroy = true
  }
}
