#!/usr/bin/env python3
"""Decides whether a regular window of the stage host releases the head of main (stage-window.yml).

Prints `release <sha>`, or `nothing <reason>` when this window has nothing to do. Ends with an error when a person has
to look first: the last release did not end well, or what runs on the host cannot be told. Nothing is released then.
Environment: REPOSITORY, GITHUB_SHA, GITHUB_RUN_ID, STAGE_WINDOW and GH_TOKEN for gh.
"""
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone

WINDOWS = ((6, 30), (18, 30))  # UTC, as in stage-window.yml
# GitHub may start a scheduled run late. A window that is long over is left out.
LATEST = timedelta(minutes=90)
BY_HAND, REGULAR = "deploy-vps.yml", "stage-window.yml"
TITLE = re.compile(r"deploy-vps (stage|development) ([0-9a-f]{40})")


class Stop(Exception):
    """A person has to look first."""


class Nothing(Exception):
    """This window has nothing to do."""


def since_window(now):
    starts = [now.replace(hour=h, minute=m, second=0, microsecond=0) - timedelta(days=d) for h, m in WINDOWS for d in (0, 1)]
    return min(now - start for start in starts if start <= now)


def runs_of(get, workflow, own):
    runs = get(f"actions/workflows/{workflow}/runs?branch=main&per_page=50")["workflow_runs"]
    return [{**run, "by": workflow} for run in runs if run["id"] != own]


def on_the_host(get, runs):
    """The commit of the newest release that began on the stage host. It must have ended well."""
    newest = None
    for run in sorted(runs, key=lambda r: r["updated_at"], reverse=True):
        # A run that ended before that release began cannot hold a newer one.
        if newest and run["updated_at"] < newest[0]:
            break
        # Every repetition: a later one that skipped the release must not hide how an earlier one ended.
        answer = get(f"actions/runs/{run['id']}/jobs?filter=all&per_page=100")
        if answer["total_count"] != len(answer["jobs"]):
            raise Stop("the list of jobs is not complete")
        # A skipped one never reached the host.
        jobs = [job for job in answer["jobs"] if job["name"] in ("deploy", "release / deploy") and job["conclusion"] != "skipped"]
        if not jobs:
            continue
        if run["by"] == REGULAR:
            sha = run["head_sha"]
        else:
            # A dispatched run names its commit in its title only: its own head is the one of main at that time.
            title = TITLE.fullmatch(run["display_title"])
            if not title:
                raise Stop("a release does not name its commit")
            if title[1] == "development":
                continue
            sha = title[2]
        last = max(jobs, key=lambda job: job["started_at"])
        if not newest or last["started_at"] > newest[0]:
            newest = (last["started_at"], last["conclusion"], sha)
    if not newest:
        raise Stop("no finished release is known")
    if newest[1] != "success":
        raise Stop("the newest release did not succeed")
    return newest[2]


def decide(get, sha, own, switch, now):
    if switch != "open":
        raise Nothing("the windows are not open")
    if since_window(now) > LATEST:
        raise Nothing("the window is over")
    runs = runs_of(get, BY_HAND, own) + runs_of(get, REGULAR, own)
    if any(run["status"] != "completed" for run in runs):
        raise Nothing("another release is active")
    running = on_the_host(get, runs)
    if running == sha:
        raise Nothing("this commit already runs there")
    change = get(f"compare/{running}...{sha}")
    if change["status"] != "ahead":
        raise Stop("the running commit is not an older one of main")
    files = change["files"]
    # The answer names 300 files at most; then it is a release in any case.
    if len(files) < 300 and all(f["filename"].startswith("Docs/") and f.get("previous_filename", "Docs/").startswith("Docs/") for f in files):
        raise Nothing("only documents have changed")


def main():
    repository, sha = os.environ["REPOSITORY"], os.environ["GITHUB_SHA"]

    def get(path):
        answer = subprocess.run(["gh", "api", f"repos/{repository}/{path}"], capture_output=True, text=True, timeout=60, check=True)
        return json.loads(answer.stdout)

    try:
        decide(get, sha, int(os.environ["GITHUB_RUN_ID"]), os.environ.get("STAGE_WINDOW", ""), datetime.now(timezone.utc))
        print(f"release {sha}")
    except Nothing as reason:
        print(f"nothing {reason}")
    except Stop as reason:
        print(f"FAIL: {reason}; nothing is released")
        sys.exit(1)
    except Exception as error:  # noqa: BLE001 - the text of an answer is not printed
        print(f"FAIL: the earlier releases could not be read ({type(error).__name__}); nothing is released")
        sys.exit(1)


if __name__ == "__main__":
    main()
