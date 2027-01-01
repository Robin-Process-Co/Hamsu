#!/usr/bin/env python3
"""Checks deploy-evidence.py with made-up answers, and the conditions of deploy-vps.yml for every outcome."""
import copy
import importlib.util
import itertools
import json
import re
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

import yaml

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("evidence", HERE / "deploy-evidence.py")
evidence = importlib.util.module_from_spec(spec)
spec.loader.exec_module(evidence)

REPO, SHA, NOW = "owner/repo", "a" * 40, datetime(2027, 1, 1, 12, tzinfo=timezone.utc)
stamp = lambda hours: (NOW - timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")


def run(**changes):
    return {"id": 7, "head_sha": SHA, "head_branch": "main", "event": "push", "path": ".github/workflows/ci.yml", "status": "completed",
            "conclusion": "success", "run_started_at": stamp(2), "head_repository": {"full_name": REPO}, **changes}


def job(name="build", conclusion="success", hours=1, status="completed"):
    return {"name": name, "conclusion": conclusion, "status": status, "completed_at": stamp(hours)}


class Evidence(unittest.TestCase):
    def decide(self, runs=None, jobs=None, artifacts=None, **changes):
        runs = [run()] if runs is None else runs
        jobs = [job(), job("verify-vps-otp-schema-readonly", "skipped")] if jobs is None else jobs
        artifacts = [{"name": "jar", "expired": False}] if artifacts is None else artifacts
        answers = {
            "workflows": {"total_count": changes.pop("run_total", len(runs)), "workflow_runs": runs},
            "jobs": {"total_count": changes.pop("job_total", len(jobs)), "jobs": jobs},
            "artifacts": {"artifacts": artifacts},
        }
        get = lambda path: copy.deepcopy(next(v for k, v in answers.items() if f"/{k}" in path.split("?")[0]))
        return evidence.decide(get, REPO, "ci.yml", SHA, changes.get("workflow_sha", SHA), ["jar"], NOW, changes.get("exceptions", ()))

    def refused(self, text, **case):
        with self.assertRaisesRegex(evidence.NotProven, text):
            self.decide(**case)

    def test_a_fresh_complete_main_run_is_used(self):
        self.assertEqual(self.decide(), 7)

    def test_other_runs_do_not_count(self):
        for changes in ({"head_sha": "b" * 40}, {"head_branch": "feature"}, {"event": "pull_request"}, {"path": ".github/workflows/other.yml"},
                        {"head_repository": {"full_name": "fork/repo"}}, {"head_repository": None}):
            with self.subTest(changes):
                self.refused("no main run", runs=[run(**changes)])
        self.refused("no main run", runs=[])

    def test_the_newest_run_decides(self):
        self.assertEqual(self.decide(runs=[run(id=5, conclusion="failure", run_started_at=stamp(3)), run()]), 7)
        self.refused("did not succeed", runs=[run(), run(id=9, event="schedule", conclusion="failure", run_started_at=stamp(1))])
        self.refused("not finished", runs=[run(), run(id=9, status="in_progress", conclusion=None, run_started_at=stamp(1))])

    def test_every_job_must_have_succeeded(self):
        for bad in (job(conclusion="failure"), job(conclusion="cancelled"), job(conclusion="skipped"), job(conclusion="neutral"), job(conclusion=None, status="in_progress")):
            with self.subTest(bad):
                self.refused("job build did not succeed", jobs=[job("other"), bad])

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

    def test_an_exception_that_has_ended(self):
        ends = lambda hours, **more: [("x.json", {"expires_at": stamp(hours), **more})]
        self.assertEqual(self.decide(exceptions=ends(-1)), 7)
        self.refused("x.json has ended", exceptions=ends(0))
        self.refused("x.json has ended", exceptions=ends(-1, allowed_findings=[{"cve": "one"}, {"cve": "two", "expires_at": stamp(1)}]))
        self.refused("names no end", exceptions=[("x.json", {})])

    def test_the_exceptions_of_this_repository_can_be_read(self):
        files = sorted((HERE.parent / "security").glob("*exception*.json"))
        for file in files:
            content = json.loads(file.read_text(encoding="utf-8"))
            evidence.check_exceptions([(file.name, content)], evidence.when(content["expires_at"]) - timedelta(days=1))
            with self.assertRaises(evidence.NotProven):
                evidence.check_exceptions([(file.name, content)], evidence.when(content["expires_at"]))

    def test_an_older_commit_is_tested_in_full(self):
        self.refused("not the head of main", workflow_sha="b" * 40)


class Conditions(unittest.TestCase):
    """Reads the conditions of the workflow as they are and tries every combination of results."""

    jobs = yaml.safe_load((HERE.parents[1] / ".github/workflows/deploy-vps.yml").read_text(encoding="utf-8"))["jobs"]

    def holds(self, name, values, cancelled=False):
        text = re.fullmatch(r"\$\{\{(.*)\}\}", self.jobs[name]["if"].strip(), re.S).group(1)
        text = re.sub(r"needs\.([a-z-]+)\.(?:outputs\.)?([a-z_]+)", lambda m: f"N[{m[1] + '.' + m[2]!r}]", text)
        text = text.replace("!cancelled()", "(not cancelled)").replace("&&", " and ").replace("||", " or ").replace("\n", " ")
        return bool(eval(text, {"N": values, "cancelled": cancelled}))  # noqa: S307 - a file of this repository

    def test_every_outcome(self):
        results = ("success", "failure", "cancelled", "skipped")
        for authorize, found, ci, security, gate, ci_run, security_run, cancelled in itertools.product(
                results, results, results, results, results, ("", "7"), ("", "8"), (False, True)):
            values = {"authorize.result": authorize, "evidence.result": found, "ci.result": ci, "security.result": security,
                      "approval-gate.result": gate, "evidence.ci_run": ci_run, "evidence.security_run": security_run}
            ok = authorize == "success" and not cancelled
            proven = lambda result, number: result == "success" or (result == "skipped" and found == "success" and number != "")
            gate_opens = ok and proven(ci, ci_run) and proven(security, security_run)
            self.assertEqual(self.holds("approval-gate", values, cancelled), gate_opens, values)
            self.assertEqual(self.holds("deploy", values, cancelled), gate_opens and gate == "success", values)
            # Whatever is not proven is run.
            self.assertEqual(self.holds("ci", values, cancelled), ok and not (found == "success" and ci_run), values)
            self.assertEqual(self.holds("security", values, cancelled), ok and not (found == "success" and security_run), values)

    def test_the_provider_file_comes_from_the_run_that_passed(self):
        steps = [s for s in self.jobs["deploy"]["steps"] if "download-artifact" in s.get("uses", "")]
        self.assertEqual([s["if"] for s in steps], ["needs.ci.result == 'success'", "needs.ci.result == 'skipped'"])
        self.assertNotIn("run-id", steps[0]["with"])
        self.assertEqual(steps[1]["with"]["run-id"], "${{ needs.evidence.outputs.ci_run }}")

    def test_the_rights_of_the_jobs(self):
        self.assertEqual(self.jobs["evidence"]["permissions"], {"contents": "read", "actions": "read"})
        self.assertEqual(self.jobs["deploy"]["permissions"], {"contents": "read", "deployments": "read", "packages": "read", "actions": "read"})

    def test_the_jobs_wait_for_what_they_read(self):
        for name in ("ci", "security", "approval-gate", "deploy"):
            self.assertLessEqual(set(re.findall(r"needs\.([a-z-]+)\.", self.jobs[name]["if"])), set(self.jobs[name]["needs"]), name)


if __name__ == "__main__":
    unittest.main()
