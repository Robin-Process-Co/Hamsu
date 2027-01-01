#!/usr/bin/env python3
"""Checks deploy-evidence.py with made-up answers, and the conditions of ci-main.yml and deploy-vps.yml for every outcome."""
import copy
import importlib.util
import itertools
import os
import re
import subprocess
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

import yaml

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("evidence", HERE / "deploy-evidence.py")
evidence = importlib.util.module_from_spec(spec)
spec.loader.exec_module(evidence)

REPO, SHA, BASE, HEAD, NOW = "owner/repo", "a" * 40, "c" * 40, "d" * 40, datetime(2027, 1, 1, 12, tzinfo=timezone.utc)
stamp = lambda hours: (NOW - timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")


def run(**changes):
    return {"id": 7, "head_sha": SHA, "head_branch": "main", "event": "push", "path": ".github/workflows/ci-main.yml", "status": "completed",
            "conclusion": "success", "run_attempt": 1, "run_started_at": stamp(2), "head_repository": {"full_name": REPO}, **changes}


def pull(**changes):
    return run(**{"id": 3, "head_sha": HEAD, "head_branch": "feature", "event": "pull_request", "path": ".github/workflows/ci.yml", **changes})


def request(number=4, **changes):
    return {"number": number, "merge_commit_sha": SHA, "merged_at": stamp(2), "base": {"ref": "main"},
            "head": {"ref": "feature", "sha": HEAD, "repo": {"full_name": REPO}}, **changes}


def job(name="build", conclusion="success", hours=1, status="completed"):
    return {"name": name, "conclusion": conclusion, "status": status, "completed_at": stamp(hours)}


class Evidence(unittest.TestCase):
    def decide(self, runs=None, jobs=None, artifacts=None, pulls=(), pull_jobs=None, parents=(BASE, HEAD), head_tree="t", behind=0,
               merged=None, same_branch=None, events=("committed", "merged", "closed"), **changes):
        runs = [run()] if runs is None else runs
        jobs = [job("ci / build"), job("ci / verify-vps-otp-schema-readonly", "skipped")] if jobs is None else jobs
        artifacts = [{"name": "jar", "expired": False, "id": 70, "digest": "sha256:main"}] if artifacts is None else artifacts
        pull_jobs = [job(), job("verify-vps-otp-schema-readonly")] if pull_jobs is None else pull_jobs
        answers = {
            f"actions/workflows/ci-main.yml/runs?head_sha={SHA}&": {"total_count": changes.pop("run_total", len(runs)), "workflow_runs": runs},
            f"actions/workflows/ci.yml/runs?head_sha={HEAD}&": {"total_count": len(pulls), "workflow_runs": list(pulls)},
            f"git/commits/{SHA}": {"tree": {"sha": "t"}, "parents": [{"sha": p} for p in parents]},
            f"git/commits/{HEAD}": {"tree": {"sha": head_tree}, "parents": []},
            f"compare/{BASE}...{HEAD}": {"behind_by": behind},
            f"commits/{SHA}/pulls": [request()] if merged is None else merged,
            "pulls?state=all&per_page=100&head=owner%3Afeature": [request()] if same_branch is None else same_branch,
            "issues/4/timeline": [{"event": e} for e in events],
            "actions/runs/3/jobs": {"total_count": len(pull_jobs), "jobs": pull_jobs},
            "actions/runs/3/artifacts": {"artifacts": [{"name": "jar", "expired": False, "id": 30, "digest": "sha256:pull"}]},
        }
        rest = {"jobs": {"total_count": changes.pop("job_total", len(jobs)), "jobs": jobs}, "artifacts": {"artifacts": artifacts}}

        def get(path):
            found = [v for k, v in answers.items() if path.startswith(k)]
            return copy.deepcopy(found[0] if found else rest[path.split("?")[0].rsplit("/", 1)[1]])

        self.record = {}
        return evidence.decide(get, REPO, "ci.yml", SHA, changes.get("workflow_sha", SHA), ["jar"], NOW, self.record)

    def refused(self, text, **case):
        with self.assertRaisesRegex(evidence.NotProven, text):
            self.decide(**case)

    def test_a_fresh_complete_main_run_is_used(self):
        self.assertEqual(self.decide(), 7)

    def test_other_runs_do_not_count(self):
        for changes in ({"head_sha": "b" * 40}, {"head_branch": "feature"}, {"event": "pull_request"}, {"path": ".github/workflows/ci.yml"},
                        {"head_repository": {"full_name": "fork/repo"}}, {"head_repository": None}):
            with self.subTest(changes):
                self.refused("no main run", runs=[run(**changes)])
        self.refused("no main run", runs=[])

    def test_the_merged_pull_request_with_the_same_files_is_used(self):
        self.assertEqual(self.decide(runs=[], pulls=[pull()]), 3)
        # The same answer before and after the end of the run on main: it is asked twice in a release.
        running = {"runs": [run(status="in_progress", conclusion=None)], "jobs": [job(), job("late", None, status="in_progress")]}
        self.assertEqual(self.decide(pulls=[pull()], **running), 3)
        self.assertEqual(self.decide(pulls=[pull()]), 3)

    def test_the_record_names_what_was_used(self):
        self.decide(pulls=[pull()])
        self.assertEqual(self.record, {"source pull request": 4, "tested commit": HEAD, "tree of both commits": "t", "artifact jar": "30 sha256:pull",
                                       "run": 3, "attempt": 1, "workflow": ".github/workflows/ci.yml", "event": "pull_request", "jobs": 2})
        # Nothing of a pull request that proves nothing stays beside the run on main.
        self.decide(pulls=[pull()], pull_jobs=[job(hours=24.1)])
        self.assertEqual(self.record, {"artifact jar": "70 sha256:main", "run": 7, "attempt": 1, "workflow": ".github/workflows/ci-main.yml", "event": "push", "jobs": 2})

    def test_the_run_on_main_asks_while_it_runs_itself(self):
        asking = {"runs": [run(status="in_progress", conclusion=None)], "jobs": [job("evidence", None, status="in_progress")]}
        self.assertEqual(self.decide(pulls=[pull()], **asking), 3)
        self.refused("not finished", **asking)
        self.refused("repeated run on main", pulls=[pull()], runs=[run(status="in_progress", conclusion=None, run_attempt=2)], jobs=asking["jobs"])

    def test_a_run_on_main_that_repeated_nothing_proves_nothing_by_itself(self):
        reused = [job("evidence"), job("ci", "skipped"), job("covered")]
        self.assertEqual(self.decide(pulls=[pull()], jobs=reused), 3)
        self.refused("job ci did not succeed", jobs=reused)

    def test_a_pull_request_that_proves_nothing(self):
        for case in ({"parents": (BASE,)}, {"parents": (BASE, HEAD, "e" * 40)}, {"head_tree": "other"}, {"behind": 1}, {"pulls": []},
                     # Each of these could be a run that tested other files or other jobs.
                     {"same_branch": [request(), request(5)]}, {"same_branch": []}, {"events": ("committed", "base_ref_changed", "merged")},
                     {"events": ("committed",) * 100}, {"merged": [request(base={"ref": "other"})]}, {"merged": []},
                     {"merged": [request(merge_commit_sha="e" * 40)]}, {"merged": [request(merged_at=None)]}, {"merged": [request(), request(5)]},
                     {"merged": [request(head={"ref": "feature", "sha": HEAD, "repo": None})]},
                     {"merged": [request(head={"ref": "feature", "sha": "e" * 40, "repo": {"full_name": REPO}})]},
                     {"pulls": [pull(head_branch="other")]}, {"pulls": [pull(event="push")]}, {"pulls": [pull(head_repository={"full_name": "fork/repo"})]},
                     {"pulls": [pull(path=".github/workflows/other.yml")]}, {"pulls": [pull(conclusion="failure")]},
                     {"pulls": [pull(), pull(id=4, status="in_progress", conclusion=None, run_started_at=stamp(1))]},
                     {"pull_jobs": [job(), job("late", "cancelled")]}, {"pull_jobs": [job(hours=24.1)]}):
            with self.subTest(case):
                case = {"pulls": [pull()], **case}
                self.refused("no main run", runs=[], **case)
                # The run on main still proves the commit by itself.
                self.assertEqual(self.decide(**case), 7)

    def test_a_failure_on_main_is_never_covered_by_the_pull_request(self):
        self.refused("on main did not succeed", pulls=[pull()], runs=[run(conclusion="failure")])
        self.refused("on main did not succeed", pulls=[pull()], runs=[run(conclusion="cancelled")])
        self.refused("on main did not succeed", pulls=[pull()], runs=[run(status="in_progress", conclusion=None)],
                     jobs=[job(conclusion="failure"), job("late", None, status="in_progress")])
        self.refused("repeated run on main", pulls=[pull()], runs=[run(status="in_progress", conclusion=None, run_attempt=2)])

    def test_the_newest_run_decides(self):
        self.assertEqual(self.decide(runs=[run(id=5, conclusion="failure", run_started_at=stamp(3)), run()]), 7)
        self.refused("did not succeed", runs=[run(), run(id=9, event="schedule", conclusion="failure", run_started_at=stamp(1))])
        self.refused("not finished", runs=[run(), run(id=9, status="in_progress", conclusion=None, run_started_at=stamp(1))])

    def test_every_job_must_have_succeeded(self):
        for bad in (job(conclusion="failure"), job(conclusion="cancelled"), job(conclusion="skipped"), job(conclusion="neutral"), job(conclusion=None, status="in_progress")):
            with self.subTest(bad):
                self.refused("did not succeed", jobs=[job("other"), bad])

    def test_incomplete_answers(self):
        self.refused("list of jobs", jobs=[])
        self.refused("list of jobs", job_total=101)
        self.refused("list of runs", run_total=101)

    def test_age(self):
        self.assertEqual(self.decide(jobs=[job(hours=24)]), 7)
        self.refused("older than 24", jobs=[job(hours=1), job("old", hours=24.1)])
        self.refused("older than 24", jobs=[job(hours=-1)])

    def test_artifact(self):
        self.refused("artifact jar", artifacts=[])
        self.refused("artifact jar", artifacts=[{"name": "jar", "expired": True}])

    def test_an_older_commit_is_tested_in_full(self):
        self.refused("not the head of main", workflow_sha="b" * 40)


WORKFLOWS = HERE.parents[1] / ".github/workflows"


class Conditions(unittest.TestCase):
    """Reads the conditions of the workflow as they are and tries every combination of results."""

    jobs = yaml.safe_load((WORKFLOWS / "deploy-vps.yml").read_text(encoding="utf-8"))["jobs"]
    on_main = yaml.safe_load((WORKFLOWS / "ci-main.yml").read_text(encoding="utf-8"))

    def holds(self, name, values, cancelled=False, jobs=None):
        text = re.fullmatch(r"\$\{\{(.*)\}\}", (jobs or self.jobs)[name]["if"].strip(), re.S).group(1)
        text = re.sub(r"needs\.([a-z-]+)\.(?:outputs\.)?([a-z_]+)", lambda m: f"N[{m[1] + '.' + m[2]!r}]", text)
        text = text.replace("!cancelled()", "(not cancelled)").replace("&&", " and ").replace("||", " or ").replace("\n", " ")
        return bool(eval(text, {"N": values, "cancelled": cancelled}))  # noqa: S307 - a file of this repository

    def test_every_outcome(self):
        results = ("success", "failure", "cancelled", "skipped")
        for authorize, found, ci, security, gate, ci_run, cancelled in itertools.product(
                results, results, results, results, results, ("", "7"), (False, True)):
            values = {"authorize.result": authorize, "evidence.result": found, "ci.result": ci, "security.result": security,
                      "approval-gate.result": gate, "evidence.ci_run": ci_run}
            ok = authorize == "success" and not cancelled
            ci_passed = ci == "success" or (ci == "skipped" and found == "success" and ci_run != "")
            gate_opens = ok and ci_passed and security == "success"
            self.assertEqual(self.holds("approval-gate", values, cancelled), gate_opens, values)
            self.assertEqual(self.holds("deploy", values, cancelled), gate_opens and gate == "success", values)
            # Whatever is not proven is run.
            self.assertEqual(self.holds("ci", values, cancelled), ok and not (found == "success" and ci_run), values)

    def test_every_push_to_main_is_covered_or_runs_in_full(self):
        # `True` is how YAML reads the key `on`. Pull requests have their own run; nothing else may start CI for main.
        self.assertEqual(self.on_main[True], {"push": {"branches": ["main"]}})
        called = yaml.safe_load((WORKFLOWS / "ci.yml").read_text(encoding="utf-8"))
        self.assertEqual(set(called[True]), {"workflow_call", "pull_request"})
        jobs = self.on_main["jobs"]
        self.assertEqual(set(jobs), {"evidence", "ci", "covered"})
        self.assertEqual((jobs["ci"]["uses"], jobs["ci"]["needs"], jobs["covered"]["needs"]), ("./.github/workflows/ci.yml", "evidence", ["evidence", "ci"]))
        self.assertEqual(jobs["evidence"]["permissions"], {"contents": "read", "actions": "read", "pull-requests": "read"})
        self.assertEqual(jobs["ci"]["permissions"], {"contents": "read", "packages": "read"})
        results = ("success", "failure", "cancelled", "skipped")
        for found, ci_run, cancelled in itertools.product(results, ("", "7"), (False, True)):
            values = {"evidence.result": found, "evidence.ci_run": ci_run}
            self.assertEqual(self.holds("ci", values, cancelled, jobs), not cancelled and not (found == "success" and ci_run != ""), values)
        # The last job is the verdict: it always runs, and its script is tried with every outcome.
        self.assertEqual(jobs["covered"]["if"], "${{ always() }}")
        step, = jobs["covered"]["steps"]
        self.assertEqual(step["env"], {"EVIDENCE": "${{ needs.evidence.result }}", "CI_RUN": "${{ needs.evidence.outputs.ci_run }}", "CI": "${{ needs.ci.result }}"})
        for found, ci_run, ci in itertools.product(results, ("", "7"), results):
            done = subprocess.run(["bash", "-c", step["run"]], env={"PATH": os.environ["PATH"], "EVIDENCE": found, "CI_RUN": ci_run, "CI": ci}, capture_output=True)
            covered = ci == "success" or (ci == "skipped" and found == "success" and ci_run != "")
            self.assertEqual(done.returncode == 0, covered, (found, ci_run, ci))

    def test_the_provider_file_comes_from_the_run_that_passed(self):
        steps = [s for s in self.jobs["deploy"]["steps"] if "download-artifact" in s.get("uses", "")]
        self.assertEqual([s["if"] for s in steps], ["needs.ci.result == 'success'", "needs.ci.result == 'skipped'"])
        self.assertNotIn("run-id", steps[0]["with"])
        self.assertEqual(steps[1]["with"]["run-id"], "${{ needs.evidence.outputs.ci_run }}")

    def test_the_provider_file_of_a_pull_request_is_built_without_a_cache(self):
        steps = yaml.safe_load((WORKFLOWS / "ci.yml").read_text(encoding="utf-8"))["jobs"]["keycloak-login-provider"]["steps"]
        caches = [s["with"]["cache"] for s in steps if "cache" in s.get("with", {})]
        self.assertEqual(caches, ["${{ github.event_name != 'pull_request' && 'maven' || '' }}"])
        self.assertFalse([s for s in steps if "actions/cache" in s.get("uses", "")])

    def test_the_rights_of_the_jobs(self):
        self.assertEqual(self.jobs["evidence"]["permissions"], {"contents": "read", "actions": "read", "pull-requests": "read"})
        self.assertEqual(self.jobs["deploy"]["permissions"], {"contents": "read", "deployments": "read", "packages": "read", "actions": "read", "pull-requests": "read"})

    def test_the_security_checks_run_with_every_release(self):
        self.assertNotIn("if", self.jobs["security"])
        self.assertEqual(self.jobs["security"]["needs"], "authorize")
        self.assertEqual(self.jobs["security"]["uses"], "./.github/workflows/dependency-security.yml")

    def test_the_jobs_wait_for_what_they_read(self):
        for name in ("ci", "approval-gate", "deploy"):
            self.assertLessEqual(set(re.findall(r"needs\.([a-z-]+)\.", self.jobs[name]["if"])), set(self.jobs[name]["needs"]), name)


if __name__ == "__main__":
    unittest.main()
