ui = true
disable_mlock = true

api_addr = "https://openbao.lan"
cluster_addr = "https://openbao:8201"

storage "raft" {
  path = "/openbao/data"
  node_id = "openbao"
}

# TLS terminates at nginx; this listener is only on the internal Docker network.
listener "tcp" {
  address = "0.0.0.0:8200"
  tls_disable = true
}
