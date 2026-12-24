"""Extract full layouts or GDS windows with KLayout and assemble an offline click inspector."""

import argparse
import base64
import hashlib
import json
import math
from pathlib import Path

from engine import db

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "viewer"
MAX_SHAPES = 4000
MAX_POINTS = 80000


class RegionLimit(ValueError):
    """A region is never returned partially."""


def file_identity(path):
    """Full SHA-256 plus the browser's chunk fingerprint, without read_bytes()."""
    chunk = 4 * 1024 * 1024
    h = hashlib.sha256()
    pieces = hashlib.sha256()
    large = path.stat().st_size > chunk
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(chunk), b""):
            h.update(block)
            if large:
                pieces.update(hashlib.sha256(block).digest())
    return h.hexdigest(), (
        "sha256-chunks-" + str(chunk) + ":" + pieces.hexdigest()
        if large
        else "sha256:" + h.hexdigest()
    )


def box_nm(box, scale):
    return [round(v * scale, 8) for v in (box.left, box.bottom, box.right, box.top)]


def load_gds(path):
    layout = db.Layout()
    layout.read(str(path))
    return layout


def describe(source):
    layout = load_gds(source)
    scale = layout.dbu * 1000
    return {
        "dbu_nm": round(scale, 8),
        "tops": [
            {"name": c.name, "box_nm": box_nm(c.bbox(), scale) if not c.bbox().empty() else None}
            for c in layout.top_cells()
        ],
        "layers": [str(layout.get_info(i)) for i in layout.layer_indexes()],
        "cells": layout.cells(),
    }


def read_layout(source, top_name=None, region=None, layers=None, auto_region=False):
    """Extract complete polygons touching a window in top-level nm coordinates."""
    path = Path(source)
    if region is not None:
        if (
            len(region) != 4
            or not all(math.isfinite(x) for x in region)
            or region[0] >= region[2]
            or region[1] >= region[3]
        ):
            raise ValueError("範囲は左下 X Y、右上 X Y の順で指定してください")
        region = list(region)
    layout = load_gds(path)
    if top_name:
        top = layout.cell(top_name)
        if top is None:
            raise ValueError(f"セルがありません {top_name}")
    elif len(layout.top_cells()) == 1:
        top = layout.top_cell()
    else:
        raise ValueError("トップセルが複数ある場合は --top を指定してください")
    if top.bbox().empty():
        raise ValueError("表示する図形がありません")
    scale = layout.dbu * 1000
    full = box_nm(top.bbox(), scale)
    available = {}
    for index in layout.layer_indexes():
        info = layout.get_info(index)
        available[f"{info.layer}/{info.datatype}"] = index
    picks = list(dict.fromkeys(layers)) if layers else list(available)
    missing = set(picks) - set(available)
    if missing:
        raise ValueError("指定されたレイヤーがありません " + ", ".join(sorted(missing)))

    def read_window(window):
        area = None
        if window is not None:
            if any(window[i] > full[i + 2] or window[i + 2] < full[i] for i in (0, 1)):
                raise ValueError("指定範囲に図形がありません")
            # KLayout searches in integer DBU. Use an enclosing query box and
            # remove rounding-only hits against the unrounded requested window.
            extent = top.bbox()
            area = db.Box(
                max(extent.left, math.floor(window[0] / scale)),
                max(extent.bottom, math.floor(window[1] / scale)),
                min(extent.right, math.ceil(window[2] / scale)),
                min(extent.top, math.ceil(window[3] / scale)),
            )
        shapes = []
        skipped_texts = 0
        n_points = 0
        for layer in picks:
            index = available[layer]
            it = (
                top.begin_shapes_rec_touching(index, area)
                if area is not None
                else top.begin_shapes_rec(index)
            )
            while not it.at_end():
                raw = it.shape()
                if raw.is_text():
                    skipped_texts += 1
                    if skipped_texts > MAX_SHAPES:
                        raise RegionLimit(
                            "ラベル数が上限を超えました。--region で範囲を指定してください"
                        )
                    it.next()
                    continue
                if not (raw.is_box() or raw.is_polygon() or raw.is_path()):
                    raise ValueError(f"レイヤー {layer} に未対応の要素があります")
                poly = raw.polygon.transformed(it.trans())
                if window is not None:
                    bb = box_nm(poly.bbox(), scale)
                    if any(window[i] > bb[i + 2] or window[i + 2] < bb[i] for i in (0, 1)):
                        it.next()
                        continue
                if len(shapes) >= MAX_SHAPES:
                    raise RegionLimit(
                        f"抽出上限は {MAX_SHAPES} 図形です。--region や --layer で絞ってください"
                    )
                if poly.holes():
                    poly = poly.resolved_holes()
                if n_points + poly.num_points_hull() > MAX_POINTS:
                    raise RegionLimit(
                        f"抽出上限は {MAX_POINTS} 頂点です。--region や --layer で絞ってください"
                    )
                points = [
                    [round(p.x * layout.dbu * 1000, 8), round(p.y * layout.dbu * 1000, 8)]
                    for p in poly.each_point_hull()
                ]
                n_points += len(points)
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
        return shapes, skipped_texts

    def first_window():
        for layer in picks:
            it = top.begin_shapes_rec(available[layer])
            it.shape_flags = db.Shapes.SBoxes | db.Shapes.SPolygons | db.Shapes.SPaths
            if not it.at_end():
                left, bottom, right, upper = box_nm(it.shape().bbox().transformed(it.trans()), scale)
                x, y = (left + right) / 2, (bottom + upper) / 2
                radius = max(right - left, upper - bottom, scale)
                for _ in range(18):
                    window = [round(v, 8) for v in [x - radius, y - radius, x + radius, y + radius]]
                    try:
                        return window, read_window(window)
                    except RegionLimit:
                        if radius <= scale:
                            break
                        radius /= 4
                break
        raise RegionLimit("自動範囲を選べません。--region や --layer で絞ってください")

    automatic = False
    try:
        shapes, skipped_texts = read_window(region)
    except RegionLimit:
        if not auto_region or region is not None:
            raise
        region, (shapes, skipped_texts) = first_window()
        automatic = True
    digest, fingerprint = file_identity(path)
    result = dict(
        name=path.name,
        top=top.name,
        dbu=round(scale, 8),
        shapes=shapes,
        labels=skipped_texts,
        digest=digest,
        reader="KLayout",
        profile=None,
    )
    if region is not None or layers:
        result["fingerprint"] = fingerprint
        result["region"] = dict(
            box_nm=region or full,
            layers=picks if layers else None,
            full_box_nm=full,
            expanded=None,
            bytes=path.stat().st_size,
            partial=True,
            automatic=automatic,
        )
    return result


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
    for name in (
        "style.css",
        "region.css",
        "analysis.js",
        "reader.js",
        "spatial.js",
        "worker.js",
        "region.js",
        "drawing.js",
        "app.js",
    ):
        html = html.replace("{{" + name + "}}", (WEB / name).read_text(encoding="utf-8").strip())
    license_text = (ROOT / "data" / "sky130" / "LICENSE").read_text(encoding="utf-8")
    large = (ROOT / "data" / "array" / "large-array.gds").read_bytes()
    data = json.dumps(
        {
            "examples": examples,
            "license": license_text,
            "largeSample": base64.b64encode(large).decode("ascii"),
            "largeDigest": hashlib.sha256(large).hexdigest(),
        },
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
    parser.add_argument(
        "--inspect", action="store_true", help="トップセル、全体範囲とレイヤーを JSON 表示"
    )
    area_options = parser.add_mutually_exclusive_group()
    area_options.add_argument(
        "--region",
        type=float,
        nargs=4,
        metavar=("XMIN", "YMIN", "XMAX", "YMAX"),
        help="トップ座標での抽出範囲（nm）",
    )
    area_options.add_argument(
        "--auto-region", action="store_true", help="上限超過時に最初の図形の周辺を抽出"
    )
    parser.add_argument("--layer", action="append", help="対象 layer/datatype（繰り返し指定可）")
    parser.add_argument("--profile", type=Path, help="明示的に適用する工程設定 JSON")
    parser.add_argument("-o", "--output", type=Path)
    args = parser.parse_args()
    if args.output is None:
        args.output = Path("outputs/PCE-local.html" if args.gds else "PCE.html")
    if (
        args.top or args.profile or args.region or args.layer or args.auto_region or args.inspect
    ) and not args.gds:
        parser.error("入力GDSが必要です")
    if args.output.suffix.lower() != ".html":
        parser.error("出力名には .html を指定してください")
    if args.output.resolve() in {p.resolve() for p in (args.gds, args.profile) if p}:
        parser.error("出力ファイルが入力と同じです")
    try:
        if args.inspect:
            print(json.dumps(describe(args.gds), ensure_ascii=False, indent=2))
            raise SystemExit(0)
        custom = (
            read_layout(args.gds, args.top, args.region, args.layer, args.auto_region)
            if args.gds
            else None
        )
        if custom and "region" in custom:
            print("Region (nm)", custom["region"]["box_nm"], len(custom["shapes"]), "shapes")
        if custom and args.profile:
            settings = json.loads(args.profile.read_text(encoding="utf-8-sig"))
            if not isinstance(settings, dict):
                raise ValueError("工程設定の形式が不正です")
            custom["profile"] = settings.get("profile", settings)
        build(args.output, custom)
        print(args.output)
    except (RuntimeError, OSError, ValueError) as exc:
        parser.error(str(exc))
