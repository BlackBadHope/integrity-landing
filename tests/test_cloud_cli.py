"""Unit tests for the zero-dependency Integrity Cloud Control Plane CLI client."""

from __future__ import annotations

import hashlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "clients"))
import integrity_cloud_cli as cli


class _FakeResponse:
    def __init__(self, status: int, body: dict[str, object]) -> None:
        self.status = status
        self._data = json.dumps(body).encode("utf-8")

    def read(self) -> bytes:
        return self._data

    def __enter__(self) -> _FakeResponse:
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

    def test_witness_notarize_hashes_file_locally_without_uploading_contents(self) -> None:
        sent_body: dict[str, object] = {}

        def fake_urlopen(req: object, timeout: int = 15) -> _FakeResponse:
            sent_body["json"] = json.loads(req.data.decode("utf-8"))  # type: ignore[attr-defined]
            sent_body["auth"] = dict(req.header_items()).get("Authorization")  # type: ignore[attr-defined]
            return _FakeResponse(201, {"ok": True, "receipt_id": "sha256:abc"})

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
                        "--event-id",
                        "ev-1",
                        "--summary",
                        "deploy verified",
                        "--file",
                        str(sample),
                    ]
                )
        self.assertEqual(rc, 0)
        self.assertEqual(sent_body["auth"], f"Bearer {sample_key}")
        body = sent_body["json"]
        assert isinstance(body, dict)
        self.assertEqual(body["artifact_sha256"], expected_sha)
        self.assertNotIn("TOP_SECRET_SOURCE_CODE", json.dumps(body))

    def test_missing_license_key_fails_closed(self) -> None:
        with mock.patch.dict("os.environ", {"INTEGRITY_LICENSE_KEY": ""}, clear=False), mock.patch(
            "sys.stdout", new_callable=io.StringIO
        ):
            rc = cli.main(["killswitch-get"])
        self.assertEqual(rc, 2)

    def test_resume_requires_admin_token(self) -> None:
        sample_key = "IH-" + "1111"
        with mock.patch.dict("os.environ", {"INTEGRITY_OWNER_ADMIN_TOKEN": ""}, clear=False), mock.patch(
            "sys.stdout", new_callable=io.StringIO
        ):
            rc = cli.main(["--license-key", sample_key, "killswitch-resume"])
        self.assertEqual(rc, 2)


if __name__ == "__main__":
    unittest.main()
