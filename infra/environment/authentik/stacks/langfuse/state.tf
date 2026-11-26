terraform {
  backend "pg" {
    schema_name = "authentik_langfuse"
  }

  encryption {
    key_provider "pbkdf2" "bootstrap" {
      passphrase = var.OPENTOFU_STATE_ENCRYPTION_PASSPHRASE
    }

    method "aes_gcm" "bootstrap" {
      keys = key_provider.pbkdf2.bootstrap
    }

    state {
      method   = method.aes_gcm.bootstrap
      enforced = true
    }

    plan {
      method   = method.aes_gcm.bootstrap
      enforced = true
    }
  }
}

variable "OPENTOFU_STATE_ENCRYPTION_PASSPHRASE" {
  description = "Passphrase for encrypting OpenTofu state and saved plans."
  type        = string
  sensitive   = true
  ephemeral   = true
  nullable    = false
}
