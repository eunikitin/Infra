// Verify the same Linux SystemCertPool path used by Go HTTP clients.
package main

import (
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"net"
	"os"
	"time"
)

func connect(host string, config *tls.Config) error {
	connection, err := tls.DialWithDialer(&net.Dialer{Timeout: 10 * time.Second}, "tcp", net.JoinHostPort(host, "443"), config)
	if err == nil {
		connection.Close()
	}
	return err
}

func main() {
	host := os.Args[1]
	roots, err := x509.SystemCertPool()
	if err != nil {
		panic(err)
	}
	if len(roots.Subjects()) < 50 {
		panic("Public CA roots missing")
	}
	if err := connect(host, &tls.Config{ServerName: host}); err != nil {
		panic(err)
	}
	var hostnameError x509.HostnameError
	if err := connect(host, &tls.Config{ServerName: "unknown.lan"}); !errors.As(err, &hostnameError) {
		panic("Expected hostname verification failure")
	}
	var authorityError x509.UnknownAuthorityError
	if err := connect(host, &tls.Config{ServerName: host, RootCAs: x509.NewCertPool()}); !errors.As(err, &authorityError) {
		panic("Expected unknown CA failure")
	}
	json.NewEncoder(os.Stdout).Encode(map[string]any{"host": host, "runtime": "go", "public_roots": len(roots.Subjects()), "negative_checks": "passed"})
}
