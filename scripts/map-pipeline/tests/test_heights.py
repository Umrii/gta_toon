"""Unit tests for height parsing/resolution. Run: python -m unittest discover -s scripts/map-pipeline/tests"""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from heights import (LidarEvidence, lidar_assessment, parse_direction_deg, parse_length_m,  # noqa: E402
                     parse_levels, resolve_height, resolve_min_height)

CFG = json.loads((Path(__file__).resolve().parents[3] / "data" / "configs" / "city-build.json").read_text("utf-8"))
GOOD_LIDAR = LidarEvidence(pixels=200, above_fraction=0.95, height_p90_m=17.4, dsm_std_m=1.2)


class ParseTests(unittest.TestCase):
    def test_lengths(self) -> None:
        self.assertEqual(parse_length_m("12"), 12.0)
        self.assertEqual(parse_length_m("12.5 m"), 12.5)
        self.assertEqual(parse_length_m("12,5"), 12.5)
        self.assertAlmostEqual(parse_length_m("40'") or 0, 12.192, places=3)
        self.assertAlmostEqual(parse_length_m("10'6\"") or 0, 3.2, places=2)
        self.assertAlmostEqual(parse_length_m("100 ft") or 0, 30.48, places=2)
        self.assertEqual(parse_length_m("15;20"), 15.0)
        for bad in (None, "", "tall", float("nan"), "-3"):
            self.assertIsNone(parse_length_m(bad))

    def test_levels(self) -> None:
        self.assertEqual(parse_levels("4"), 4.0)
        self.assertEqual(parse_levels("2.5"), 2.5)
        self.assertIsNone(parse_levels("-1"))
        self.assertIsNone(parse_levels("many"))

    def test_direction(self) -> None:
        self.assertEqual(parse_direction_deg("SW"), 225.0)
        self.assertEqual(parse_direction_deg("370"), 10.0)


class ResolveTests(unittest.TestCase):
    def test_osm_height_wins(self) -> None:
        r = resolve_height({"building": "yes", "height": "20", "building:levels": "3"}, GOOD_LIDAR, CFG)
        self.assertEqual((r.height_m, r.source, r.confidence), (20.0, "osm_height", "high"))

    def test_levels_before_lidar(self) -> None:
        r = resolve_height({"building": "office", "building:levels": "5"}, GOOD_LIDAR, CFG)
        self.assertEqual(r.source, "osm_levels_estimate")
        self.assertAlmostEqual(r.height_m, 5 * CFG["storey_height_m"]["office"])

    def test_levels_include_roof_height(self) -> None:
        r = resolve_height({"building": "house", "building:levels": "2", "roof:height": "3"}, None, CFG)
        self.assertAlmostEqual(r.height_m, 2 * CFG["storey_height_m"]["house"] + 3)

    def test_lidar_used_when_no_tags(self) -> None:
        r = resolve_height({"building": "yes"}, GOOD_LIDAR, CFG)
        self.assertEqual((r.source, r.confidence, r.height_m), ("lidar_estimate", "medium", 17.4))

    def test_vegetation_like_lidar_rejected(self) -> None:
        trees = LidarEvidence(pixels=200, above_fraction=0.3, height_p90_m=12, dsm_std_m=5)
        self.assertEqual(lidar_assessment(trees, CFG), (False, "mostly_ground_or_vegetation"))
        r = resolve_height({"building": "house"}, trees, CFG)
        self.assertEqual((r.source, r.confidence), ("fallback_estimate", "low"))
        self.assertEqual(r.height_m, CFG["fallback_height_m"]["house"])

    def test_rough_lidar_low_confidence(self) -> None:
        rough = LidarEvidence(pixels=200, above_fraction=0.65, height_p90_m=12, dsm_std_m=2)
        self.assertEqual(lidar_assessment(rough, CFG), (True, "low"))

    def test_min_height(self) -> None:
        self.assertEqual(resolve_min_height({"min_height": "6"}, "yes", CFG), (6.0, "osm_min_height"))
        mh, src = resolve_min_height({"building:min_level": "2"}, "office", CFG)
        self.assertEqual(src, "osm_min_level_estimate")
        self.assertAlmostEqual(mh, 2 * CFG["storey_height_m"]["office"])
        self.assertEqual(resolve_min_height({}, "yes", CFG), (0.0, "default_ground"))


if __name__ == "__main__":
    unittest.main()
