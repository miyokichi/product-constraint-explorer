try:
    import klayout.db as db
except ModuleNotFoundError:  # KLayout macro interpreter
    import pya as db

layout = db.Layout()
layout.dbu = 0.0005
top = layout.create_cell("DEMO")
pair = layout.create_cell("PAIR")
for layer, box in [
    (1, (0, -50, 10000, 50)),
    (1, (0, 130, 10000, 230)),
    (2, (4967.5, -32.5, 5032.5, 32.5)),
    (3, (4940, -200, 5060, 400)),
]:
    pair.shapes(layout.layer(layer, 0)).insert(db.Box(*(int(x*2) for x in box)))
top.insert(db.CellInstArray(pair.cell_index(), db.Trans(2000, 1000)))
layout.write("demo.gds")
