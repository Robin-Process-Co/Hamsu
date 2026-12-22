#!/usr/bin/env python3
"""Stop revoked secret values from coming back through a .env file.

  check <env-file>              exit 1 if the file holds any revoked value
  restore <backup-env> <target> copy a backup .env over <target>, keeping the target's current
                                value for every variable whose backup value is revoked; fail if
                                no non-revoked current value exists

Values are compared only as SHA-256 fingerprints and are never printed.
"""
import hashlib
import os
import sys
import tempfile

FINGERPRINTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "revoked-secret-fingerprints.txt")


def fail(message):
    print(f"env_revoked_guard: FAIL - {message}")
    sys.exit(1)


def load_revoked():
    revoked = set()
    with open(FINGERPRINTS, encoding="utf-8") as handle:
        for raw in handle:
            line = raw.split("#", 1)[0].strip()
            if not line:
                continue
            name, fingerprint = line.split()
            if not fingerprint.startswith("sha256:") or len(fingerprint) != 71:
                fail(f"malformed fingerprint entry for {name}")
            revoked.add((name, fingerprint[7:]))
    return revoked


def parse(text):
    values = {}
    for line in text.split("\n"):
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def fingerprint(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def revoked_keys(values, revoked):
    return sorted(key for key, value in values.items() if (key, fingerprint(value)) in revoked)


def main():
    if len(sys.argv) < 3 or sys.argv[1] not in ("check", "restore"):
        print(__doc__)
        sys.exit(2)
    revoked = load_revoked()
    if sys.argv[1] == "check":
        with open(sys.argv[2], encoding="utf-8") as handle:
            bad = revoked_keys(parse(handle.read()), revoked)
        if bad:
            fail(f"{sys.argv[2]} holds revoked values for {', '.join(bad)}")
        print("env_revoked_guard: PASS")
        return
    backup, target = sys.argv[2], sys.argv[3]
    with open(backup, encoding="utf-8") as handle:
        backup_text = handle.read()
    current = {}
    if os.path.exists(target):
        with open(target, encoding="utf-8") as handle:
            current = parse(handle.read())
    bad = set(revoked_keys(parse(backup_text), revoked))
    lines = []
    for line in backup_text.split("\n"):
        key = line.split("=", 1)[0].strip() if "=" in line else ""
        if key in bad:
            keep = current.get(key)
            if keep is None or (key, fingerprint(keep)) in revoked:
                fail(f"backup holds a revoked {key} and no current replacement exists")
            line = f"{key}={keep}"
        lines.append(line)
    directory = os.path.dirname(os.path.abspath(target))
    fd, tmp = tempfile.mkstemp(dir=directory, prefix=".env.restore.")
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines))
    stat = os.stat(backup)
    os.chmod(tmp, stat.st_mode & 0o777)
    os.replace(tmp, target)
    kept = ", ".join(sorted(bad)) or "none"
    print(f"env_revoked_guard: restored {backup} keeping current values for: {kept}")


if __name__ == "__main__":
    main()
