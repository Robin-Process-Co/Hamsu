#!/usr/bin/env python3
"""Checks stage-window.py with made-up answers, and that a window goes through the gates of deploy-vps.yml."""
import importlib.util
import unittest
from datetime import datetime, timezone
from pathlib import Path

import yaml

HERE = Path(__file__).resolve().parent
WORKFLOWS = HERE.parents[1] / ".github/workflows"
spec = importlib.util.spec_from_file_location("window", HERE / "stage-window.py")
window = importlib.util.module_from_spec(spec)
spec.loader.exec_module(window)

NEW, OLD, OTHER = "a" * 40, "b" * 40, "c" * 40
at = lambda hour, minute=31: datetime(2027, 1, 2, hour, minute, tzinfo=timezone.utc)


def by_hand(number=1, hour=1, target="stage", sha=OLD, **changes):
    return {"id": number, "display_title": f"deploy-vps {target} {sha}", "head_sha": OTHER, "status": "completed",
            "run_started_at": f"2027-01-01T{hour:02}:00:00Z", "updated_at": f"2027-01-01T{hour:02}:59:00Z", **changes}


def regular(number=2, hour=2, sha=OLD, **changes):
    return {**by_hand(number, hour), "display_title": "stage-window", "head_sha": sha, **changes}


class Window(unittest.TestCase):
    def decide(self, hand=(), windows=(), jobs=None, status="ahead", files=("services/a.ts",), switch="open", now=at(6)):
        jobs = jobs or {}

        def get(path):
            if path.startswith("actions/workflows/deploy-vps.yml/"):
                return {"workflow_runs": list(hand)}
            if path.startswith("actions/workflows/stage-window.yml/"):
                return {"workflow_runs": [regular(99, 6, NEW, status="in_progress"), *windows]}
            if path.startswith("actions/runs/"):
                self.assertIn("filter=all", path)
                number = int(path.split("/")[2])
                began = next(r["run_started_at"] for r in (*hand, *windows) if r["id"] == number)
                # A job is (name, conclusion) or, in a repeated run, (name, conclusion, its own start).
                found = [(*job, began)[:3] for job in jobs.get(number, [("deploy", "success")])]
                return {"total_count": len(found), "jobs": [{"name": n, "conclusion": c, "started_at": t} for n, c, t in found]}
            self.assertEqual(path, f"compare/{OLD}...{NEW}")
            return {"status": status, "files": [f if isinstance(f, dict) else {"filename": f} for f in files]}

        return window.decide(get, NEW, 99, switch, now)

    def nothing(self, text, **case):
        with self.assertRaisesRegex(window.Nothing, text):
            self.decide(**case)

    def stop(self, text, **case):
        with self.assertRaisesRegex(window.Stop, text):
            self.decide(**case)

    def test_a_new_commit_is_released(self):
        self.decide(hand=[by_hand()])
        self.decide(windows=[regular()], jobs={2: [("window", "success"), ("release / deploy", "success")]})

    def test_only_an_open_switch_releases(self):
        for switch in ("", "closed", "OPEN", "true"):
            self.nothing("not open", hand=[by_hand()], switch=switch)

    def test_a_late_start_is_left_out(self):
        self.decide(hand=[by_hand()], now=at(8, 0))
        self.decide(hand=[by_hand()], now=at(19, 59))
        for now in (at(8, 1), at(20, 1), at(0), at(6, 29)):
            self.nothing("over", hand=[by_hand()], now=now)

    def test_an_active_release_is_left_alone(self):
        for status in ("in_progress", "queued", "waiting", "pending"):
            self.nothing("active", hand=[by_hand(), by_hand(3, 3, status=status)])
            self.nothing("active", hand=[by_hand()], windows=[regular(status=status)])
        self.nothing("active", hand=[by_hand(), by_hand(3, 3, "development", status="in_progress")])

    def test_nothing_new(self):
        self.nothing("already runs", hand=[by_hand(sha=NEW)])
        self.nothing("already runs", windows=[regular(sha=NEW)], jobs={2: [("release / deploy", "success")]})
        self.nothing("only documents", hand=[by_hand()], files=("Docs/a.md", "Docs/b/c.md"))
        self.decide(hand=[by_hand()], files=("Docs/a.md", "package.json"))
        self.decide(hand=[by_hand()], files=({"filename": "Docs/a.ts", "previous_filename": "services/a.ts"},))
        self.decide(hand=[by_hand()], files=("Docs/a.md",) * 300)

    def test_a_release_that_did_not_end_well_waits_for_a_person(self):
        for conclusion in ("failure", "cancelled", "timed_out", None):
            self.stop("did not succeed", hand=[by_hand(), by_hand(3, 3, sha=NEW)], jobs={3: [("deploy", conclusion)]})

    def test_a_repeated_run_hides_nothing(self):
        early, late = "2027-01-01T02:10:00Z", "2027-01-01T04:10:00Z"
        # The release of a window failed; its repetition skipped the release.
        failed = {2: [("release / deploy", "failure", early), ("release", "skipped", late)]}
        self.stop("did not succeed", hand=[by_hand()], windows=[regular(hour=4)], jobs=failed)
        # An old good run was repeated after a newer release had failed: that one still counts.
        old = {2: [("release / deploy", "success", early), ("release", "skipped", late)], 3: [("deploy", "failure")]}
        self.stop("did not succeed", hand=[by_hand(3, 3, sha=NEW)], windows=[regular(hour=4)], jobs=old)
        # A window that began first and released last, because it waited for the release by hand.
        waited = {2: [("release / deploy", "failure", "2027-01-01T05:00:00Z")], 3: [("deploy", "success", late)]}
        self.stop("did not succeed", hand=[by_hand(3, 4)], windows=[regular(updated_at="2027-01-01T05:30:00Z")], jobs=waited)
        # A repetition that released again is the newest release.
        again = {3: [("deploy", "failure", early), ("deploy", "success", late)]}
        self.decide(hand=[by_hand(3, 4)], jobs=again)

    def test_a_run_that_never_reached_the_host_says_nothing(self):
        before = {3: [("authorize", "failure"), ("deploy", "skipped")], 2: [("window", "success"), ("release", "skipped")]}
        self.decide(hand=[by_hand(), by_hand(3, 3, sha=NEW)], windows=[regular(sha=NEW)], jobs=before)
        self.decide(hand=[by_hand(), by_hand(3, 3, display_title="deploy-vps stage main")], jobs=before)
        # The development host is another one.
        self.decide(hand=[by_hand(), by_hand(3, 3, "development", NEW)])

    def test_what_cannot_be_told_stops(self):
        self.stop("no finished release")
        self.stop("does not name", hand=[by_hand(), by_hand(3, 3, display_title="deploy-vps")])
        for status in ("behind", "diverged", "identical"):
            self.stop("not an older one", hand=[by_hand()], status=status)


class Workflow(unittest.TestCase):
    regular = yaml.safe_load((WORKFLOWS / "stage-window.yml").read_text(encoding="utf-8"))
    deploy = yaml.safe_load((WORKFLOWS / "deploy-vps.yml").read_text(encoding="utf-8"))

    def test_the_windows_are_those_of_the_script(self):
        # `True` is how YAML reads the key `on`.
        self.assertEqual(self.regular[True], {"schedule": [{"cron": f"{m} {h} * * *"} for h, m in window.WINDOWS]})

    def test_a_window_is_a_release_of_the_pinned_commit_to_stage(self):
        release = self.regular["jobs"]["release"]
        self.assertEqual(release["uses"], "./.github/workflows/deploy-vps.yml")
        self.assertEqual(release["with"], {"commit_sha": "${{ github.sha }}", "target": "stage"})
        self.assertEqual((release["needs"], release["if"]), ("window", "${{ needs.window.outputs.go == 'yes' && github.run_attempt == 1 }}"))
        # No job of the release gets a right that the caller lacks, and none of them may write.
        rights = {name: right for job in self.deploy["jobs"].values() for name, right in job.get("permissions", {}).items()}
        self.assertEqual(release["permissions"], {**self.deploy["permissions"], **rights})
        self.assertEqual(set(release["permissions"].values()), {"read"})

    def test_the_release_asks_again_before_anything_else(self):
        job = self.deploy["jobs"]["authorize"]
        self.assertEqual(job["steps"][1]["if"], "github.event_name == 'schedule'")
        self.assertIn('[[ "$answer" == "release $WINDOW_SHA" ]]', job["steps"][1]["run"])
        self.assertEqual(job["permissions"], {"contents": "read", "actions": "read"})

    def test_one_release_at_a_time(self):
        self.assertEqual(self.deploy["concurrency"], {"group": "deploy-vps", "cancel-in-progress": False})

    def test_both_ways_take_the_same_values(self):
        by_hand, called = self.deploy[True]["workflow_dispatch"]["inputs"], self.deploy[True]["workflow_call"]["inputs"]
        self.assertEqual(set(by_hand), set(called))
        for name in ("first_start", "postgres_upgrade_authorized"):
            self.assertEqual((by_hand[name]["default"], called[name]["default"]), (False, False))
        self.assertEqual(self.deploy["run-name"], "deploy-vps ${{ inputs.target }} ${{ inputs.commit_sha }}")


if __name__ == "__main__":
    unittest.main()
