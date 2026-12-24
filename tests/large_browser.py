"""Exercise the local worker and area selector. --2g adds the optional real 2 GiB fixture."""

import argparse
import json
import os
import shutil
from pathlib import Path
from time import perf_counter

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "outputs"


def result(page):
    with page.expect_download() as output:
        page.click("#export")
    return json.loads(output.value.path().read_text(encoding="utf-8"))


def region(page, x, y, w, h):
    for name, v in zip("xywh", (x, y, w, h)):
        page.fill("#region-" + name, str(v))
    page.click("#region-focus")
    expect(page.locator("#region-apply")).to_be_enabled()


def replay(page, data):
    page.set_input_files(
        "#region-json",
        {
            "name": "場所と条件.json",
            "mimeType": "application/json",
            "buffer": json.dumps(data).encode(),
        },
    )


def demo(page):
    at, click = page.locator, page.click
    page.select_option("#dataset", "demo-area")
    expect(at("#region-meta")).to_contain_text("15,728,640")
    expect(at("#region-legend")).to_contain_text("全層")
    expect(at("#region-status")).to_contain_text("15 図形")
    page.screenshot(path=OUT / "regions.png", animations="disabled")
    click("#region-apply")
    expect(at("#region-count")).to_contain_text("15 / 15,728,640")
    expect(at("#pick-A")).to_have_value("1")
    click("[data-mode=pair]")
    click("[data-view=worst]")
    assert "−2.5 nm" in page.inner_text("#insights")
    page.fill("#parameters [data-param='pairs.M1/V1.overlayY']", "2.5")
    assert "5 nm" in page.inner_text("#insights .number")
    snapshot = result(page)
    assert snapshot["gds"]["region"]["partial"]
    assert snapshot["gds"]["region"]["expanded"] == 15728640
    assert snapshot["gds"]["region"]["box_nm"] == [0, 0, 1640, 1000]
    click("#change-region")
    click("#region-fit")
    expect(at("#region-legend")).to_contain_text("概略")
    click("#region-focus")
    page.select_option("#region-unit", "1000")
    region(page, 2046, 1432.2, 1.64, 1)
    expect(at("#region-status")).to_contain_text("15 図形")
    click("#region-apply")
    expect(at("#region-coordinates")).to_contain_text("X 2046000 〜 2047640")
    click("[data-mode=pair]")
    assert "5 nm" in page.inner_text("#insights .number")
    assert result(page)["selection"][0]["shape"]["box"] == [2046000, 1432550, 2047640, 1432650]
    print("PASS indexed sample, µm input, change window, stable assumptions")
    click("#restore")
    click("#change-region")
    replay(page, {**snapshot, "gds": {**snapshot["gds"], "fingerprint": None, "sha256": "0" * 64}})
    expect(at("#region-status")).to_contain_text("同じ GDS")
    replay(page, snapshot)
    expect(at("#region-parameters")).to_be_checked()
    expect(at("#region-replay-note")).to_be_visible()
    expect(at("#region-apply")).to_be_enabled()
    click("#region-apply")
    expect(at("#region-coordinates")).to_contain_text("X 0 〜 1640")
    expect(at("#pick-B")).to_have_value("7")
    expect(at("[data-view=worst]")).to_have_attribute("aria-pressed", "true")
    assert "5 nm" in page.inner_text("#insights .number")
    click("#change-region")
    page.select_option("#region-unit", "1")
    page.fill("#region-w", "2047640")
    page.fill("#region-h", "1433200")
    expect(at("#region-status")).to_contain_text("4,000")
    expect(at("#region-apply")).to_be_disabled()
    page.fill("#region-w", "0")
    expect(at("#region-status")).to_contain_text("正の幅")
    click("#region-first")
    click("#region-clear")
    expect(at("#region-status")).to_contain_text("レイヤーを 1 つ以上")
    at("#region-layers input[value='2/0']").check()
    expect(at("#region-status")).to_contain_text("6 図形")
    click("#region-apply")
    assert result(page)["gds"]["region"]["layers"] == ["2/0"]
    assert at("#layers button").count() == 1
    click("#change-region")
    click("#region-all")
    region(page, 647.5, 399, 0.5, 1)
    expect(at("#region-status")).to_contain_text("3 図形")
    click("#region-apply")
    assert result(page)["selection"][0]["shape"]["box"] == [0, 350, 1640, 450]
    print(
        "PASS saved range restoration, digest mismatch, density and invalid inputs, layer filtering, edge contact"
    )
    click("#change-region")
    click("#region-first")
    surface = at("#region-map")
    bounds = surface.bounding_box()
    x, y, w, h = (bounds[k] for k in ("x", "y", "width", "height"))
    page.mouse.move(x + 0.36 * w, y + 0.33 * h)
    page.mouse.down()
    page.mouse.move(x + 0.58 * w, y + 0.66 * h, steps=4)
    page.mouse.up()
    assert 0 < float(at("#region-w").input_value()) < 1640
    expect(at("#region-apply")).to_be_enabled()
    click("#region-cancel")
    expect(at("#shape-count")).to_have_text("3")
    click("#change-region")
    for width in (390, 320, 768, 1024, 1366):
        page.set_viewport_size({"width": width, "height": 840})
        page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
        assert page.evaluate(
            "document.querySelector('#region-dialog').scrollWidth<=document.querySelector('#region-dialog').clientWidth"
        ), width
        if width == 390:
            page.screenshot(path=OUT / "region-mobile.png", animations="disabled")
    page.keyboard.press("Escape")
    expect(at("#region-dialog")).to_be_hidden()
    click("#change-region")
    region(page, 0, 0, 31640, 22000)
    expect(at("#region-status")).to_contain_text("3,840 図形")
    click("#region-apply")
    expect(at("#scene")).to_be_visible()
    expect(at("#shape-count")).to_have_text("3840")
    # Restored M1/V1 settings still affect all instances. Reset for reference counts.
    click("#restore")
    expect(at("#issue-count")).to_have_text("1536")
    click("#markers")
    assert at("#canvas [data-warning]").count() == 0
    # Pick a non-SVG wire by its actual transformed layout coordinate.
    viewport = at("#canvas").bounding_box()
    w, h = viewport["width"], viewport["height"]
    scale = min((w - 142) / 31640, (h - 116) / 22000)
    page.mouse.click(
        viewport["x"] + w / 2 + (8 * 2000 + 820 - 15820) * scale,
        viewport["y"] + h / 2 - (8 * 1400 + 400 - 11000) * scale,
    )
    assert result(page)["selection"][0]["shape"]["box"] == [16000, 11550, 17640, 11650]
    click("#markers")
    assert at("#canvas [data-warning]").count() > 0
    click("[data-list=objects]")
    page.select_option("#list-page", "38")
    assert at("#list tbody tr").count() == 40
    click("#list tbody tr:last-child")
    expect(at("#pick-A")).to_have_value("3839")
    expect(at("#scene")).to_be_hidden()
    click("[data-list=issues]")
    page.select_option("#list-page", "15")
    assert at("#list tbody tr").count() == 36
    click("#list tbody tr:last-child")
    assert "FAIL" in page.inner_text("#evaluation")
    print("PASS dense canvas picking, marker visibility and last-page issue navigation")
    page.select_option("#dataset", "0")
    expect(at("#region-summary")).to_be_hidden()
    page.set_input_files("#import", ROOT / "data" / "array" / "large-array.gds")
    expect(at("#region-meta")).to_contain_text("15,728,640")
    click("#region-cancel")
    expect(at("#dataset")).to_have_value("0")
    page.set_input_files(
        "#import",
        {"name": "malformed.gds", "mimeType": "application/octet-stream", "buffer": bytes(270000)},
    )
    expect(at("#region-status")).to_have_class("error")
    click("#region-cancel")
    expect(at("#dataset")).to_have_value("0")
    print("PASS drag selection, responsive dialog, cancellation and malformed file preservation")


def flat(page, large):
    path = OUT / ("flat-2g.gds" if large else "flat-16m.gds")
    if not path.exists():
        raise FileNotFoundError("First run node tests/benchmark.js" + (" --2g" if large else ""))
    start = perf_counter()
    page.set_input_files("#import", path, timeout=60000)
    expect(page.locator("#region-ui")).to_be_visible(timeout=120000)
    print(
        f"Opened {path.stat().st_size} byte GDS in Chromium in {perf_counter() - start:.3f} seconds",
        flush=True,
    )
    expect(page.locator("#region-meta")).to_contain_text("33,562,624" if large else "262,144")
    x, y = (4094000, 5734400) if large else (510000, 357000)
    region(page, x, y, 1640, 1000)
    expect(page.locator("#region-status")).to_contain_text("4 図形を抽出")
    page.click("#region-apply")
    expect(page.locator("#shape-count")).to_have_text("4")
    assert "UNKNOWN" in page.inner_text("#insights")
    page.click("#settings")
    page.set_input_files("#profile-import", ROOT / "viewer" / "process.json")
    expect(page.locator("#import-note")).to_be_visible()
    page.click("[data-action=apply]")
    page.select_option("#pick-A", "0")
    page.click("[data-mode=pair]")
    page.click("[data-view=worst]")
    value = result(page)
    assert value["gds"]["region"]["box_nm"] == [x, y, x + 1640, y + 1000]
    assert value["selection"][0]["shape"]["box"] == [x, y + 350, x + 1640, y + 450]
    assert value["selection"][0]["resistance"]["high"] == 10.25
    assert value["relationship"]["range"]["enclosure"]["low"] == -2.5
    assert value["coverage"]["scope"] == "selected_region"
    assert not value["gds"]["sha256"]
    print("Worker fingerprint", (value["gds"]["fingerprint"] or "")[:32])
    page.click("#change-region")
    region(page, 0, 0, 1640, 1000)
    page.click("#region-apply")
    expect(page.locator("#region-coordinates")).to_contain_text("X 0 〜 1640")
    assert "9.111" in page.inner_text("#evaluation")
    print("PASS last record via enclosure, full conductor R and return to origin", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--2g", action="store_true", dest="big")
    parser.add_argument("--flat", action="store_true")
    args = parser.parse_args()
    OUT.mkdir(exist_ok=True)
    with sync_playwright() as pl:
        b = pl.chromium.launch(
            executable_path=os.environ.get("CHROMIUM") or shutil.which("chromium")
        )
        page = b.new_page(viewport={"width": 1366, "height": 850}, locale="ja-JP")
        page.set_default_timeout(7000)
        errors, network = [], []
        page.on("pageerror", lambda e: errors.append(str(e)))
        # Intercept only the HTML document in memory. A loopback origin gives
        # the worker access to Web Crypto even when file:// navigation is off.
        url = "http://127.0.0.1/pce-test.html"
        page.route(
            url,
            lambda route: route.fulfill(
                path=ROOT / "PCE.html", content_type="text/html; charset=utf-8"
            ),
        )
        page.on(
            "request",
            lambda r: network.append(r.url)
            if r.url != url and r.url.startswith(("http:", "https:"))
            else None,
        )
        page.on("console", lambda m: print(m.type, m.text[:180]) if m.type == "error" else None)
        try:
            page.goto(url)
            print("Secure context", page.evaluate("window.isSecureContext"), flush=True)
            demo(page)
            if args.flat or args.big:
                flat(page, args.big)
            assert not errors, errors
            assert not network, network
        except BaseException:
            print(
                "Page errors",
                errors,
                "network",
                network,
                page.locator("#region-status").all_inner_texts(),
            )
            page.screenshot(path=OUT / "region-failure.png", full_page=True)
            raise
        finally:
            b.close()


if __name__ == "__main__":
    main()
