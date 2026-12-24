"""Extract small GDS layouts with KLayout and assemble an offline click inspector."""

import argparse
import hashlib
import json
from pathlib import Path

from engine import db

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "viewer"
MAX_SHAPES = 4000
MAX_POINTS = 80000
MAX_BYTES = 8 * 1024 * 1024


def read_layout(source, top_name=None):
    path = Path(source)
    if path.stat().st_size > MAX_BYTES:
        raise ValueError("8 MiB 以下の小規模GDSを指定してください")
    layout = db.Layout()
    layout.read(str(path))
    if top_name:
        top = layout.cell(top_name)
        if top is None:
            raise ValueError(f"セルがありません {top_name}")
    elif len(layout.top_cells()) == 1:
        top = layout.top_cell()
    else:
        raise ValueError("トップセルが複数ある場合は --top を指定してください")

    def nm(x):
        return round(x * layout.dbu * 1000, 8)

    shapes = []
    skipped_texts = 0
    n_points = 0
    for index in layout.layer_indexes():
        info = layout.get_info(index)
        layer = f"{info.layer}/{info.datatype}"
        it = top.begin_shapes_rec(index)
        while not it.at_end():
            if len(shapes) + skipped_texts >= MAX_SHAPES:
                raise ValueError(f"インスタンス展開後は最大 {MAX_SHAPES} 要素です")
            raw = it.shape()
            transform = it.trans()
            if raw.is_text():
                skipped_texts += 1
                it.next()
                continue
            if not (raw.is_box() or raw.is_polygon() or raw.is_path()):
                raise ValueError(f"レイヤー {layer} に未対応の要素があります")
            poly = raw.polygon.transformed(transform)
            if poly.holes():
                poly = poly.resolved_holes()
            points = [[nm(p.x), nm(p.y)] for p in poly.each_point_hull()]
            n_points += len(points)
            if n_points > MAX_POINTS:
                raise ValueError(f"頂点数が上限の {MAX_POINTS} を超えています")
            if len(points) < 3 or poly.area() <= 0:
                raise ValueError(f"レイヤー {layer} に面積のない図形があります")
            hierarchy = [top.name] + [item.inst().cell.name for item in it.path()]
            shapes.append(
                dict(
                    layer=layer,
                    points=points,
                    path=hierarchy,
                    rect=bool(poly.is_box()),
                    cell=it.cell().name,
                )
            )
            it.next()
    if not shapes:
        raise ValueError("表示する図形がありません")
    return dict(
        name=path.name,
        top=top.name,
        dbu=nm(1),
        shapes=shapes,
        labels=skipped_texts,
        digest=hashlib.sha256(path.read_bytes()).hexdigest(),
        reader="KLayout",
        profile=None,
    )


def default_examples():
    profile = json.loads((WEB / "process.json").read_text(encoding="utf-8"))
    array = read_layout(ROOT / "data" / "array" / "crossbar.gds")
    array["profile"] = profile
    pair = read_layout(ROOT / "demo.gds")
    # The original case has its own resistance requirement and process inputs.
    demo = json.loads((ROOT / "demo.json").read_text(encoding="utf-8"))
    config = json.loads(json.dumps(profile))
    config["layers"]["M1"].update(
        bias=demo["bias_nm"],
        cd=demo["cd_pm_nm"],
        thickness=demo["thickness_nm"],
        rho=demo["rho_nOhm_m"],
        gdrWidth=demo["design_width_min_nm"],
        minSpace=demo["space_min_nm"],
        gdrSpace=demo["design_space_min_nm"],
        maxR=demo["resistance_max_ohm"],
        epsilon=demo["epsilon_r"],
    )
    config["pairs"]["M1/V1"].update(
        overlayX=demo["overlay_pm_nm"],
        overlayY=demo["overlay_pm_nm"],
        enclosure=demo["enclosure_min_nm"],
    )
    pair["profile"] = config
    examples = [array, pair]
    for cell in ("inv", "nand2", "dfrtp"):
        examples.append(read_layout(ROOT / "data" / "sky130" / f"sky130_fd_sc_hd__{cell}_1.gds"))
    return examples


def build(output, extra=None):
    examples = default_examples()
    if extra:
        examples.insert(0, extra)
    html = (WEB / "index.html").read_text(encoding="utf-8")
    for name in ("style.css", "analysis.js", "reader.js", "drawing.js", "app.js"):
        html = html.replace("{{" + name + "}}", (WEB / name).read_text(encoding="utf-8").strip())
    license_text = (ROOT / "data" / "sky130" / "LICENSE").read_text(encoding="utf-8")
    data = json.dumps(
        {"examples": examples, "license": license_text},
        ensure_ascii=True,
        separators=(",", ":"),
        allow_nan=False,
    )
    html = html.replace("{{DATA}}", data.replace("<", r"\u003c"))
    Path(output).parent.mkdir(parents=True, exist_ok=True)
    Path(output).write_bytes(html.encode("utf-8"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gds", type=Path, nargs="?")
    parser.add_argument("--top")
    parser.add_argument("--profile", type=Path, help="明示的に適用する工程設定 JSON")
    parser.add_argument("-o", "--output", type=Path)
    args = parser.parse_args()
    if args.output is None:
        args.output = Path("outputs/PCE-local.html" if args.gds else "PCE.html")
    if (args.top or args.profile) and not args.gds:
        parser.error("--top と --profile には入力GDSが必要です")
    if args.output.suffix.lower() != ".html":
        parser.error("出力名には .html を指定してください")
    if args.output.resolve() in {p.resolve() for p in (args.gds, args.profile) if p}:
        parser.error("出力ファイルが入力と同じです")
    try:
        custom = read_layout(args.gds, args.top) if args.gds else None
        if custom and args.profile:
            settings = json.loads(args.profile.read_text(encoding="utf-8-sig"))
            if not isinstance(settings, dict):
                raise ValueError("工程設定の形式が不正です")
            custom["profile"] = settings.get("profile", settings)
        build(args.output, custom)
        print(args.output)
    except (RuntimeError, OSError, ValueError) as exc:
        parser.error(str(exc))
