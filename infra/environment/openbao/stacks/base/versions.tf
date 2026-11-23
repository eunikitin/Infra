terraform {
  required_version = "= 1.13.9"

  required_providers {
    vault = {
      source  = "hashicorp/vault"
      version = "= 5.13.0"
    }
  }

  backend "pg" {
    schema_name = "openbao_base"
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
