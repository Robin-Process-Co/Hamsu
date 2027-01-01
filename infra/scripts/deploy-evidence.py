#!/usr/bin/env python3
"""Decides whether a release may use the finished main run of CI or of the dependency checks for its commit.

  deploy-evidence.py <workflow file> [artifact ...]

Prints `proven <run id>`, or `run <reason>`: then the release runs the whole workflow itself. Everything
that is missing, unclear or unreadable means `run`; nothing here can make a check pass. Environment:
REPOSITORY, RELEASE_SHA, GITHUB_SHA (the commit whose workflow files this release uses) and GH_TOKEN for gh.
"""
import json
import os
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

# New advisories appear daily, so an older result is not used (D-132).
MAX_AGE = timedelta(hours=24)
# Runs for pull requests only: it reads a server and is skipped on main and in a release alike.
MAY_BE_SKIPPED = {"verify-vps-otp-schema-readonly"}
EVENTS = {"push", "schedule", "workflow_dispatch"}


class NotProven(Exception):
    pass


def need(condition, reason):
    if not condition:
        raise NotProven(reason)


def when(text):
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


def newest_run(listing, repository, workflow, sha):
    """The newest run for the commit on main, whatever its result: a later failure counts."""
    need(listing["total_count"] == len(listing["workflow_runs"]), "the list of runs is not complete")
    runs = [
        r for r in listing["workflow_runs"]
        if r["head_sha"] == sha and r["head_branch"] == "main" and r["event"] in EVENTS
        and (r.get("head_repository") or {}).get("full_name") == repository
        and r["path"] == f".github/workflows/{workflow}"
    ]
    need(runs, "no main run for this commit")
    # Not created_at: a rerun keeps that one.
    return max(runs, key=lambda r: (when(r["run_started_at"]), r["id"]))


def check_exceptions(files, now):
    """An exception that ended after the scan would fail a scan of today, so the older result is not used."""
    def dates(node):
        if isinstance(node, dict):
            for key, value in node.items():
                if key == "expires_at":
                    yield value
                else:
                    yield from dates(value)
        elif isinstance(node, list):
            for value in node:
                yield from dates(value)

    for name, content in files:
        need("expires_at" in content, f"{name} names no end")
        need(all(when(value) > now for value in dates(content)), f"an exception in {name} has ended")


def check_run(run, jobs, artifacts, wanted, now):
    need(run["status"] == "completed", "the newest run is not finished")
    need(run["conclusion"] == "success", "the newest run did not succeed")
    rows = jobs["jobs"]
    need(rows and jobs["total_count"] == len(rows), "the list of jobs is not complete")
    for job in rows:
        skipped = job["conclusion"] == "skipped" and job["name"] in MAY_BE_SKIPPED
        need(job["status"] == "completed" and (job["conclusion"] == "success" or skipped), f"job {job['name']} did not succeed")
    # A rerun repeats single jobs only, so the age is that of the oldest one.
    oldest = min(when(job["completed_at"]) for job in rows)
    need(timedelta(0) <= now - oldest <= MAX_AGE, "the result is older than 24 hours")
    for name in wanted:
        found = [a for a in artifacts["artifacts"] if a["name"] == name and not a["expired"]]
        need(len(found) == 1, f"artifact {name} is not available once")
    return run["id"]


def decide(get, repository, workflow, sha, workflow_sha, wanted, now, exceptions=()):
    # An older commit would be tested with other workflow files than those of its own run.
    need(sha == workflow_sha, "the commit is not the head of main")
    check_exceptions(exceptions, now)
    run = newest_run(get(f"actions/workflows/{workflow}/runs?head_sha={sha}&per_page=100"), repository, workflow, sha)
    jobs = get(f"actions/runs/{run['id']}/jobs?filter=latest&per_page=100")
    artifacts = get(f"actions/runs/{run['id']}/artifacts?per_page=100") if wanted else {"artifacts": []}
    return check_run(run, jobs, artifacts, wanted, now)


def main():
    workflow, *wanted = sys.argv[1:]
    repository = os.environ["REPOSITORY"]

    def get(path):
        answer = subprocess.run(["gh", "api", f"repos/{repository}/{path}"], capture_output=True, text=True, timeout=60, check=True)
        return json.loads(answer.stdout)

    try:
        security = Path(__file__).resolve().parents[1] / "security"
        exceptions = [(f.name, json.loads(f.read_text(encoding="utf-8"))) for f in sorted(security.glob("*exception*.json"))]
        found = decide(get, repository, workflow, os.environ["RELEASE_SHA"], os.environ["GITHUB_SHA"], wanted, datetime.now(timezone.utc), exceptions)
        print(f"proven {int(found)}")
    except NotProven as reason:
        print(f"run {reason}")
    except Exception as error:  # noqa: BLE001 - any doubt means the full run; the text of an answer is not printed
        print(f"run the evidence could not be read ({type(error).__name__})")


if __name__ == "__main__":
    main()
