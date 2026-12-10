#!/usr/bin/env python3
"""IDE helper: run commands / upload files on the remote Linux VPS via password SSH.
Credentials from repo-root .env.vps (gitignored). Not for production secret storage.
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

import paramiko

ROOT = Path(__file__).resolve().parents[1]


def load_env_vps() -> dict[str, str]:
    path = ROOT / ".env.vps"
    if not path.exists():
        raise SystemExit("Missing .env.vps — copy .env.vps.example and fill values.")
    data: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        data[k.strip()] = v.strip()
    for key in ("VPS_HOST", "VPS_USER", "VPS_PASSWORD"):
        if not data.get(key):
            raise SystemExit(f".env.vps missing {key}")
    data.setdefault("VPS_PORT", "22")
    return data


def connect() -> paramiko.SSHClient:
    cfg = load_env_vps()
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(
        hostname=cfg["VPS_HOST"],
        port=int(cfg["VPS_PORT"]),
        username=cfg["VPS_USER"],
        password=cfg["VPS_PASSWORD"],
        allow_agent=False,
        look_for_keys=False,
        timeout=30,
    )
    return client


def run(client: paramiko.SSHClient, command: str, check: bool = True) -> int:
    print(f"+ {command}", flush=True)
    stdin, stdout, stderr = client.exec_command(command, get_pty=True)
    out = stdout.read().decode("utf-8", errors="replace")
    err = stderr.read().decode("utf-8", errors="replace")
    code = stdout.channel.recv_exit_status()
    if out:
        sys.stdout.write(out)
        if not out.endswith("\n"):
            sys.stdout.write("\n")
    if err:
        sys.stderr.write(err)
        if not err.endswith("\n"):
            sys.stderr.write("\n")
    if check and code != 0:
        raise SystemExit(code)
    return code


def upload_dir(client: paramiko.SSHClient, local: Path, remote: str, excludes: set[str]) -> None:
    sftp = client.open_sftp()

    def should_skip(rel: Path) -> bool:
        parts = set(rel.parts)
        if parts & excludes:
            return True
        name = rel.name
        if name in excludes:
            return True
        return False

    def ensure_dir(path: str) -> None:
        # mkdir -p via sftp
        cur = ""
        for part in path.strip("/").split("/"):
            cur += "/" + part
            try:
                sftp.stat(cur)
            except FileNotFoundError:
                sftp.mkdir(cur)

    ensure_dir(remote)
    for root, dirs, files in os.walk(local):
        rel_root = Path(root).relative_to(local)
        dirs[:] = [d for d in dirs if not should_skip(rel_root / d)]
        remote_root = remote if rel_root == Path(".") else f"{remote}/{rel_root.as_posix()}"
        ensure_dir(remote_root)
        for f in files:
            rel = rel_root / f
            if should_skip(rel):
                continue
            if f in {".env.vps", ".env"} or f.endswith(".pem") or f.endswith(".key"):
                continue
            lp = Path(root) / f
            rp = f"{remote_root}/{f}"
            sftp.put(str(lp), rp)
    sftp.close()


def main() -> None:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_run = sub.add_parser("run")
    p_run.add_argument("command")

    p_up = sub.add_parser("upload")
    p_up.add_argument("--remote", default="/opt/hamsu")

    args = parser.parse_args()
    client = connect()
    try:
        if args.cmd == "run":
            raise SystemExit(run(client, args.command, check=False))
        if args.cmd == "upload":
            excludes = {
                "node_modules",
                ".next",
                "dist",
                ".git",
                ".cursor",
                "agent-transcripts",
                "__pycache__",
            }
            print(f"Uploading {ROOT} -> {args.remote} …", flush=True)
            upload_dir(client, ROOT, args.remote, excludes)
            print("Upload complete.", flush=True)
    finally:
        client.close()


if __name__ == "__main__":
    main()
