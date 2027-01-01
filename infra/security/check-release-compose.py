#!/usr/bin/env python3
"""Refuse a rendered Compose configuration that is not fit for stage or production.

Usage: docker compose -f docker-compose.dev.yml -f docker-compose.vault.yml -f docker-compose.stage.yml \
         [-f docker-compose.prod.yml] --profile '*' config --format json | check-release-compose.py stage|prod

It finds a missing overlay file, a development mode or default that is left, a public address
without HTTPS, another address for the Admin identity server than the internal one, and a switch that is
on without the one it needs. Only names are printed, never a value: the input holds credentials.
"""
import json
import re
import sys

APPLICATION = ("identity-service", "opportunity-service", "competition-service", "contract-service",
               "notification-service", "audit-service", "config-service")
# Alone on their queues, or events are applied out of order (operations-runbooks.md 3.4).
ONE_COPY = ("opportunity-service", "competition-service", "contract-service")
# They finish the event in progress before they end (TD-004 item 5); Docker would cut them after 10 s.
DRAINS = ("identity-service", "opportunity-service", "competition-service", "contract-service", "audit-service")
# Placeholders that this repository publishes.
PLACEHOLDER = re.compile(r"change[-_]?me|(?:^|[:=/@ ])(?:dev|test|local)[-_][a-z]", re.IGNORECASE)
PUBLIC = {"identity-service": ("PUBLIC_APP_URL", "KEYCLOAK_PUBLIC_BASE_URL", "KEYCLOAK_ISSUER", "OIDC_REDIRECT_URI",
                               "ADMIN_PANEL_ORIGIN", "CORS_ORIGINS"),
          "admin-panel": ("ADMIN_PANEL_ORIGIN",),
          "frontend": ("NEXT_PUBLIC_API_BASE_URL",)}

# The Admin identity server is internal only (D-055). The panel derives its token address from the issuer
# and the services compare the issuer exactly, so any other value leaves every Admin command refused.
ADMIN_IDP = "http://keycloak-admin:8080"
ADMIN_ISSUER = f"{ADMIN_IDP}/realms/hamsu-admin"
INTERNAL = {**{(name, "ADMIN_OIDC_ISSUER"): ADMIN_ISSUER for name in
               ("identity-service", "opportunity-service", "competition-service", "contract-service", "config-service", "admin-panel")},
            ("admin-panel", "ADMIN_IDP_URL"): ADMIN_IDP,
            ("admin-panel", "ADMIN_OIDC_JWKS_URL"): f"{ADMIN_ISSUER}/protocol/openid-connect/certs"}

# What the second switch does cannot be made good later, so the first one never runs without it: the record of
# an established allocation is written from its event only (D-291).
RECORD = ("contract-service", "ALLOCATION_RECORD_CONSUMER_ENABLED")
NEEDS = {("competition-service", "RESULT_CONFIRMATION_ENABLED"): RECORD, ("contract-service", "COUNTERPARTY_READ_ENABLED"): RECORD}

# Switched on for stage alone, each by a reviewed change of the stage file (D-299, D-362, D-363), with the words it
# may hold there. Production holds "false", and a missing setting is refused on both.
STAGE_SWITCHES = {("identity-service", "SYNTHETIC_PARTICIPATION_ENABLED"): ("false", "true"),
                  # One person's own identity check, never beside open test accounts.
                  ("identity-service", "IDENTITY_TEST_WINDOW_ENABLED"): ("false", "true"),
                  # The comparison of fee debts without the event consumer; "true" would start both.
                  ("identity-service", "FEE_DEBT_SYNC_ENABLED"): ("false", "comparison"),
                  ("competition-service", "PARTY_RESTRICTION_SYNC_ENABLED"): ("false", "true"),
                  ("opportunity-service", "STAGE_OPPORTUNITY_REVIEW_ENABLED"): ("false", "true"),
                  ("admin-panel", "STAGE_OPPORTUNITY_REVIEW_ENABLED"): ("false", "true"),
                  ("opportunity-service", "DEAD_LETTER_REPLAY_ENABLED"): ("false", "true"),
                  ("competition-service", "DEAD_LETTER_REPLAY_ENABLED"): ("false", "true"),
                  # The result codes go to one test number, so production never has them on this way.
                  ("identity-service", "RESULT_CONFIRMATION_SMS_ENABLED"): ("false", "true"),
                  ("notification-service", "NOTIFICATION_RESULT_CONFIRMATION_SMS_ENABLED"): ("false", "true")}
# The clients of the financial calls: named on stage only (D-362 item 4), and there by exactly these names on both
# sides. Without them a service refuses every such call.
FINANCE_CLIENTS = {"COMPETITION_FINANCE_COMMAND": ("competition-service", "competition-finance-command"),
                   "CONTRACT_FINANCE_READ": ("contract-service", "contract-finance-read"),
                   "CONTRACT_COMMAND": ("contract-service", "contract-command")}
STAGE_NAMES = {("competition-service", "COMPETITION_INVOICE_READ_AUDIENCE"): "hamsu-competition-invoice-read",
               ("competition-service", "COMPETITION_INVOICE_READ_CLIENTS"): "svc-contract-service",
               **{(name, f"{prefix}_CLIENT_ID"): f"hamsu-admin-{client}"
                  for prefix, (service, client) in FINANCE_CLIENTS.items() for name in (service, "admin-panel")},
               **{(name, f"{prefix}_AUDIENCE"): f"hamsu-{client}"
                  for prefix, (service, client) in FINANCE_CLIENTS.items() for name in (service, "admin-panel")}}
# The event consumers of the two marketplace services start with a value. TD-004 approves exactly one, and it is
# declared for stage only; empty is off. They may run while test accounts take part (TD-006): an early cancellation
# is stored, and the order of events holds because each of the two runs once, which is checked below. That covers
# stage alone, and test accounts only beside both of them: an event sent before a queue exists is not kept for it.
CONSUMERS = ("opportunity-service", "competition-service")


def problems(services: dict, target: str) -> list[str]:
    found = []

    def environment(name: str) -> dict:
        return (services.get(name) or {}).get("environment") or {}

    for name in (*APPLICATION, "frontend", "admin-panel"):
        if environment(name).get("NODE_ENV") != "production":
            found.append(f"{name}: not in production mode")
    for name in ("keycloak", "keycloak-admin"):
        if (services.get(name, {}).get("command") or [""])[0] != "start":
            found.append(f"{name}: not in production mode")
    expected = {"stage": "stage", "prod": "production"}[target]
    for name in ("admin-panel", "admin-idp-bootstrap"):
        if environment(name).get("HAMSU_APP_ENV") != expected:
            found.append(f"{name}: HAMSU_APP_ENV is not {expected}")
        if environment(name).get("ADMIN_BOOTSTRAP_DEV_CREDENTIALS") != "false":
            found.append(f"{name}: development sign-in is not switched off")
    for name in ("identity-service", "opportunity-service", "competition-service", "contract-service"):
        if environment(name).get("HAMSU_APP_ENV") != expected:
            found.append(f"{name}: HAMSU_APP_ENV is not {expected}")
    for (name, key), words in STAGE_SWITCHES.items():
        if environment(name).get(key) not in (words if target == "stage" else ("false",)):
            found.append(f"{name}: {key} is missing or holds a word that is not allowed on {target}")
    if all(environment("identity-service").get(key) == "true" for key in ("IDENTITY_TEST_WINDOW_ENABLED", "SYNTHETIC_PARTICIPATION_ENABLED")):
        found.append("identity-service: IDENTITY_TEST_WINDOW_ENABLED is on while participation is open")
    for (name, key), value in STAGE_NAMES.items():
        if (environment(name).get(key) or "") != (value if target == "stage" else ""):
            found.append(f"{name}: {key} does not hold what {target} requires")
    for name in CONSUMERS:
        if environment(name).get("EVENT_DEDUP_TTL_SECONDS") not in (("", "604800") if target == "stage" else ("",)):
            found.append(f"{name}: EVENT_DEDUP_TTL_SECONDS is missing or holds a value that is not allowed on {target}")
    running = [name for name in CONSUMERS if environment(name).get("EVENT_DEDUP_TTL_SECONDS")]
    # TD-004 item 5: an event that a consumer could not apply has a way back from the first day.
    for name in running:
        if environment(name).get("DEAD_LETTER_REPLAY_ENABLED") != "true":
            found.append(f"{name}: runs its event consumer without DEAD_LETTER_REPLAY_ENABLED")
    if environment("identity-service").get("SYNTHETIC_PARTICIPATION_ENABLED") != "false" and len(running) < len(CONSUMERS):
        found.append("identity-service: SYNTHETIC_PARTICIPATION_ENABLED is on without both event consumers")
    # The panel and the service open the decision together, and an approval sent before a queue exists is lost for it.
    review = {environment(name).get("STAGE_OPPORTUNITY_REVIEW_ENABLED") for name in ("opportunity-service", "admin-panel")}
    if len(review) > 1:
        found.append("admin-panel: STAGE_OPPORTUNITY_REVIEW_ENABLED differs from the one of opportunity-service")
    if "true" in review and len(running) < len(CONSUMERS):
        found.append("opportunity-service: STAGE_OPPORTUNITY_REVIEW_ENABLED is on without both event consumers")
    for name in DRAINS:
        if (services.get(name) or {}).get("stop_grace_period") != "30s":
            found.append(f"{name}: has no stop grace period of 30 s")
    for name in (*APPLICATION, "kong"):
        copies = 2 if target == "prod" and name not in ONE_COPY else 1
        if ((services.get(name, {}).get("deploy") or {}).get("replicas") or 1) != copies:
            found.append(f"{name}: does not run {copies} time(s)")
    for name, keys in PUBLIC.items():
        for key in keys:
            addresses = (environment(name).get(key) or "").split(",")
            if not all(re.match(r"https://(?!localhost|127\.)[^/]", address.strip()) for address in addresses):
                found.append(f"{name}: {key} is not an HTTPS address")
    # Pages that send marketplace commands are approved for stage only (D-299).
    pages = ((services.get("frontend") or {}).get("build") or {}).get("args") or {}
    if target == "prod" and pages.get("NEXT_PUBLIC_MARKET_PREVIEW") != "0":
        found.append("frontend: NEXT_PUBLIC_MARKET_PREVIEW is not 0")
    for (name, key), address in INTERNAL.items():
        if environment(name).get(key) != address:
            found.append(f"{name}: {key} is not the internal address of the Admin identity server")
    for (name, key), (other, needed) in NEEDS.items():
        if environment(name).get(key) == "true" and environment(other).get(needed) != "true":
            found.append(f"{name}: {key} is on without {needed}")
    for name, service in services.items():
        for key, value in environment(name).items():
            if key == "REGISTRATION_TEST_MAILBOXES":
                continue  # Addresses, and "test-" or "dev_" is a usual beginning of one.
            if PLACEHOLDER.search(str(value or "")):
                found.append(f"{name}: {key} holds a published placeholder")
        for part in ("command", "entrypoint"):
            if any(PLACEHOLDER.search(str(item)) for item in service.get(part) or []):
                found.append(f"{name}: {part} holds a published placeholder")
    return sorted(found)


if __name__ == "__main__":
    if len(sys.argv) != 2 or sys.argv[1] not in ("stage", "prod"):
        sys.exit(__doc__)
    result = problems(json.load(sys.stdin).get("services") or {}, sys.argv[1])
    for line in result:
        print(f"release-compose: {line}")
    print(f"release-compose: {'FAIL' if result else 'PASS'} target={sys.argv[1]}")
    sys.exit(1 if result else 0)
