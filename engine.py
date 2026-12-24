"""PCE L1. Coordinates in nm, R in ohm, C in fF."""
import math
from itertools import combinations

try:
    import klayout.db as db
except ModuleNotFoundError:  # KLayout macro interpreter
    import pya as db


def extract(path):
    layout = db.Layout()
    layout.read(str(path))
    if len(layout.top_cells()) != 1:
        raise ValueError("単一のトップセルが必要です")
    top = layout.top_cell()
    shapes = {}
    for layer, count in [(1, 2), (2, 1), (3, 1)]:
        idx = layout.find_layer(layer, 0)
        if idx is None:
            raise ValueError(f"レイヤー {layer}/0 がありません")
        it = top.begin_shapes_rec(idx)
        records = []
        while not it.at_end():
            s = it.shape()
            if len(records) >= count or not (s.is_box() or
                    (s.is_polygon() and s.polygon.is_box())):
                raise ValueError("対象外の図形または個数")
            if not it.trans().is_ortho() or it.trans().mag != 1:
                raise ValueError("非直交回転・倍率付きインスタンスは対象外")
            box = s.bbox().transformed(it.trans())
            coords = [round(x * layout.dbu * 1000, 9)
                      for x in (box.left, box.bottom, box.right, box.top)]
            records.append(dict(cell=it.cell().name, layer=f"{layer}/0", bbox_nm=coords))
            it.next()
        if len(records) != count:
            raise ValueError("対象レイヤーの図形数が不足")
        shapes[layer] = sorted(records, key=lambda r: r["bbox_nm"][1])
    a, b = shapes[1]
    via, upper = shapes[2][0], shapes[3][0]
    x, y, X, Y = a["bbox_nm"]
    u, v, U, V = b["bbox_nm"]
    l, d, r, t = via["bbox_nm"]
    i, j, I, J = upper["bbox_nm"]
    if not (x == u and X == U and Y-y == V-v and Y < v and X-x > Y-y
            and x <= l < r <= X and y <= d < t <= Y
            and i <= l and j <= d and I >= r and J >= t):
        raise ValueError("同長・同幅の水平M1対と下側M1・M2内のViaが必要です")
    return dict(top=top.name, dbu_um=layout.dbu, objects=dict(M1_A=a, M1_B=b, V1=via, M2=upper),
                width=Y-y, length=X-x, pitch=v-y, via_width=t-d,
                offset=abs((t+d-Y-y)/2), end_clearance=min(l-x, X-r))


def check(value, limit, lower=True):
    margin = None if value is None else (value-limit)*(1 if lower else -1)
    return dict(value=value, limit=limit, sense="≥" if lower else "≤", margin=margin,
                status="UNKNOWN" if margin is None else "PASS" if margin >= 0 else "FAIL")


def evaluate(g, p, delta=0):
    """Both M1 target widths change. GDS dimensions remain fixed."""
    w, pitch = g["width"], g["pitch"]
    target = w + p["bias_nm"] + delta
    lo, hi = target-p["cd_pm_nm"], target+p["cd_pm_nm"]
    h = p["thickness_nm"]
    k = p["rho_nOhm_m"]*g["length"]/h
    space = pitch-hi
    enc = min(g["end_clearance"], (lo-g["via_width"])/2-g["offset"]) - p["overlay_pm_nm"]
    valid = lo > 0 and space > 0
    return dict(delta=delta, target=target, minimum=lo, maximum=hi,
                R=k/target if valid else None,
                C=8.8541878128e-6*p["epsilon_r"]*h*g["length"]/(pitch-target) if valid else None,
                rules={
                    "GDR_width": check(w, p["design_width_min_nm"]),
                    "GDR_space": check(pitch-w, p["design_space_min_nm"]),
                    "R_max": check(k/lo if valid else None, p["resistance_max_ohm"], False),
                    "space": check(space, p["space_min_nm"]),
                    "enclosure": check(enc if lo > 0 else None, p["enclosure_min_nm"]),
                })


def bounds(g, p):
    """Continuous closed intervals. None as an interval means impossible."""
    base = g["width"] + p["bias_nm"]
    cd = p["cd_pm_nm"]
    need = p["enclosure_min_nm"] + p["overlay_pm_nm"]
    min_width = p["rho_nOhm_m"]*g["length"]/(p["thickness_nm"]*p["resistance_max_ohm"])
    limits = {
        "R_max": [min_width+cd-base, None],
        "space": [None, g["pitch"]-p["space_min_nm"]-cd-base],
        "enclosure": [g["via_width"]+2*(need+g["offset"])+cd-base, None]
                     if g["end_clearance"] >= need else None
    }
    fixed = [name for name, rule in evaluate(g,p)["rules"].items()
             if name.startswith("GDR") and rule["status"] == "FAIL"]
    conflicts = [[a,b] for a,b in combinations(limits,2)
                 if limits[a] and limits[b] and any(
                     x[0] is not None and y[1] is not None and x[0] > y[1]
                     for x,y in [(limits[a],limits[b]), (limits[b],limits[a])])]
    feasible = None
    if not fixed and not conflicts and all(limits.values()):
        feasible = [max(l[0] for l in limits.values() if l[0] is not None), limits["space"][1]]
    return dict(intervals_nm=limits, fixed_failures=fixed, conflicts=conflicts, feasible_nm=feasible)


def analyze(g, p, delta):
    for key, value in p.items():
        if key != "evidence" and (type(value) not in (int,float) or not math.isfinite(value)
                or (key != "bias_nm" and (value < 0 or (value == 0 and key not in
                    ("cd_pm_nm","overlay_pm_nm","enclosure_min_nm","design_space_min_nm","design_width_min_nm"))))):
            raise ValueError(f"不正な入力 {key}")
    if not math.isfinite(delta):
        raise ValueError("幅変更量が不正です")
    now = evaluate(g,p,delta)
    sensitivity = {}
    def values(row):
        return dict(R=row["R"], C=row["C"], **{k:r["value"] for k,r in row["rules"].items()})
    before, after = [values(evaluate(g,p,delta+s)) for s in (-0.01,0.01)]
    for k in before:
        sensitivity[k] = None if None in (before[k],after[k]) else (after[k]-before[k])/0.02
    return dict(model="PCE-L1/1.0", calibration="unvalidated", evidence=p["evidence"],
                applicability="uniform horizontal M1 pair, fixed pitch, square overlay bounds, sidewall only",
                geometry=g, assumptions=p, baseline=evaluate(g,p), current=now,
                sensitivity_per_nm=sensitivity, **bounds(g,p))
