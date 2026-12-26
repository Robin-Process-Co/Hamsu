#!/usr/bin/env python3
"""Makes the src directories on the host equal to the revision that is released.

The file sync of a deployment only adds and overwrites. A source file that a revision no longer has
would stay on the host and be built into its image. The workflow sends the list of the revision's
source files with their SHA-256; this script checks them and takes every other file out of the same
directories. What it takes out is first written to one archive in var/backups and read back.

Only the src directories named in the list are touched, never flyway/sql: an applied migration has to
stay. The log is public: it gets counts, the names are in the archive.

    release-sources.py <commit sha>
Overridable for tests: HAMSU_ROOT.
"""
import hashlib
import os
import re
import sys
import tarfile
import time

ROOT = os.path.realpath(os.environ.get("HAMSU_ROOT", "/opt/hamsu"))
LIST = os.path.join(ROOT, "infra", "release-sources.txt")
SOURCE_DIRECTORY = re.compile(r"((?:services|packages)/[a-z0-9-]+/src|admin/src|frontend/src)/")
# Without one of these the list is not that of a whole revision.
REQUIRED = {"admin/src", "frontend/src", "packages/shared/src", "services/identity-service/src"}


def fail(message):
    print(f"release_sources: FAIL - {message}", file=sys.stderr)
    raise SystemExit(1)


def digest(path):
    with open(path, "rb") as file:
        return hashlib.sha256(file.read()).hexdigest()


def read_list(sha):
    try:
        with open(LIST, encoding="utf-8") as file:
            first, *lines = file.read().splitlines()
    except (OSError, ValueError):
        fail("the list of source files is missing or empty")
    if first != f"# {sha}":
        fail("the list of source files belongs to another revision")
    files, directories = {}, set()
    for line in lines:
        entry = re.fullmatch(r"([0-9a-f]{64})  (.+)", line)
        inside = entry and SOURCE_DIRECTORY.match(entry[2])
        if not inside or os.path.normpath(entry[2]).replace(os.sep, "/") != entry[2]:
            fail("the list of source files has a line that is not understood")
        files[entry[2]] = entry[1]
        directories.add(inside[1])
    if not REQUIRED <= directories:
        fail("the list of source files is not complete")
    return files, sorted(directories)


def present(directory):
    """Every file and link below the directory; links are not followed."""
    top = os.path.join(ROOT, directory)
    if os.path.realpath(top) != os.path.join(ROOT, *directory.split("/")) or not os.path.isdir(top):
        fail(f"{directory} is missing or a link")

    def stop(error):
        raise error

    for where, folders, names in os.walk(top, onerror=stop):
        links = [name for name in folders if os.path.islink(os.path.join(where, name))]
        for name in names + links:
            yield os.path.relpath(os.path.join(where, name), ROOT).replace(os.sep, "/")


def archive(stale):
    folder = os.path.join(ROOT, "var", "backups")
    os.makedirs(folder, mode=0o700, exist_ok=True)
    path = os.path.join(folder, time.strftime("stale-sources-%Y%m%dT%H%M%SZ.tar.gz", time.gmtime()))
    # "x": an earlier archive is never overwritten.
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as raw:
        with tarfile.open(fileobj=raw, mode="w:gz") as tar:
            for name in stale:
                tar.add(os.path.join(ROOT, name), arcname=name, recursive=False)
        raw.flush()
        os.fsync(raw.fileno())
    with tarfile.open(path, "r:gz") as tar:
        kept = {member.name: member for member in tar.getmembers()}
        for name in stale:
            member, source = kept.get(name), os.path.join(ROOT, name)
            same = member is not None and (
                member.linkname == os.readlink(source) if os.path.islink(source)
                else member.isfile() and hashlib.sha256(tar.extractfile(member).read()).hexdigest() == digest(source)
            )
            if not same:
                fail("the archive of the old source files cannot be read back; nothing was removed")
    return os.path.basename(path)


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r"[0-9a-f]{40}", sys.argv[1]):
        fail("usage: release-sources.py <commit sha>")
    files, directories = read_list(sys.argv[1])
    for name, expected in files.items():
        path = os.path.join(ROOT, name)
        if os.path.islink(path) or not os.path.isfile(path) or digest(path) != expected:
            fail("a source file on the host is not the one of this revision")
    found = [name for directory in directories for name in present(directory)]
    # The check above also reads through a folder that is a link; this one does not.
    if not files.keys() <= set(found):
        fail("a source file on the host is reached through a link")
    stale = sorted(name for name in found if name not in files)
    kept = "none"
    if stale:
        kept = archive(stale)
        for name in stale:
            os.unlink(os.path.join(ROOT, name))
    print(f"release_sources: PASS files={len(files)} removed={len(stale)} archive={kept}")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # the log is public: no traceback
        fail(f"{type(error).__name__}; see the host")
