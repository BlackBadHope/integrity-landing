"""Verify all vector SVG chart assets are strict well-formed XML with accessible titles/descriptions."""
from __future__ import annotations

from pathlib import Path
import unittest
import xml.etree.ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]


class TestTelemetrySvgAssets(unittest.TestCase):
    def test_telemetry_svgs_are_strict_xml_and_accessible(self) -> None:
        svg_dir = ROOT / "assets" / "telemetry"
        svgs = sorted(svg_dir.glob("*.svg"))
        self.assertGreaterEqual(len(svgs), 3, "expected at least 3 telemetry evolution SVGs")
        for svg_path in svgs:
            raw = svg_path.read_text(encoding="utf-8")
            root = ET.fromstring(raw)
            self.assertTrue(root.tag.endswith("svg"), f"{svg_path.name} root tag must be <svg>")
            has_title = any(el.tag.endswith("title") and (el.text or "").strip() for el in root.iter())
            has_desc = any(el.tag.endswith("desc") and (el.text or "").strip() for el in root.iter())
            self.assertTrue(has_title, f"{svg_path.name} missing <title>")
            self.assertTrue(has_desc, f"{svg_path.name} missing <desc>")


if __name__ == "__main__":
    unittest.main()
