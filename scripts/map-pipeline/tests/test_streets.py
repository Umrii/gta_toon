"""Street topology rules: chunk seams, shorelines, decks, approaches, portals and archways."""
import math
import sys
import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import LineString, Polygon, box
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import approaches  # noqa: E402
import decks  # noqa: E402
import portals  # noqa: E402
import streets  # noqa: E402


def way(i, pts, y=None, **over):
    p = [v for q in pts for v in q]
    return {"id": i, "kind": "road", "c": "residential", "w": 6.0, "p": p, "b": y is not None, "ly": 0, **({"y": y} if y else {}), **over}


class ChunkSeams(unittest.TestCase):
    def test_thinning_a_ring_keeps_every_vertex_on_the_chunk_edge(self):
        cell = (0.0, 0.0, 128.0, 128.0)
        edge = [(128.0, z) for z in (10.0, 10.02, 25.5, 40.0)]
        ring = [(100.0, 10.0), *edge, (100.0, 40.0), (100.01, 25.0), (100.0, 10.0)]
        out = streets.simplify_ring(ring, cell, 0.05)
        for v in edge:
            self.assertIn(v, out)
        self.assertNotIn((100.01, 25.0), out)


class Shoreline(unittest.TestCase):
    TERRAIN = {"spacing": 4.0, "x0": 0.0, "z0": 0.0, "nx": 65, "nz": 65}

    def test_land_and_water_tile_the_cells_without_gap_or_overlap(self):
        water = [{"p": [[30.3, -10, 70.7, -10, 90.1, 300, 41.9, 300]]}]
        river = Polygon(np.reshape(water[0]["p"][0], (-1, 2)))
        out = streets.shoreline(self.TERRAIN, 128.0, water)
        self.assertEqual(out["cells"], 32)
        for key, chunk in out["chunks"].items():
            ox, oz = (int(v) * 128 for v in key.split("_"))
            cells = unary_union([box(ox + (k % 32) * 4, oz + (k // 32) * 4, ox + (k % 32) * 4 + 4, oz + (k // 32) * 4 + 4) for k in chunk["skip"]])
            land = unary_union([Polygon(np.reshape(r[0], (-1, 2)) / 100 + (ox, oz)) for r in chunk["land"]])
            bank = river.exterior.intersection(cells).length  # coordinates are whole centimetres, so allow under 1 cm along the bank
            self.assertLess(land.intersection(river).area, bank * 0.01)
            self.assertLess(cells.difference(river).symmetric_difference(land).area, bank * 0.01)


class Decks(unittest.TestCase):
    def test_ways_joined_end_to_end_share_one_surface_with_no_gap(self):
        a, b = way("way/a", [(0, 0), (40, 0)], [5.0, 6.0]), way("way/b", [(40, 0), (70, 25)], [6.0, 6.5])
        out, _, counts = decks.build([a, b], set(), lambda x, z: 0.0, 3.0)
        self.assertEqual(len(out["groups"]), 1)
        self.assertEqual(counts["ways"], 2)
        tops = [Polygon(np.reshape(p[0], (-1, 3))[:, :2]) for ps in out["groups"][0]["surfaces"].values() for p in ps]
        deck = unary_union([t.buffer(0.02) for t in tops])
        self.assertTrue(deck.contains(LineString([(1, 0), (40, 0), (69, 24.1)])))
        ys = [v for ps in out["groups"][0]["surfaces"].values() for p in ps for v in p[0][2::3]]
        self.assertGreaterEqual(min(ys), 4.99)
        self.assertLessEqual(max(ys), 6.51)

    def test_ways_that_cross_on_different_levels_stay_apart(self):
        a, b = way("way/a", [(0, 0), (60, 0)], [5.0, 5.0]), way("way/b", [(30, -30), (30, 30)], [14.0, 14.0], ly=1)
        out, _, _ = decks.build([a, b], set(), lambda x, z: 0.0, 3.0)
        self.assertEqual(sorted(g["ways"] for g in out["groups"]), [["way/a"], ["way/b"]])

    def test_a_way_that_carries_on_leaves_a_gate_in_the_parapet(self):
        out, _, _ = decks.build([way("way/a", [(0, 0), (40, 0)], [5.0, 5.0]), way("way/g", [(40, 0), (80, 0)])], set(), lambda x, z: 0.0, 3.0)
        self.assertEqual([g[:2] for g in out["groups"][0]["gates"]], [[40, 0]])


class Approaches(unittest.TestCase):
    def test_a_deck_ends_on_the_ground_beyond_it_when_no_surface_carries_on(self):
        ground = lambda e, n: 5.0  # noqa: E731
        wall = lambda e, n: 8.0 if abs(e) < 2 else 5.0  # noqa: E731  # a parapet right at the end
        y, source = approaches.end_height((0.0, 0.0), [LineString([(0, 0), (30, 0)])], ground, wall)
        self.assertEqual((y, source), (5.0, "ground"))

    def test_an_embankment_carries_the_deck_height_on(self):
        surface = lambda e, n: max(0.0, 8.0 - 0.02 * abs(e))  # noqa: E731
        y, source = approaches.end_height((0.0, 0.0), [LineString([(0, 0), (30, 0)])], lambda e, n: 0.0, surface)
        self.assertEqual(source, "surface")
        self.assertAlmostEqual(y, 8.0, delta=0.1)


class Mouths(unittest.TestCase):
    ROAD = {"id": "way/r", "c": "tertiary", "w": 7.0, "line": LineString([(-60, 0), (0, 0)])}
    TUNNEL = {"id": "way/t", "c": "tertiary", "w": 7.0, "line": LineString([(0, 0), (80, 0)])}

    def test_a_portal_stands_where_the_road_meets_the_hill(self):
        hill = lambda x, z: min(9.0, max(0.0, x * 0.5))  # noqa: E731
        out, _ = portals.portals([self.ROAD], [self.TUNNEL], [], hill)
        self.assertEqual(len(out), 1)
        self.assertLess(abs(out[0]["x"]), 4)
        self.assertAlmostEqual(out[0]["dx"], 1.0, places=2)  # into the hill
        self.assertLess(out[0]["y"], 1.0)

    def test_no_portal_on_level_ground(self):
        out, counts = portals.portals([self.ROAD], [self.TUNNEL], [], lambda x, z: 3.0)
        self.assertEqual(out, [])
        self.assertGreater(counts["level"], 0)

    def test_an_archway_opens_on_both_sides_of_the_building(self):
        block = {"id": "way/b", "t": "yes", "mh": 0.0, "p": [[0, 0, 20, 0, 20, 12, 0, 12]]}
        lane = {"c": "service", "w": 3.5, "line": LineString([(10, -15), (10, 30)])}
        out, n = portals.passages([lane], [block])
        self.assertEqual(n, 2)
        doors = np.reshape(out["way/b"], (-1, 5))
        self.assertEqual(sorted(doors[:, 1]), [0, 12])
        for x, z, _, dx, dz in doors:  # each points into the building
            self.assertGreater((10 - x) * dx + (6 - z) * dz, 0)
            self.assertTrue(math.isclose(math.hypot(dx, dz), 1, abs_tol=0.01))


if __name__ == "__main__":
    unittest.main()
