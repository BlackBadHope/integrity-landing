"""Verify all vector SVG chart assets are strict well-formed XML with accessible titles/descriptions."""
from __future__ import annotations

import json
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

    def test_public_telemetry_snapshots_synchronized_and_honest_attribution(self) -> None:
        tel_p = ROOT / "assets" / "telemetry" / "telemetry-snapshot.json"
        evo_p = ROOT / "assets" / "telemetry" / "evolution-snapshot.json"
        tel = json.loads(tel_p.read_text(encoding="utf-8"))
        evo = json.loads(evo_p.read_text(encoding="utf-8"))
        self.assertEqual(tel["snapshot_utc"], evo["snapshot_utc"])
        self.assertEqual(tel["xyz_matrix_synchronized_total"], evo["xyz_matrix_synchronized_total"])
        self.assertIn("definitions_and_formulas", tel)
        self.assertIn("real_recorded_load_replay", tel)
        # Anti-regression: never misattribute 80.1% Medor bus wait to legacy browser sessions
        evo_html = (ROOT / "evolution.html").read_text(encoding="utf-8").lower()
        self.assertNotIn("80.1% browser queue", evo_html)
        self.assertIn("43.7%", evo_html)
        self.assertIn("77.6%", evo_html)


if __name__ == "__main__":
    unittest.main()
