import sys
import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import LineString, Polygon, box

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from build_runtime_map import Local, clear_roofs, settle_banks  # noqa: E402

META = {"spacing": 8.0, "x0": 0.0, "z0": 0.0, "nx": 21, "nz": 21}


class SettleBanks(unittest.TestCase):
    """Bank heights are carried across water, so they must not raise pier islands or sink below the water."""

    def setUp(self):
        self.local = Local(1000.0, 2000.0, 1)
        self.river = box(1000, 1880, 1160, 1960)  # local z 40 to 120
        self.terrain = np.full((21, 21), 7.0)

    def test_banks_keep_their_height_beside_a_low_deck(self):
        # Stage 3 lowered the ground under every deck near water; that sank the quays at the Millennium Bridge and opened
        # the pit in the Stage 3.1 report. Land now keeps its LiDAR height, whatever crosses it.
        self.assertEqual(settle_banks(self.terrain, META, self.local, [(self.river, 0.0)]), 0)
        self.assertTrue((self.terrain == 7.0).all())

    def test_narrow_piers_stand_just_above_the_water(self):
        river = Polygon(self.river.exterior.coords, [box(1076, 1900, 1084, 1940).exterior.coords])
        settle_banks(self.terrain, META, self.local, [(river, 0.0)])
        self.assertEqual(self.terrain[10, 10], 2.0)
        self.assertEqual(self.terrain[0, 10], 7.0)  # on the far bank

    def test_no_bank_lies_below_the_water(self):
        self.terrain[10, 2] = -3.0
        settle_banks(self.terrain, META, self.local, [(self.river, 0.5)])
        self.assertAlmostEqual(self.terrain[10, 2], 0.75)


class ClearRoofs(unittest.TestCase):
    """Ground may not grow through the flat roof of a building cut into a slope."""

    def setUp(self):
        self.terrain = np.full((21, 21), 20.0)
        self.building = {"mh": 0.0, "b": 10.0, "h": 6.0, "p": [[40, 40, 100, 40, 100, 100, 40, 100]]}

    def test_only_nodes_inside_the_building_drop(self):
        self.assertGreater(clear_roofs(self.terrain, META, [self.building], []), 0)
        self.assertAlmostEqual(self.terrain[8, 8], 15.5)
        self.assertEqual(self.terrain[8, 3], 20.0)

    def test_a_podium_people_walk_over_keeps_its_ground(self):
        clear_roofs(self.terrain, META, [self.building], [LineString([(0, 64), (160, 64)])])
        self.assertEqual(self.terrain[8, 8], 20.0)


if __name__ == "__main__":
    unittest.main()
