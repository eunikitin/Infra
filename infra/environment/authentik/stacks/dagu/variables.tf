variable "OPENTOFU_STATE_ENCRYPTION_PASSPHRASE" {
  description = "Passphrase for encrypting OpenTofu state and saved plans."
  type        = string
  sensitive   = true
  ephemeral   = true
  nullable    = false
}

