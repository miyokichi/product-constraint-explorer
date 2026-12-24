import json
import unittest
from pathlib import Path

from engine import analyze, bounds, evaluate, extract


class TestPair(unittest.TestCase):
    def setUp(self):
        self.g = extract("demo.gds")
        self.p = json.loads(Path("demo.json").read_text(encoding="utf-8"))

    def test_units_and_hierarchy(self):
        self.assertEqual(self.g["objects"]["V1"]["cell"], "PAIR")
        self.assertEqual(self.g["objects"]["M1_A"]["bbox_nm"], [1000,450,11000,550])
        self.assertEqual(self.g["via_width"],65)

    def test_nominal(self):
        r = evaluate(self.g,self.p)
        self.assertAlmostEqual(r["R"],5000/90)
        self.assertAlmostEqual(r["C"],0.38368147)
        self.assertEqual([v["value"] for v in r["rules"].values()], [100,80,62.5,80,-2.5])
        self.assertEqual(r["rules"]["enclosure"]["margin"],-7.5)

    def test_conflict(self):
        b = bounds(self.g,self.p)
        self.assertEqual(b["conflicts"],[["space","enclosure"]])
        self.assertIsNone(b["feasible_nm"])
        self.assertAlmostEqual(b["intervals_nm"]["R_max"][0],10/3)
        self.assertEqual(b["intervals_nm"]["enclosure"][0],15)
        self.assertEqual(b["intervals_nm"]["space"][1],10)

    def test_boundaries(self):
        self.p["overlay_pm_nm"] = 5
        self.assertEqual(bounds(self.g,self.p)["feasible_nm"],[5,10])
        for d in [4.999,5,7,10,10.001]:
            r = evaluate(self.g,self.p,d)
            self.assertEqual(all(v["status"]=="PASS" for v in r["rules"].values()),5<=d<=10)
        self.p["overlay_pm_nm"] = 7.5
        self.assertEqual(bounds(self.g,self.p)["feasible_nm"],[10,10])

    def test_independent_design(self):
        self.p.update(overlay_pm_nm=5,design_width_min_nm=101)
        self.assertIsNone(bounds(self.g,self.p)["feasible_nm"])
        self.assertEqual(evaluate(self.g,self.p,10)["rules"]["GDR_width"]["status"],"FAIL")

    def test_unknown(self):
        for d in [-80,80]:
            r = evaluate(self.g,self.p,d)
            self.assertIsNone(r["C"])
            self.assertEqual(r["rules"]["R_max"]["status"],"UNKNOWN")

    def test_end_and_offset(self):
        self.g["offset"] = 2
        self.assertEqual(bounds(self.g,self.p)["intervals_nm"]["enclosure"][0],19)
        self.g["end_clearance"] = 14
        self.assertIsNone(bounds(self.g,self.p)["intervals_nm"]["enclosure"])

    def test_sensitivity(self):
        s = analyze(self.g,self.p,0)["sensitivity_per_nm"]
        self.assertAlmostEqual(s["R"],-5000/90**2)
        self.assertAlmostEqual(s["enclosure"],0.5)
        self.assertAlmostEqual(s["space"],-1)
        self.assertGreater(s["C"],0)
