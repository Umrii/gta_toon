import sys
import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import Polygon, box

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import massing  # noqa: E402
from classify import classify  # noqa: E402
from validate_map import validate  # noqa: E402

TIERS = {"min_footprint_m2": 240, "min_part_area_m2": 70, "min_part_fraction": 0.05, "min_step_m": 4.5, "max_levels": 5, "simplify_m": 1.6}
ROOF = {"min_pixels": 18, "min_relief_m": 0.45, "min_slope": 0.22, "max_slope": 1.6, "max_span_m": 26, "min_r2": 0.5}
HEIGHTS = {"prefer_lidar_when_levels_agree": True, "levels_conflict_m": 4.0, "levels_conflict_fraction": 0.25, "post_survey_ratio": 1.6,
           "min_area_to_override_levels_m2": 25}


def choose(**kw):
    base = dict(osm_height=None, levels_estimate=None, lidar_height=None, lidar_conf="rejected", lidar_reason="", under_bridge=False,
                area_m2=400, fallback=10, cfg=HEIGHTS)
    return massing.choose_height(**{**base, **kw})


class Heights(unittest.TestCase):
    def test_baltic_lidar_overrules_storeys(self):
        c = choose(levels_estimate=29.7, lidar_height=41.8, lidar_conf="medium", area_m2=1469)
        self.assertEqual((c.source, c.height_m), ("lidar_estimate", 41.8))
        self.assertIn("contradicts", c.reason)

    def test_new_tower_keeps_storeys(self):
        self.assertEqual(choose(levels_estimate=78, lidar_height=17.4, lidar_conf="medium").source, "osm_levels_estimate")

    def test_bridge_deck_is_not_a_roof(self):
        self.assertEqual(choose(levels_estimate=6.6, lidar_height=21.7, lidar_conf="medium", under_bridge=True).height_m, 6.6)

    def test_agreement_is_high_confidence_and_mapped_height_wins(self):
        self.assertEqual(choose(levels_estimate=12, lidar_height=13, lidar_conf="medium").confidence, "high")
        self.assertEqual(choose(osm_height=50, lidar_height=44, lidar_conf="medium").height_m, 50)


class Overlaps(unittest.TestCase):
    def vol(self, key, geom, **tags):
        return massing.Volume(key, geom, {"building": "yes", **tags})

    def run_case(self, *vols, heights=None):
        out, audit = massing.resolve_overlaps(list(vols), lambda g: (heights or (lambda _: 10))(g))
        for i, a in enumerate(out):
            for b in out[i + 1:]:
                if not (a.min_height_from or b.min_height_from):
                    self.assertLess(a.geom.intersection(b.geom).area, 0.01)
        return {v.key: v for v in out}, audit

    def test_contained_building_is_cut_out_and_kept(self):
        out, audit = self.run_case(self.vol("big", box(0, 0, 40, 40)), self.vol("small", box(5, 5, 15, 15)))
        self.assertAlmostEqual(out["big"].geom.area, 1500, delta=3)
        self.assertEqual(audit[0]["kind"], "contained_building")

    def test_site_outline_yields_to_children(self):
        out, audit = self.run_case(self.vol("site", box(0, 0, 20, 10)), self.vol("a", box(0, 0, 10, 10)), self.vol("b", box(10, 0, 20, 10)))
        self.assertLess(out["site"].geom.area, 1)
        self.assertEqual({a["kind"] for a in audit}, {"site_outline"})

    def test_duplicate_and_partial(self):
        out, audit = self.run_case(self.vol("a", box(0, 0, 10, 10)), self.vol("b", box(0, 0, 10, 10.2)))
        self.assertEqual((list(out), audit[0]["kind"]), (["b"], "duplicate"))
        out, audit = self.run_case(self.vol("low", box(0, 0, 10, 10), layer="-1"), self.vol("top", box(5, 0, 25, 10)))
        self.assertAlmostEqual(out["low"].geom.area, 50, delta=0.1)


class Shapes(unittest.TestCase):
    def grid(self, poly, f):
        return massing.sample_grid(poly, lambda x, y: f(x, y), 0.0)

    def test_tower_on_podium_splits_and_conserves_area(self):
        poly = box(0, 0, 60, 30)
        parts = massing.split_tiers(poly, self.grid(poly, lambda x, y: np.where(x < 20, 43.0, 14.0)), TIERS)
        self.assertEqual(len(parts), 2)
        self.assertAlmostEqual(sum(p.area for p in parts), 1800, delta=8)
        self.assertAlmostEqual(min(p.area for p in parts), 600, delta=60)

    def test_uniform_roof_is_not_split(self):
        poly = box(0, 0, 60, 30)
        self.assertEqual(len(massing.split_tiers(poly, self.grid(poly, lambda x, y: 14 + 0.3 * np.sin(x)), TIERS)), 1)

    def test_gabled_roof_is_recovered_on_a_rotated_building(self):
        from shapely import affinity
        poly = affinity.rotate(box(-10, -4, 10, 4), 30)
        c, s = np.cos(np.pi / 6), np.sin(np.pi / 6)
        f = lambda x, y: 9 - 0.7 * np.abs(-s * x + c * y)  # noqa: E731
        fit = massing.fit_roof(self.grid(poly, f), ROOF)
        self.assertEqual(fit.shape, "gabled")
        self.assertAlmostEqual(massing.plane_height(fit.planes, 0, 0), 9, delta=0.35)
        self.assertGreater(fit.r2, 0.9)

    def test_flat_roof_has_no_fit(self):
        poly = box(0, 0, 20, 8)
        self.assertIsNone(massing.fit_roof(self.grid(poly, lambda x, y: 9 + 0 * x), ROOF))


class StyleAndValidation(unittest.TestCase):
    cfg = {"grainger_streets": "^Grey Street$", "victorian_commercial_streets": "^Mosley Street$", "shopping_streets": "^Grey Street$", "tall_building_m": 32}

    def style(self, **kw):
        base = dict(tags={}, building_type="yes", area_m2=500, height_m=16, in_core=True, street="Grey Street", listed=None, override=None, cfg=self.cfg, roll=10)
        return classify(**{**base, **kw})

    def test_evidence_sets_source_and_confidence(self):
        listed = self.style(listed={"grade": "II*", "entry": 1})
        self.assertEqual((listed.profile, listed.source), ("grainger_classical", "heritage_list"))
        self.assertEqual((self.style().source, self.style().confidence), ("heuristic", "low"))
        self.assertEqual(self.style(building_type="church").profile, "religious")
        o = self.style(override={"profile": "modern_glass", "reason": "r"})
        self.assertTrue(o.override and o.source == "manual_override")

    def test_validator_reports_overlap_height_and_provenance(self):
        rec = lambda i, x, **k: {"id": i, "role": "outline", "h": 10, "mh": 0, "src": "lidar_estimate", "lv": 3, "lvs": "e", "pf": "georgian",  # noqa: E731
                                 "p": [[x, 0, x + 10, 0, x + 10, 10, x, 10]], **k}
        prov = {i: {"height_reason": "r", "height_confidence": "low", "part_of": None, "style": {"reason": "r", "source": "heuristic"}} for i in "ab"}
        ok = validate([rec("a", 0), rec("b", 10)], prov, (-50, -50, 50, 50), {})
        self.assertEqual(ok["errors"], 0)
        bad = validate([rec("a", 0), rec("b", 5), rec("c", 30, h=500)], prov, (-50, -50, 50, 50), {"x": {"height_m": 3}})["checks"]
        for k in ("overlapping_volumes", "impossible_height", "missing_height_provenance", "override_without_reason"):
            self.assertGreater(bad[k]["count"], 0, k)


if __name__ == "__main__":
    unittest.main()
