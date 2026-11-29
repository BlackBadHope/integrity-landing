"""Unit tests for the zero-dependency Integrity Cloud Control Plane CLI client."""

from __future__ import annotations

import hashlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from typing import TYPE_CHECKING
from unittest import mock

if TYPE_CHECKING:
    from typing import Self

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "clients"))
import integrity_cloud_cli as cli


class _FakeResponse:
    def __init__(self, status: int, body: dict[str, object]) -> None:
        self.status = status
        self._data = json.dumps(body).encode("utf-8")

    def read(self) -> bytes:
        return self._data

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_exc: object) -> bool:
        return False


class TestIntegrityCloudCLI(unittest.TestCase):
    def test_health_sends_custom_user_agent(self) -> None:
        captured: dict[str, object] = {}

        def fake_urlopen(req: object, timeout: int = 15) -> _FakeResponse:
            captured["url"] = getattr(req, "full_url", "")
            captured["ua"] = dict(req.header_items()).get("User-agent")  # type: ignore[attr-defined]
            return _FakeResponse(200, {"ok": True, "service": "integrity-harness-control-plane"})

        with (
            mock.patch("urllib.request.urlopen", side_effect=fake_urlopen),
            mock.patch("sys.stdout", new_callable=io.StringIO),
        ):
            rc = cli.main(["--base-url", "https://example.test", "health"])
        self.assertEqual(rc, 0)
        self.assertEqual(captured["url"], "https://example.test/api/v1/health")
        self.assertEqual(captured["ua"], cli.USER_AGENT)

    def test_license_claim_posts_normalized_email_and_order_id(self) -> None:
        captured: dict[str, object] = {}

        def fake_urlopen(req: object, timeout: int = 15) -> _FakeResponse:
            captured["url"] = getattr(req, "full_url", "")
            captured["json"] = json.loads(req.data.decode("utf-8"))  # type: ignore[attr-defined]
            return _FakeResponse(200, {"ok": True, "license_key": "IH-1111-2222", "status": "active"})

        with (
            mock.patch("urllib.request.urlopen", side_effect=fake_urlopen),
            mock.patch("sys.stdout", new_callable=io.StringIO),
        ):
            rc = cli.main(
                [
                    "--base-url",
                    "https://example.test",
                    "license-claim",
                    "--order-id",
                    "ord_001",
                    "--email",
                    "Buyer@Example.COM",
                ]
            )
        self.assertEqual(rc, 0)
        self.assertEqual(captured["url"], "https://example.test/api/v1/license/claim")
        self.assertEqual(captured["json"], {"order_id": "ord_001", "email": "buyer@example.com"})

    def test_witness_notarize_hashes_file_locally_and_matches_server_schema(self) -> None:
        sent_body: dict[str, object] = {}

        def fake_urlopen(req: object, timeout: int = 15) -> _FakeResponse:
            sent_body["json"] = json.loads(req.data.decode("utf-8"))  # type: ignore[attr-defined]
            sent_body["auth"] = dict(req.header_items()).get("Authorization")  # type: ignore[attr-defined]
            return _FakeResponse(201, {"ok": True, "receipt": {"seq": 1}})

        with tempfile.TemporaryDirectory() as td:
            sample = Path(td) / "secret_code.py"
            sample.write_text("TOP_SECRET_SOURCE_CODE = True\n", encoding="utf-8")
            expected_sha = hashlib.sha256(sample.read_bytes()).hexdigest()
            sample_key = "IH-" + "0000"
            with (
                mock.patch("urllib.request.urlopen", side_effect=fake_urlopen),
                mock.patch("sys.stdout", new_callable=io.StringIO),
            ):
                rc = cli.main(
                    [
                        "--base-url",
                        "https://example.test",
                        "--license-key",
                        sample_key,
                        "witness-notarize",
                        "--host-id",
                        "dev-box-1",
                        "--agent-id",
                        "claude-code",
                        "--turn-id",
                        "turn-42",
                        "--file",
                        str(sample),
                        "--coverage-debt",
                        "1",
                        "--tool-count",
                        "5",
                        "--tokens-total",
                        "9800",
                    ]
                )
        self.assertEqual(rc, 0)
        self.assertEqual(sent_body["auth"], f"Bearer {sample_key}")
        body = sent_body["json"]
        assert isinstance(body, dict)
        self.assertEqual(body["host_id"], "dev-box-1")
        self.assertEqual(body["agent_id"], "claude-code")
        self.assertEqual(body["turn_id"], "turn-42")
        self.assertEqual(body["event_sha256"], expected_sha)
        self.assertEqual(body["coverage_debt"], 1)
        self.assertEqual(body["tool_count"], 5)
        self.assertEqual(body["tokens_total"], 9800)
        self.assertNotIn("TOP_SECRET_SOURCE_CODE", json.dumps(body))

    def test_witness_list_passes_host_id_query_param(self) -> None:
        captured: dict[str, object] = {}

        def fake_urlopen(req: object, timeout: int = 15) -> _FakeResponse:
            captured["url"] = getattr(req, "full_url", "")
            return _FakeResponse(200, {"ok": True, "head": {"seq": 2}})

        with (
            mock.patch("urllib.request.urlopen", side_effect=fake_urlopen),
            mock.patch("sys.stdout", new_callable=io.StringIO),
        ):
            rc = cli.main(
                [
                    "--base-url",
                    "https://example.test",
                    "--license-key",
                    "IH-1111",
                    "witness-list",
                    "--host-id",
                    "prod-box-7",
                ]
            )
        self.assertEqual(rc, 0)
        self.assertEqual(captured["url"], "https://example.test/api/v1/witness/notarize?host_id=prod-box-7")

    def test_killswitch_commands_send_target_schema(self) -> None:
        sent: list[tuple[dict[str, object], str | None]] = []

        def fake_urlopen(req: object, timeout: int = 15) -> _FakeResponse:
            headers = dict(req.header_items())  # type: ignore[attr-defined]
            sent.append((json.loads(req.data.decode("utf-8")), headers.get("X-owner-admin-token")))  # type: ignore[attr-defined]
            return _FakeResponse(200, {"ok": True, "state": {}})

        sample_key = "IH-2222"
        admin = "owner-secret-xyz"
        cases = [
            (["killswitch-off", "--target", "Claude", "--reason", "halt"], None, "off", "claude"),
            (["killswitch-scope-off", "--target", "Deploy", "--reason", "freeze"], None, "scope-off", "deploy"),
            (["--admin-token", admin, "killswitch-on", "--target", "Claude"], admin, "on", "claude"),
            (["--admin-token", admin, "killswitch-scope-on", "--target", "Deploy"], admin, "scope-on", "deploy"),
        ]

        for extra_args, expected_admin, expected_action, expected_target in cases:
            sent.clear()
            with (
                mock.patch("urllib.request.urlopen", side_effect=fake_urlopen),
                mock.patch("sys.stdout", new_callable=io.StringIO),
            ):
                rc = cli.main(["--base-url", "https://example.test", "--license-key", sample_key, *extra_args])
            self.assertEqual(rc, 0)
            payload, hdr_admin = sent[0]
            self.assertEqual(payload["action"], expected_action)
            self.assertEqual(payload["target"], expected_target)
            self.assertNotIn("vendor", payload)
            self.assertNotIn("scope", payload)
            self.assertEqual(hdr_admin, expected_admin)

    def test_missing_license_key_fails_closed(self) -> None:
        with mock.patch.dict("os.environ", {"INTEGRITY_LICENSE_KEY": ""}, clear=False), mock.patch(
            "sys.stdout", new_callable=io.StringIO
        ):
            rc = cli.main(["killswitch-get"])
        self.assertEqual(rc, 2)

    def test_restore_commands_require_admin_token(self) -> None:
        sample_key = "IH-" + "1111"
        for cmd_args in (
            ["killswitch-resume"],
            ["killswitch-on", "--target", "claude"],
            ["killswitch-scope-on", "--target", "deploy"],
        ):
            with mock.patch.dict("os.environ", {"INTEGRITY_OWNER_ADMIN_TOKEN": ""}, clear=False), mock.patch(
                "sys.stdout", new_callable=io.StringIO
            ):
                rc = cli.main(["--license-key", sample_key, *cmd_args])
            self.assertEqual(rc, 2)

    def test_heartbeat_and_audit_block_commands(self) -> None:
        sent: list[tuple[str, dict[str, object]]] = []

        def fake_urlopen(req: object, timeout: int = 15) -> _FakeResponse:
            sent.append((getattr(req, "full_url", ""), json.loads(req.data.decode("utf-8"))))  # type: ignore[attr-defined]
            return _FakeResponse(200, {"ok": True})

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen), mock.patch(
            "sys.stdout", new_callable=io.StringIO
        ):
            rc1 = cli.main(
                [
                    "--base-url",
                    "https://example.test",
                    "--license-key",
                    "IHA-TEST-KEY",
                    "heartbeat",
                    "--host-id",
                    "ops-node-1",
                    "--agents",
                    "claude,codex,antigravity",
                ]
            )
            rc2 = cli.main(
                [
                    "--base-url",
                    "https://example.test",
                    "--license-key",
                    "IHA-TEST-KEY",
                    "audit-block",
                    "--host-id",
                    "ops-node-1",
                    "--actor",
                    "claude",
                    "--action",
                    "deploy",
                    "--reason",
                    "master panic active",
                ]
            )
        self.assertEqual(rc1, 0)
        self.assertEqual(rc2, 0)
        self.assertEqual(sent[0][0], "https://example.test/api/v1/hosts/heartbeat")
        self.assertEqual(sent[0][1]["event_type"], "heartbeat")
        self.assertEqual(sent[0][1]["agents"], ["claude", "codex", "antigravity"])
        self.assertEqual(sent[1][1]["event_type"], "block")
        self.assertEqual(sent[1][1]["action"], "deploy")


if __name__ == "__main__":
    unittest.main()
