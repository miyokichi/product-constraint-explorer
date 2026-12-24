"""Independent checks of the KLayout geometry path and offline packaging."""

import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from build_viewer import ROOT, build, db, default_examples, read_layout
from make_array import make


class ViewerKLayoutTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.scenes = default_examples()

    def test_repeated_cell_positions(self):
        array = self.scenes[0]
        self.assertEqual(array["dbu"], 0.5)
        self.assertEqual(len(array["shapes"]), 15)
        vias = [s for s in array["shapes"] if s["layer"] == "2/0"]
        self.assertEqual(len(vias), 6)
        self.assertTrue(all(v["path"] == ["PCE_ARRAY", "CUT_65"] for v in vias))
        self.assertIn([582.5, 367.5], [p for v in vias for p in v["points"]])
        self.assertIn([1352.5, 552.5], [p for v in vias for p in v["points"]])

    def test_reproducible_array(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "array.gds"
            make(path)
            self.assertEqual(
                path.read_bytes(), (ROOT / "data" / "array" / "crossbar.gds").read_bytes()
            )

    @unittest.skipUnless(
        shutil.which("node"), "Node.js is needed to cross-check the browser reader"
    )
    def test_browser_nested_arrays_and_paths(self):
        """Compare two levels of AREF, all eight orientations and odd-width PATH rounding."""

        def coordinates(scene):
            return sorted(
                (s["layer"], s["path"], s["rect"], sorted(s["points"])) for s in scene["shapes"]
            )

        js = """
            const raw = require('node:fs').readFileSync(process.argv[1]);
            const gds = require('./viewer/reader.js').read(Uint8Array.from(raw).buffer);
            process.stdout.write(JSON.stringify(gds));
        """
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "nested.gds"
            for dbu in (0.0005, 0.001, 0.001 / 3):
                with self.subTest(dbu=dbu):
                    layout = db.Layout()
                    layout.dbu = dbu
                    top, group, item = [layout.create_cell(c) for c in ("TOP", "GROUP", "ITEM")]
                    polys = item.shapes(layout.layer(41, 7))
                    polys.insert(db.Box(-5, -200, 185, 0))
                    for width in (20, 21):
                        for i, ext in enumerate([(), (10, 10), (0, 5), (-1, 2)]):
                            k = 80 * i + 40 * (width - 20)
                            pts = (
                                [db.Point(k, 10), db.Point(k, 200)]
                                if i % 2
                                else [db.Point(400, k), db.Point(90, k)]
                            )
                            polys.insert(db.Path(pts, width, *ext))
                    for i in range(8):
                        group.insert(
                            db.CellInstArray(
                                item.cell_index(),
                                db.Trans(i % 4, i >= 4, -500, 700 * i),
                                db.Vector(800, 0),
                                db.Vector(0, 8000),
                                3,
                                2,
                            )
                        )
                    top.insert(
                        db.CellInstArray(
                            group.cell_index(),
                            db.Trans(3, True, -10000, 10000),
                            db.Vector(20000, 0),
                            db.Vector(0, 10000),
                            2,
                            2,
                        )
                    )
                    layout.write(str(path))
                    expected = read_layout(path)
                    actual = json.loads(
                        subprocess.check_output(["node", "-e", js, str(path)], cwd=ROOT, timeout=30)
                    )
                    self.assertEqual(len(actual["shapes"]), 1728)
                    self.assertEqual(coordinates(actual), coordinates(expected))

    def test_unmapped_references(self):
        for s, count in zip(self.scenes[2:], (54, 58, 204)):
            self.assertIsNone(s["profile"])
            self.assertEqual(len(s["shapes"]) + s["labels"], count)
            self.assertTrue(any(not q["rect"] for q in s["shapes"]))

    def test_empty_or_multiple_top(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "multiple.gds"
            layout = db.Layout()
            layout.dbu = 0.001
            for name in ("one", "two"):
                layout.create_cell(name).shapes(layout.layer(9, 2)).insert(db.Box(20, 30, 70, 110))
            layout.write(str(path))
            with self.assertRaisesRegex(ValueError, "--top"):
                read_layout(path)
            self.assertEqual(read_layout(path, "two")["shapes"][0]["layer"], "9/2")
            with self.assertRaisesRegex(ValueError, "セルがありません"):
                read_layout(path, "missing")

    def test_document(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "PCE.html"
            build(path)
            self.assertEqual(path.read_bytes(), (ROOT / "PCE.html").read_bytes())
            html = path.read_text(encoding="utf8")
            self.assertNotIn("{{DATA}}", html)
            self.assertNotIn("<script src=", html)
            self.assertIn("Apache License", html)
            self.assertNotIn(str(ROOT), html)

    def test_script_termination_is_escaped(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "custom.html"
            extra = read_layout(ROOT / "demo.gds")
            extra["name"] = "</script><div>literal</div>"
            build(path, extra)
            html = path.read_text(encoding="utf8")
            self.assertNotIn(extra["name"], html)
            embedded = html.split('id="pce-data">', 1)[1].split("</script>")[0]
            self.assertEqual(json.loads(embedded)["examples"][0]["name"], extra["name"])


if __name__ == "__main__":
    unittest.main()
