import sys
import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import Polygon, box

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from build_runtime_map import Local, settle_banks  # noqa: E402

META = {"spacing": 8.0, "x0": 0.0, "z0": 0.0, "nx": 21, "nz": 21}


class SettleBanks(unittest.TestCase):
    """Bank heights are carried across water, so they must not block bridges or raise pier islands."""

    def setUp(self):
        self.local = Local(1000.0, 2000.0, 1)
        self.river = box(1000, 1880, 1160, 1960)  # local z 40 to 120
        self.terrain = np.full((21, 21), 7.0)

    def test_ground_stays_below_a_deck_over_water_and_is_untouched_elsewhere(self):
        deck = {"b": True, "w": 6, "p": [80, 0, 80, 160], "y": [5.0, 5.0]}
        self.assertGreater(settle_banks(self.terrain, META, self.local, [(self.river, 0.0)], [deck]), 0)
        self.assertLess(self.terrain[10, 10], 5.0)
        self.assertEqual(self.terrain[10, 2], 7.0)  # far from the deck
        self.assertEqual(self.terrain[0, 10], 7.0)  # on land, under the approach

    def test_narrow_piers_stand_just_above_the_water(self):
        river = Polygon(self.river.exterior.coords, [box(1076, 1900, 1084, 1940).exterior.coords])
        settle_banks(self.terrain, META, self.local, [(river, 0.0)], [])
        self.assertEqual(self.terrain[10, 10], 2.0)

    def test_ordinary_roads_change_nothing(self):
        self.assertEqual(settle_banks(self.terrain, META, self.local, [(self.river, 0.0)], [{"b": False, "w": 6, "p": [80, 0, 80, 160]}]), 0)


if __name__ == "__main__":
    unittest.main()
