"""Fetch one synthetic secret with Universal Auth and atomically deliver a file."""

import argparse
import os
from pathlib import Path
import sys

from client import atomic_write, load_json, machine_login, verify_access


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--identity-file", default="/state/infisical-dagu-identity.json")
    parser.add_argument("--output", default="/rendered/demo-secret")
    args = parser.parse_args()
    credentials = load_json(args.identity_file)
    url = os.environ.get("INFISICAL_URL", credentials.get("apiUrl", "http://infisical:8080"))
    value = verify_access(machine_login(url, credentials), credentials)
    output = Path(args.output)
    # Output contains only this value: Dagu's file provider must not receive dotenv syntax/newline.
    # Only the synthetic delivered value is world-readable inside this dedicated mount;
    # the machine client secret file stays 0600 and is never mounted into Dagu.
    atomic_write(output, value.encode("utf-8"), mode=0o644)
    if output.read_bytes() != value.encode("utf-8"):
        raise RuntimeError("Secret delivery verification failed")
    print("Secret file delivered; machine read, foreign-project denial and write denial verified.")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, ValueError, KeyError) as error:
        if isinstance(error, RuntimeError):
            print(str(error), file=sys.stderr)
        else:
            print("Infisical delivery failed: invalid local state or credential file", file=sys.stderr)
        sys.exit(1)
