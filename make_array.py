"""Generate a reproducible, hierarchical GDS fixture. All coordinates below are nm."""

from pathlib import Path

from engine import db


def make(path, repeats=1):
    layout = db.Layout()
    layout.dbu = 0.0005
    top = layout.create_cell("PCE_ARRAY")
    lower = layout.create_cell("H_WIRES")
    upper = layout.create_cell("V_WIRES")
    via = layout.create_cell("CUT_65")

    def shape(cell, layer, bounds):
        box = db.Box(*(round(x * 2) for x in bounds))
        cell.shapes(layout.layer(layer, 0)).insert(box)

    def place(cell, x=0, y=0):
        top.insert(db.CellInstArray(cell.cell_index(), db.Trans(2 * x, 2 * y)))

    for box in [
        (70, 90, 1540, 220),
        (0, 350, 1640, 450),
        (100, 530, 1530, 630),
        (0, 775, 796, 895),
        (858, 775, 1640, 895),
    ]:
        shape(lower, 1, box)
    for box in [
        (155, 10, 295, 960),
        (555, 0, 675, 1000),
        (940, 65, 1050, 950),
        (1315, 0, 1455, 1000),
    ]:
        shape(upper, 3, box)
    shape(via, 2, (-32.5, -32.5, 32.5, 32.5))
    place(lower)
    place(upper)
    for x, y in [(225, 155), (995, 155), (615, 400), (1385, 585), (225, 835), (995, 835)]:
        place(via, x, y)
    if repeats > 1:
        grid = layout.create_cell("PCE_LARGE")
        grid.insert(
            db.CellInstArray(
                top.cell_index(),
                db.Trans(),
                db.Vector(4000, 0),
                db.Vector(0, 2800),
                repeats,
                repeats,
            )
        )
    options = db.SaveLayoutOptions()
    options.gds2_write_timestamps = False
    layout.write(str(path), options)


if __name__ == "__main__":
    folder = Path(__file__).resolve().parent / "data" / "array"
    make(folder / "crossbar.gds")
    make(folder / "large-array.gds", 1024)
