"""Run with Python or with KLayout -b -r check_pc.py in the project root."""

import contextlib
import hashlib
import io
import json
import os
import sys
import traceback
import unittest
from pathlib import Path

# KLayout's macro executor need not put the script directory on sys.path.
root = Path(os.environ.get("PCE_ROOT") or os.getcwd()).resolve()
os.chdir(root)
sys.path.insert(0, str(root))
out = root / "outputs"
out.mkdir(exist_ok=True)


def check_layouts(log):
    from engine import db

    folder = root / "data" / "sky130"
    records = []
    hashes = (folder / "SHA256SUMS").read_text(encoding="ascii").splitlines()
    if len(hashes) != 3:
        raise ValueError("Expected three SKY130 examples")
    for line in hashes:
        digest, name = line.split()
        if name not in {
            "sky130_fd_sc_hd__" + cell + "_1.gds" for cell in ("inv", "nand2", "dfrtp")
        }:
            raise ValueError("Unexpected input in SHA256SUMS")
        path = folder / name
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError("SHA-256 mismatch for " + name)
        layout = db.Layout()
        layout.read(str(path))
        top = layout.top_cell()
        if top.name != path.stem or layout.cells() != 1 or layout.dbu != 0.001:
            raise ValueError("Unexpected layout metadata for " + name)
        layers = {str(layout.get_info(i)): top.shapes(i).size() for i in layout.layer_indexes()}
        if len(layers) != 22:
            raise ValueError("Unexpected layer count for " + name)
        box = top.dbbox()
        records.append(
            dict(
                file=name,
                sha256=digest,
                top=top.name,
                dbu_um=layout.dbu,
                bbox_um=[box.left, box.bottom, box.right, box.top],
                shapes_by_layer=layers,
            )
        )
        print("READ OK", name, len(layers), "layers", sum(layers.values()), "shapes", file=log)
    if len({r["top"] for r in records}) != 3:
        raise ValueError("Duplicate SKY130 cell")
    (out / "sky130.json").write_text(json.dumps(records, indent=2), encoding="utf-8")


def check_project(log):
    import pya
    import run
    import test_engine
    from build_viewer import build, read_layout

    print("KLayout", getattr(pya, "__version__", "embedded"), "Python", sys.version, file=log)
    tests = unittest.defaultTestLoader.loadTestsFromModule(test_engine)
    result = unittest.TextTestRunner(stream=log, verbosity=2).run(tests)
    if not result.wasSuccessful() or result.testsRun < 8:
        raise RuntimeError("PCE tests failed")
    check_layouts(log)
    far = read_layout(
        root / "data" / "array" / "large-array.gds", region=[2046000, 1432200, 2047640, 1433200]
    )
    if len(far["shapes"]) != 15 or far["top"] != "PCE_LARGE":
        raise RuntimeError("Large GDS region test failed")
    print("READ OK large-array.gds far corner 15 shapes", file=log)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        run.main(["demo.gds", "demo.json", "--html", str(out / "demo.html")])
    data = json.loads(buf.getvalue())
    if data["conflicts"] != [["space", "enclosure"]] or data["feasible_nm"] is not None:
        raise ValueError("Expected a spacing/enclosure conflict")
    (out / "result.json").write_text(buf.getvalue(), encoding="utf-8")
    source = os.environ.get("PCE_SOURCE")
    custom = read_layout(Path(source), auto_region=True) if source else None
    if custom and "region" in custom:
        print(
            "Initial region (nm)",
            custom["region"]["box_nm"],
            len(custom["shapes"]),
            "shapes",
            file=log,
        )
    build(out / ("PCE-local.html" if custom else "PCE.html"), custom)
    print("PASS: PCE tests, 3 SKY130 cells, click inspector and demo report", file=log)


with (out / "check.log").open("w", encoding="utf-8") as log:
    try:
        check_project(log)
    except BaseException:
        traceback.print_exc(file=log)
        raise
