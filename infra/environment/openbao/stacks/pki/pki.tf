resource "vault_mount" "pki" {
  path        = "pki"
  type        = "pki"
  description = "Infrastructure certificate authority"

  lifecycle {
    prevent_destroy = true
  }
}
