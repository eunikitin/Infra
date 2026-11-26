terraform {
  required_version = "= 1.13.9"

  required_providers {
    authentik = {
      source  = "goauthentik/authentik"
      version = "= 2026.8.2"
    }
    restful = {
      source  = "magodo/restful"
      version = "= 0.26.0"
    }
  }
}

variable "authentik_url" {
  type     = string
  nullable = false
}

variable "authentik_token" {
  type      = string
  sensitive = true
  ephemeral = true
  nullable  = false
}

provider "authentik" {
  url   = var.authentik_url
  token = var.authentik_token
}

provider "restful" {
  base_url = var.authentik_url
  security = {
    http = {
      token = { token = var.authentik_token }
    }
  }
}
