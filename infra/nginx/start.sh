#!/bin/sh
set -eu

# The issuer atomically switches a directory containing a matching cert/key pair.
# Reload inside this container; no Docker socket or cross-container signals.
generation_file=/run/infra-pki/tls/generation
applied_generation=$(cat "$generation_file")
nginx -t
nginx -g 'daemon off;' &
master_pid=$!

watch_certificates() {
    applied=$applied_generation
    while kill -0 "$master_pid" 2>/dev/null; do
        sleep 5
        if ! current=$(cat "$generation_file"); then
            echo 'nginx: cannot read TLS generation; will retry' >&2
            continue
        fi
        if [ "$current" != "$applied" ]; then
            if nginx -t && nginx -s reload; then
                applied=$current
                echo 'nginx: renewed TLS certificate applied'
            else
                echo 'nginx: certificate reload failed; retaining running configuration' >&2
            fi
        fi
    done
}

watch_certificates &
watcher_pid=$!
stop() {
    kill "$watcher_pid" 2>/dev/null || true
    kill -QUIT "$master_pid" 2>/dev/null || true
    wait "$master_pid" 2>/dev/null || true
    exit 0
}
trap stop TERM INT
set +e
wait "$master_pid"
status=$?
kill "$watcher_pid" 2>/dev/null || true
wait "$watcher_pid" 2>/dev/null || true
exit "$status"
