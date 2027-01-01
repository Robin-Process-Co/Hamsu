#!/usr/bin/env python3
"""Refuse a rendered Compose configuration in which a financial capability is not switched off.

Usage: docker compose ... config --format json | check-financial-switches.py [--source <repository root>]

No financial capability is approved for activation. One exception: the payment of a synthetic invoice on stage
(D-362 item 4), which is exactly the three settings in STAGE_PAYMENT and only for a service whose own HAMSU_APP_ENV is
"stage", where it acts for listed test accounts only. A release is refused when
- a service gets any other FINANCIAL_* value than empty or "false";
- with --source: the source of a component names a FINANCIAL_*_ENABLED switch, in whatever way, that
  Compose does not set to "false" for it. An absent switch is off in the code, but nothing then shows
  that this was intended. CI runs this on the exact commit; the server does not, because a file that
  a later release removed can still lie there;
- with --source: a Dockerfile of a service names one of these settings;
- EVENT_DEDUP_TTL_SECONDS has a value, except the approved one in the two services it is approved for (TD-004):
  event consumers start with it.
Only names are printed, never a value: the input holds credentials.
"""
import json
import re
import sys
from pathlib import Path

SWITCH = re.compile(r"\bFINANCIAL_(?:[A-Z0-9_]+_)?ENABLED\b")
RETENTION = {(name, "604800") for name in ("opportunity-service", "competition-service")}
STAGE_PAYMENT = {("contract-service", "FINANCIAL_PAYMENT_PUBLISHER_ENABLED"): "true",
                 ("contract-service", "FINANCIAL_PAYMENT_REQUIRED_QUEUES"): "competition-service.inbox",
                 ("competition-service", "FINANCIAL_PAYMENT_EVENTS_ENABLED"): "true"}
CODE = {".ts", ".tsx", ".js", ".cjs", ".mjs"}


def switches(source: Path) -> set[str]:
    return {key for path in source.rglob("*") if path.suffix in CODE and ".test." not in path.name
            for key in SWITCH.findall(path.read_text(encoding="utf-8"))}


def allowed_on_stage(name: str, environment: dict, key: str) -> bool:
    return environment.get("HAMSU_APP_ENV") == "stage" and STAGE_PAYMENT.get((name, key), "") == environment.get(key) != ""


def problems(services: dict, root: "Path | None") -> list[str]:
    found = []
    environment = {}
    for name, service in services.items():
        env = service.get("environment") or {}
        if not isinstance(env, dict):
            env = dict((str(item).split("=", 1) + [""])[:2] for item in env)
        environment[name] = {key: "" if value is None else str(value) for key, value in env.items()}
        for key, value in environment[name].items():
            if key.startswith("FINANCIAL_") and value not in ("", "false") and not allowed_on_stage(name, environment[name], key):
                found.append(f"{name}: {key} is not off")
            if key == "EVENT_DEDUP_TTL_SECONDS" and value != "" and (name, value) not in RETENTION:
                found.append(f"{name}: {key} has a value that is not approved")
    if root is None:
        return found
    sources = {path.parent.name: path for path in sorted((root / "services").glob("*/src"))}
    if not sources:
        return found + ["no service source found"]
    sources |= {"admin-panel": root / "admin/src", "frontend": root / "frontend/src"}
    for name, source in sources.items():
        for key in sorted(switches(source)):
            if environment.get(name, {}).get(key) != "false" and not allowed_on_stage(name, environment.get(name, {}), key):
                found.append(f'{name}: {key} is not declared as "false"')
    # Which services a shared package would switch is not visible here, so it may name none.
    for source in sorted((root / "packages").glob("*/src")):
        found += [f"package {source.parent.name}: {key} belongs in a service" for key in sorted(switches(source))]
    # A value in an image would not be visible in the rendered configuration.
    for dockerfile in sorted((root / "services").glob("*/Dockerfile")) + [root / "admin/Dockerfile"]:
        if dockerfile.is_file() and re.search(r"FINANCIAL_|EVENT_DEDUP_TTL_SECONDS", dockerfile.read_text(encoding="utf-8")):
            found.append(f"image {dockerfile.parent.name}: a financial setting belongs in the Compose configuration")
    return found


if __name__ == "__main__":
    arguments = sys.argv[1:]
    if arguments and (len(arguments) != 2 or arguments[0] != "--source"):
        sys.exit("usage: check-financial-switches.py [--source <repository root>]")
    try:
        rendered = json.load(sys.stdin).get("services") or {}
    except ValueError:
        sys.exit("financial_switches: FAIL - Compose could not render the configuration")
    if not rendered:
        sys.exit("financial_switches: FAIL - no service in the configuration")
    errors = problems(rendered, Path(arguments[1]) if arguments else None)
    for error in errors:
        print(f"financial_switches: FAIL - {error}", file=sys.stderr)
    if errors:
        sys.exit(1)
    print(f"financial_switches: OK services={len(rendered)}")
