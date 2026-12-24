"""Independent checks of large-layout window selection with the KLayout reader."""

import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from build_viewer import ROOT, RegionLimit, db, describe, read_layout
from make_array import make

SAMPLE = ROOT / "data" / "array" / "large-array.gds"


class WindowTests(unittest.TestCase):
    def test_array_is_reproducible(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "matrix.gds"
            make(path, 1024)
            self.assertEqual(path.read_bytes(), SAMPLE.read_bytes())
        meta = describe(SAMPLE)
        self.assertEqual(meta["cells"], 5)
        self.assertEqual(meta["tops"], [{"name": "PCE_LARGE", "box_nm": [0, 0, 2047640, 1433200]}])

    def test_window_and_auto_fallback(self):
        with self.assertRaises(RegionLimit):
            read_layout(SAMPLE)
        example = read_layout(SAMPLE, auto_region=True)
        self.assertTrue(example["region"]["automatic"])
        self.assertGreater(len(example["shapes"]), 0)
        corner = read_layout(SAMPLE, "PCE_LARGE", [2046000, 1432200, 2047640, 1433200])
        self.assertEqual(len(corner["shapes"]), 15)
        self.assertTrue(corner["region"]["partial"])
        self.assertEqual(corner["digest"], example["digest"])
        self.assertTrue(all(s["path"][:2] == ["PCE_LARGE", "PCE_ARRAY"] for s in corner["shapes"]))

    def test_boundary_and_layer(self):
        # The right edge of CUT_65 is exactly 647.5 nm in top coordinates.
        q = read_layout(SAMPLE, region=[647.5, 399, 648, 400], layers=["1/0", "2/0"])
        self.assertEqual(len(q["shapes"]), 2)
        wire = next(s for s in q["shapes"] if s["layer"] == "1/0")
        self.assertEqual(sorted({x for x, y in wire["points"]}), [0, 1640])
        q = read_layout(SAMPLE, region=[647.51, 399, 648, 400])
        self.assertEqual({s["layer"] for s in q["shapes"]}, {"1/0", "3/0"})

    def test_no_silent_fallback(self):
        for rect in (
            [1, 2, 1, 4],
            [5, 0, 2, 4],
            [0, 0, 1, float("inf")],
            [-1000, -1, -4, 0],
            [1800, 500, 1900, 550],
        ):
            with self.subTest(rect=rect), self.assertRaises(ValueError):
                read_layout(SAMPLE, region=rect)
        with self.assertRaisesRegex(ValueError, "レイヤー"):
            read_layout(SAMPLE, region=[0, 0, 1000, 1000], layers=["99/0"])
        with self.assertRaises(RegionLimit):
            read_layout(SAMPLE, region=[0, 0, 2047640, 1433200], auto_region=True)

    @unittest.skipUnless(shutil.which("node"), "Requires Node.js")
    def test_rotated_array_selection_matches_klayout(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "nested.gds"
            layout = db.Layout()
            layout.dbu = 0.0005
            root, group, leaf = [layout.create_cell(n) for n in ("ROOT", "GROUP", "LEAF")]
            leaf.shapes(layout.layer(20, 7)).insert(db.Box(-5, 0, 125, 180))
            leaf.shapes(layout.layer(10, 0)).insert(
                db.Path([db.Point(-70, 20), db.Point(55, 20)], 21, 10, 10)
            )
            leaf.shapes(layout.layer(10, 0)).insert(
                db.Polygon([db.Point(0, 0), db.Point(45, 20), db.Point(15, 110)])
            )
            for i in range(8):
                group.insert(
                    db.CellInstArray(
                        leaf.cell_index(),
                        db.Trans(i % 4, i >= 4, -500 + i * 2600, 250),
                        db.Vector(-700, 150),
                        db.Vector(120, 750),
                        3,
                        3,
                    )
                )
            root.insert(
                db.CellInstArray(
                    group.cell_index(),
                    db.Trans(3, True, 13000, 7000),
                    db.Vector(3600, 0),
                    db.Vector(0, -22000),
                    3,
                    2,
                )
            )
            # More than one block of irregular non-array SREFs.
            for i in range(519):
                root.insert(
                    db.CellInstArray(
                        leaf.cell_index(),
                        db.Trans(i % 4, i % 7 == 0, -30000 + i * 37, 7000 + i % 5 * 110),
                    )
                )
            layout.write(str(path))
            rects = [
                [-15000, 3400, -14000, 3700],
                [-6000, 3400, -5320, 4200],
                [5700, -4000, 6100, 3800],
                [1300, -14000, 15000, -4600],
                [3450, -20300, 8000, 1000],
                [3700, -9000, 12000, 3000],
            ]

            def key(result):
                return sorted(
                    (s["layer"], s["path"], s["rect"], sorted(s["points"])) for s in result
                )

            reference = []
            for rect in rects:
                reference.append(key(read_layout(path, region=rect)["shapes"]))
            js = """
            const Spatial=require('./viewer/spatial.js');
            const file=new Blob([require('node:fs').readFileSync(process.argv[1])]);
            (async()=>{
                const index=await Spatial.open(file);
                const result=[];
                for(const box of JSON.parse(process.argv[2])) {
                  result.push((await index.extract({top:"ROOT",box})).shapes);
                }
                process.stdout.write(JSON.stringify(result));
            })().catch(e=>{console.error(e);process.exitCode=1});
            """
            actual = json.loads(
                subprocess.check_output(
                    ["node", "-e", js, str(path), json.dumps(rects)], cwd=ROOT, timeout=30
                )
            )
            for rect, want, found in zip(rects, reference, actual):
                with self.subTest(rect=rect):
                    self.assertEqual(len(want), len(found))
                    self.assertEqual(want, key(found))


if __name__ == "__main__":
    unittest.main()
