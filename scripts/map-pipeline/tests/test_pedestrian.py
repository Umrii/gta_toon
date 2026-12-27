"""The walking-network validator must catch planted mistakes, and the raster helpers must measure correctly."""
import copy
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pedestrian import PAVE, Grid  # noqa: E402
from validate_pedestrian import validate  # noqa: E402

BOX = {"id": "way/9", "mh": 0, "p": [[10, 10, 20, 10, 20, 20, 10, 20]]}


def network() -> dict:
    """Three named bridges in a line of pavement, long enough to be kept."""
    xs = [0, 100, 200, 300, 400]
    kinds = [("p", None), ("d", 0), ("d", 1), ("d", 2)]
    edges = [{"a": i, "b": i + 1, "k": k, "w": 1, "g": 0, **({} if n is None else {"n": n}), "p": [xs[i], 0, 0.16, 1, xs[i + 1], 0, 0.16, 1]} for i, (k, n) in enumerate(kinds)]
    return {"nodes": [v for x in xs for v in (x, 0)], "names": ["Gateshead Millennium Bridge", "Swing Bridge", "Tyne Bridge"], "edges": edges, "benches": [], "views": [], "perches": [], "loops": []}


def check(net: dict, buildings=(), water=(), ways=()) -> dict:
    r = validate(net, list(buildings), list(water), list(ways), (-50, -50, 450, 50), set())
    return {k: v["count"] for k, v in r["checks"].items() if v["count"] and v["level"] == "error"}


class Validator(unittest.TestCase):
    def test_clean_network_passes(self):
        self.assertEqual(check(network(), [BOX]), {})

    def test_catches_each_kind_of_bad_line(self):
        across = {"id": "way/1", "mh": 0, "p": [[40, -5, 60, -5, 60, 5, 40, 5]]}
        self.assertIn("inside_building", check(network(), [across]))
        self.assertIn("in_water", check(network(), water=[{"p": across["p"]}]))
        self.assertIn("on_railway", check(network(), ways=[{"id": "r", "kind": "rail", "c": "rail", "w": 3, "b": False, "p": [50, -20, 50, 20]}]))
        self.assertIn("on_carriageway", check(network(), ways=[{"id": "s", "kind": "road", "c": "residential", "w": 6, "b": False, "p": [50, -20, 50, 20]}]))

    def test_raised_buildings_and_bridges_do_not_block(self):
        over = {"id": "way/1", "mh": 4, "p": [[40, -5, 60, -5, 60, 5, 40, 5]]}
        self.assertEqual(check(network(), [over], ways=[{"id": "r", "kind": "rail", "c": "rail", "w": 3, "b": True, "p": [50, -20, 50, 20]}]), {})

    def test_catches_a_broken_bridge_and_a_level_jump(self):
        net = network()
        net["edges"][2]["b"] = net["edges"][3]["a"] = 3
        cut = copy.deepcopy(net)
        cut["edges"].pop(1)
        self.assertIn("bridge_not_connected", check(cut))
        net["edges"][2]["p"][2] = 9
        self.assertIn("deck_joins_ground_midway", check(net))

    def test_catches_bad_references(self):
        net = network()
        net["edges"][0]["b"] = 99
        net["benches"] = [[0, 0.1, 50, 0, 0, 0]]
        found = check(net)
        self.assertIn("bad_reference", found)
        self.assertIn("anchor_reference", found)


class Clearance(unittest.TestCase):
    def test_distance_to_the_edge_of_paving(self):
        g = Grid(0, 0, 20, 20, 0.25)
        g.poly([np.array([[5, 0], [9, 0], [9, 20], [5, 20]], float)], PAVE)
        room = g.clearance(np.asarray(g.img) == PAVE)
        self.assertAlmostEqual(float(room[40, 28]), 2.0, delta=0.3)
        self.assertEqual(float(room[40, 4]), 0.0)


if __name__ == "__main__":
    unittest.main()
