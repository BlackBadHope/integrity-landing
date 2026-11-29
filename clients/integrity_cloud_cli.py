#!/usr/bin/env python3
"""Zero-dependency CLI client for Integrity Harness Cloud Control Plane.

Stdlib-only (Python 3.10+). Uploads only SHA-256 digests and compact metadata
(never source code or credentials).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

DEFAULT_BASE_URL = "https://integrity-harness.pages.dev"
USER_AGENT = "integrity-harness-cli/1.0"
MAX_PAYLOAD_BYTES = 16 * 1024


def sha256_file(path: Path) -> str:
    hasher = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            hasher.update(chunk)
    return hasher.hexdigest()


def api_request(
    base_url: str,
    path: str,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
    license_key: str | None = None,
    owner_admin_token: str | None = None,
    timeout: int = 15,
) -> tuple[int, dict[str, Any]]:
    url = base_url.rstrip("/") + path
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/json",
    }
    if license_key:
        headers["Authorization"] = f"Bearer {license_key.strip()}"
    if owner_admin_token:
        headers["x-owner-admin-token"] = owner_admin_token.strip()
    data: bytes | None = None
    if payload is not None:
        data = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        if len(data) > MAX_PAYLOAD_BYTES:
            raise ValueError(f"payload exceeds {MAX_PAYLOAD_BYTES} byte metadata limit")
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", "replace")
            return resp.status, json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        try:
            body = json.loads(raw)
        except ValueError:
            body = {"ok": False, "error": raw or str(exc)}
        return exc.code, body


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        prog="integrity-cloud",
        description="Integrity Harness Cloud Control Plane CLI (Cloud Witness & Central Killswitch)",
    )
    ap.add_argument("--base-url", default=os.environ.get("INTEGRITY_BASE_URL", DEFAULT_BASE_URL))
    ap.add_argument(
        "--license-key",
        default=os.environ.get("INTEGRITY_LICENSE_KEY", ""),
        help="Tenant Bearer license key (IH-...) or env INTEGRITY_LICENSE_KEY",
    )
    ap.add_argument(
        "--admin-token",
        default=os.environ.get("INTEGRITY_OWNER_ADMIN_TOKEN", ""),
        help="Owner admin token for restore actions (or env INTEGRITY_OWNER_ADMIN_TOKEN)",
    )
    sub = ap.add_subparsers(dest="cmd", required=True)

    sub.add_parser("health", help="Check Cloud Control Plane health and active bindings")

    wn = sub.add_parser("witness-notarize", help="Notarize a SHA-256 event digest in Cloud Witness")
    wn.add_argument("--event-id", required=True, help="Local event identifier or turn ID")
    wn.add_argument("--summary", required=True, help="Short sanitized summary (no secrets)")
    wn.add_argument("--sha256", dest="digest_hex", help="64-hex SHA-256 digest to pin")
    wn.add_argument("--file", dest="artifact_file", help="Compute SHA-256 locally from file (file is never uploaded)")
    wn.add_argument("--host", default=os.environ.get("COMPUTERNAME") or os.environ.get("HOSTNAME") or "local")

    sub.add_parser("witness-list", help="Read latest Cloud Witness chain head for your tenant")
    sub.add_parser("killswitch-get", help="Read current Central Killswitch state")

    kp = sub.add_parser("killswitch-panic", help="Trigger Master Panic across your fleet (tighten-only)")
    kp.add_argument("--reason", required=True)
    kp.add_argument("--actor", default="cli-agent")

    ko = sub.add_parser("killswitch-off", help="Disable a specific vendor or scope (tighten-only)")
    ko.add_argument("--vendor", help="Vendor name (e.g. claude, codex, cursor)")
    ko.add_argument("--scope", help="Action scope (e.g. deploy, ssh, secrets)")
    ko.add_argument("--reason", required=True)

    kr = sub.add_parser("killswitch-resume", help="Clear Master Panic (requires owner --admin-token)")
    kr.add_argument("--reason", default="owner-verified-resume")

    args = ap.parse_args(argv)

    if args.cmd == "health":
        status, body = api_request(args.base_url, "/api/v1/health")
        print(json.dumps(body, indent=2))
        return 0 if status == 200 and body.get("ok") else 2

    if not args.license_key:
        print(json.dumps({"ok": False, "error": "Missing --license-key or INTEGRITY_LICENSE_KEY env var"}))
        return 2

    if args.cmd == "witness-notarize":
        digest = args.digest_hex
        if not digest and args.artifact_file:
            digest = sha256_file(Path(args.artifact_file))
        if not digest:
            print(json.dumps({"ok": False, "error": "Provide --sha256 or --file"}))
            return 2
        payload = {
            "event_id": args.event_id,
            "summary": args.summary[:300],
            "artifact_sha256": digest.lower(),
            "host": args.host,
        }
        status, body = api_request(
            args.base_url, "/api/v1/witness/notarize", method="POST", payload=payload, license_key=args.license_key
        )
        print(json.dumps(body, indent=2))
        return 0 if status in (200, 201) else 3

    if args.cmd == "witness-list":
        status, body = api_request(args.base_url, "/api/v1/witness/notarize", license_key=args.license_key)
        print(json.dumps(body, indent=2))
        return 0 if status == 200 else 3

    if args.cmd == "killswitch-get":
        status, body = api_request(args.base_url, "/api/v1/killswitch/state", license_key=args.license_key)
        print(json.dumps(body, indent=2))
        return 0 if status == 200 else 3

    if args.cmd == "killswitch-panic":
        payload = {"action": "panic", "reason": args.reason, "actor": args.actor}
        status, body = api_request(
            args.base_url, "/api/v1/killswitch/state", method="POST", payload=payload, license_key=args.license_key
        )
        print(json.dumps(body, indent=2))
        return 0 if status == 200 else 3

    if args.cmd == "killswitch-off":
        payload: dict[str, Any] = {"action": "off", "reason": args.reason}
        if args.vendor:
            payload["vendor"] = args.vendor
        if args.scope:
            payload["scope"] = args.scope
        status, body = api_request(
            args.base_url, "/api/v1/killswitch/state", method="POST", payload=payload, license_key=args.license_key
        )
        print(json.dumps(body, indent=2))
        return 0 if status == 200 else 3

    if not args.admin_token:
        err = "killswitch-resume requires --admin-token or INTEGRITY_OWNER_ADMIN_TOKEN"
        print(json.dumps({"ok": False, "error": err}))
        return 2
    status, body = api_request(
        args.base_url,
        "/api/v1/killswitch/state",
        method="POST",
        payload={"action": "resume", "reason": args.reason},
        license_key=args.license_key,
        owner_admin_token=args.admin_token,
    )
    print(json.dumps(body, indent=2))
    return 0 if status == 200 else 3


if __name__ == "__main__":
    sys.exit(main())
