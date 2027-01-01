#!/usr/bin/env python3
"""Decides whether a finished run of CI covers a commit of main. Never for the security checks.

  deploy-evidence.py <workflow file> [artifact ...]

Prints `proven <run id>`, or `run <reason>`: then the caller, a push to main or a release, runs the whole workflow
itself. Everything that is missing, unclear or unreadable means `run`; nothing here can make a check pass.
What was decided, and on which evidence, goes to the log and to the summary of the run.

Two runs can prove a commit: the run of the pull request that was merged, if it tested exactly the files of
this commit, or the run on main. A run on main that failed, also in a single job so far, always wins. Environment:
REPOSITORY, RELEASE_SHA, GITHUB_SHA (the commit whose workflow files the caller uses) and GH_TOKEN for gh.
"""
import json
import os
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from urllib.parse import quote

# CI also depends on things outside the commit, such as base images and the runner.
MAX_AGE = timedelta(hours=24)
# Runs for pull requests only: it reads a server and is skipped on main and in a release alike.
MAY_BE_SKIPPED = {"verify-vps-otp-schema-readonly"}
# The workflow that a push to main starts. It calls the one of the pull requests, so its jobs carry this prefix.
ON_MAIN, PREFIX = {"ci.yml": "ci-main.yml"}, "ci / "
EVENTS = {"push", "schedule", "workflow_dispatch"}
GOOD_SO_FAR = {"success", "skipped"}


class NotProven(Exception):
    pass


def need(condition, reason):
    if not condition:
        raise NotProven(reason)


def when(text):
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


def newest_run(listing, repository, workflow, sha, wanted):
    """The newest run for the commit, whatever its result: a later failure counts. None if there is none."""
    need(listing["total_count"] == len(listing["workflow_runs"]), "the list of runs is not complete")
    runs = [
        r for r in listing["workflow_runs"]
        if r["head_sha"] == sha and wanted(r)
        and (r.get("head_repository") or {}).get("full_name") == repository
        and r["path"] == f".github/workflows/{workflow}"
    ]
    # Not created_at: a rerun keeps that one.
    return max(runs, key=lambda r: (when(r["run_started_at"]), r["id"]), default=None)


def merged_head(get, repository, sha, record):
    """The head commit and branch of the merged pull request, if its run tested exactly the files of the commit.

    A run tests the head merged with the target branch of its pull request, and takes its jobs from that merge.
    With main as the target, and main contained in the head, that is the head itself: equal trees mean equal
    files, the workflow files included. A finished run no longer names its pull request. So no other pull
    request may ever have come from this branch, and this one may never have had another target.
    """
    commit = get(f"git/commits/{sha}")
    parents = [p["sha"] for p in commit["parents"]]
    need(len(parents) == 2, "the commit is not the merge of one pull request")
    base, head = parents
    need(get(f"git/commits/{head}")["tree"]["sha"] == commit["tree"]["sha"], "the pull request had other files than the commit")
    need(get(f"compare/{base}...{head}")["behind_by"] == 0, "the pull request did not contain main")
    merged = [p for p in get(f"commits/{sha}/pulls?per_page=100") if p["merge_commit_sha"] == sha and p["merged_at"]]
    need(len(merged) == 1, "the pull request of the commit is not clear")
    pull = merged[0]
    branch = pull["head"]["ref"]
    need((pull["head"].get("repo") or {}).get("full_name") == repository and pull["head"]["sha"] == head, "the pull request has another head")
    owner = repository.split("/")[0]
    same_branch = get(f"pulls?state=all&per_page=100&head={quote(owner + ':' + branch, safe='')}")
    need([p["number"] for p in same_branch] == [pull["number"]], "another pull request came from the same branch")
    events = get(f"issues/{pull['number']}/timeline?per_page=100")
    need(len(events) < 100, "the history of the pull request is not complete")
    need(pull["base"]["ref"] == "main" and not any("base" in e["event"] for e in events), "the pull request had another target than main")
    record.update({"source pull request": pull["number"], "tested commit": head, "tree of both commits": commit["tree"]["sha"]})
    return head, branch


def check_run(run, jobs, artifacts, wanted, now, record):
    need(run["status"] == "completed", "the newest run is not finished")
    need(run["conclusion"] == "success", "the newest run did not succeed")
    rows = jobs["jobs"]
    need(rows and jobs["total_count"] == len(rows), "the list of jobs is not complete")
    for job in rows:
        skipped = job["conclusion"] == "skipped" and job["name"].removeprefix(PREFIX) in MAY_BE_SKIPPED
        need(job["status"] == "completed" and (job["conclusion"] == "success" or skipped), f"job {job['name']} did not succeed")
    # A rerun repeats single jobs only, so the age is that of the oldest one.
    oldest = min(when(job["completed_at"]) for job in rows)
    need(timedelta(0) <= now - oldest <= MAX_AGE, "the result is older than 24 hours")
    for name in wanted:
        found = [a for a in artifacts["artifacts"] if a["name"] == name and not a["expired"]]
        need(len(found) == 1, f"artifact {name} is not available once")
        record[f"artifact {name}"] = f"{found[0]['id']} {found[0].get('digest')}"
    record.update({"run": run["id"], "attempt": run["run_attempt"], "workflow": run["path"], "event": run["event"], "jobs": len(rows)})
    return run["id"]


def decide(get, repository, workflow, sha, workflow_sha, wanted, now, record):
    # An older commit would be tested with other workflow files than those of its own run.
    need(sha == workflow_sha, "the commit is not the head of main")

    def runs_of(name, commit, kind):
        return newest_run(get(f"actions/workflows/{name}/runs?head_sha={commit}&per_page=100"), repository, name, commit, kind)

    def jobs_of(run):
        return get(f"actions/runs/{run['id']}/jobs?filter=latest&per_page=100")

    def proven(run):
        artifacts = get(f"actions/runs/{run['id']}/artifacts?per_page=100") if wanted else {"artifacts": []}
        return check_run(run, jobs_of(run), artifacts, wanted, now, record)

    main_run = runs_of(ON_MAIN[workflow], sha, lambda r: r["head_branch"] == "main" and r["event"] in EVENTS)
    if main_run:
        so_far = jobs_of(main_run)
        need(so_far["total_count"] == len(so_far["jobs"]), "the list of jobs is not complete")
        bad = [j["name"] for j in so_far["jobs"] if j["status"] == "completed" and j["conclusion"] not in GOOD_SO_FAR]
        need(not bad and main_run["conclusion"] in (None, "success"), "the newest run on main did not succeed")
        # While jobs are repeated, their earlier failure is no longer in the list.
        need(main_run["status"] == "completed" or main_run["run_attempt"] == 1, "a repeated run on main is not finished")
    # The pull request first, so that the answer stays the same while the run on main comes to its end.
    try:
        head, branch = merged_head(get, repository, sha, record)
        run = runs_of(workflow, head, lambda r: r["event"] == "pull_request" and r["head_branch"] == branch)
        need(run, "no run of the pull request")
        return proven(run)
    except NotProven as reason:
        record.clear()
        need(main_run, f"no main run for this commit; {reason}")
        return proven(main_run)


def report(record):
    lines = [f"- {name}: {value}" for name, value in record.items()]
    print("\n".join(lines), file=sys.stderr)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
            summary.write("\n".join(["### CI evidence", *lines, ""]))


def main():
    workflow, *wanted = sys.argv[1:]
    if workflow == "dependency-security.yml":
        sys.exit("the security checks run with every release")
    repository = os.environ["REPOSITORY"]

    def get(path):
        answer = subprocess.run(["gh", "api", f"repos/{repository}/{path}"], capture_output=True, text=True, timeout=60, check=True)
        return json.loads(answer.stdout)

    sha, record = os.environ["RELEASE_SHA"], {}
    try:
        found = decide(get, repository, workflow, sha, os.environ["GITHUB_SHA"], wanted, datetime.now(timezone.utc), record)
        answer = f"proven {int(found)}"
    except NotProven as reason:
        answer, record = f"run {reason}", {}
    except Exception as error:  # noqa: BLE001 - any doubt means the full run; the text of an answer is not printed
        answer, record = f"run the evidence could not be read ({type(error).__name__})", {}
    report({"decision": answer, "commit": sha, **record})
    print(answer)


if __name__ == "__main__":
    main()
