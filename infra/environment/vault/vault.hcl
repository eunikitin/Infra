ui = true
disable_mlock = true

api_addr = "https://vault.lan"
cluster_addr = "https://vault:8201"

storage "raft" {
  path = "/vault/data"
  node_id = "vault"
}

# TLS terminates at nginx; this listener is only on the internal Docker network.
listener "tcp" {
  address = "0.0.0.0:8200"
  tls_disable = true
}
