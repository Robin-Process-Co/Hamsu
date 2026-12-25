#!/usr/bin/env python3
"""Refuse a rendered Compose configuration in which a financial capability is not switched off.

Usage: docker compose ... config --format json | check-financial-switches.py [repository root]

No financial capability is approved for activation. A release is refused when
- a service gets a FINANCIAL_* value other than empty or "false";
- a service reads a FINANCIAL_*_ENABLED switch in its source that Compose does not set to "false"
  for it: an absent switch is off in the code, but nothing then shows that this was intended;
- EVENT_DEDUP_TTL_SECONDS has a value: none is approved, and event consumers start with one.
Only names are printed, never a value: the input holds credentials.
"""
import json
import re
import sys
from pathlib import Path

READS = re.compile(r"""(?:process\.env\.|["'])(FINANCIAL_[A-Z_]+_ENABLED)\b""")


def problems(services: dict, root: Path) -> list[str]:
    found = []
    environment = {}
    for name, service in services.items():
        env = service.get("environment") or {}
        if not isinstance(env, dict):
            env = dict((str(item).split("=", 1) + [""])[:2] for item in env)
        environment[name] = {key: "" if value is None else str(value) for key, value in env.items()}
        for key, value in environment[name].items():
            if key.startswith("FINANCIAL_") and value not in ("", "false"):
                found.append(f"{name}: {key} is not off")
            if key == "EVENT_DEDUP_TTL_SECONDS" and value != "":
                found.append(f"{name}: {key} has a value, and none is approved")
    for source in sorted((root / "services").glob("*/src")):
        name = source.parent.name
        switches = {key for path in source.rglob("*.ts") for key in READS.findall(path.read_text(encoding="utf-8"))}
        for key in sorted(switches):
            if environment.get(name, {}).get(key) != "false":
                found.append(f'{name}: {key} is not declared as "false"')
    return found


if __name__ == "__main__":
    rendered = json.load(sys.stdin).get("services") or {}
    if not rendered:
        sys.exit("financial_switches: FAIL - no service in the configuration")
    errors = problems(rendered, Path(sys.argv[1] if len(sys.argv) > 1 else "."))
    for error in errors:
        print(f"financial_switches: FAIL - {error}", file=sys.stderr)
    if errors:
        sys.exit(1)
    print(f"financial_switches: OK services={len(rendered)}")
