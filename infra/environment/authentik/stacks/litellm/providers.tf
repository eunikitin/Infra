terraform {
  required_version = "= 1.13.9"

  required_providers {
    authentik = {
      source  = "goauthentik/authentik"
      version = "= 2026.8.2"
    }
  }
}
