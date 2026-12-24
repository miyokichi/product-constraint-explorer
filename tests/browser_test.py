"""Headless interaction tests for PCE.html. Requires playwright and Chromium."""

import json
import os
import shutil
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "outputs"


def exercise(page):
    at = page.locator
    click = page.click
    text = page.inner_text

    def saved():
        with page.expect_download() as got:
            click("#export")
        return json.loads(got.value.path().read_text(encoding="utf-8"))

    def choose(slot, value):
        page.select_option("#pick-" + slot, str(value))

    def load_result(value):
        click("#settings")
        at("#profile-import").set_input_files(
            {
                "name": "conditions.json",
                "mimeType": "application/json",
                "buffer": json.dumps(value).encode(),
            }
        )
        expect(at("#import-note")).to_contain_text("確認して適用")

    def hit(index, fraction=0.5, shift=False):
        rect = at(f"#g-{index}").bounding_box()
        if shift:
            page.keyboard.down("Shift")
        page.mouse.click(rect["x"] + fraction * rect["width"], rect["y"] + rect["height"] / 2)
        page.mouse.move(3, 3)
        if shift:
            page.keyboard.up("Shift")

    def field(name):
        return at("#parameters [data-param='" + name + "']")

    def check_width(viewport):
        page.set_viewport_size({"width": viewport[0], "height": viewport[1]})
        assert page.evaluate("document.body.scrollWidth <= innerWidth"), viewport
        page.evaluate(
            "() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))"
        )
        assert page.evaluate(
            "document.querySelector('#canvas').viewBox.baseVal.width === document.querySelector('#canvas').clientWidth"
        )
        assert page.locator("#canvas").bounding_box()["height"] > 160

    assert text("#shape-count") == "15"
    assert text("#issue-count") == "6"
    assert "90 nm" in text("#insights")
    assert "9.111" in text("#evaluation")
    expect(at("#pick-A")).to_have_value("1")
    page.screenshot(path=OUT / "single.png")
    hit(2, 0.48)
    expect(at("#pick-A")).to_have_value("2")
    hit(1, 0.5)
    hit(7, shift=True)
    expect(at("#pick-A")).to_have_value("1")
    expect(at("#pick-B")).to_have_value("7")
    assert "−2.5 nm" in text("#insights")
    assert "+15 nm 以上と +10 nm 以下" in text("#feasibility")
    assert "M2-02" in text("#selected .location")
    click("[data-view=worst]")
    assert "-2.5 nm" in at("#canvas").text_content()
    expect(at("[data-view=worst]")).to_have_attribute("aria-pressed", "true")
    page.screenshot(path=OUT / "pair.png", animations="disabled")
    click("#focus")
    page.screenshot(path=OUT / "closeup.png")
    click("#fit")
    click("#insights [data-action=criterion]")
    assert "4062.5 nm²" in text("#insights .number")
    click("#insights [data-action=criterion]")
    field("pairs.M1/V1.overlayY").fill("2.5")
    assert "5 nm" in text("#insights .number")
    assert "PASS" in text("#insights .hero")
    assert "+2 〜 +10 nm" in text("#feasibility")
    assert "−2.5" not in text("#insights .number")
    data = saved()
    assert data["relationship"]["range"]["enclosure"]["low"] == 5
    assert data["edited"] and data["point_nm"]
    assert data["width_window_nm"]["conflict"] is False
    field("layers.V1.cd").fill("4")
    assert "3 nm" in text("#insights .number")
    assert "61 〜 69" in text("#parameters")
    assert "FAIL" in text("#insights .hero")
    click("#trace summary")
    assert "包囲量" in text("#trace")
    click("#restore")
    assert "−2.5 nm" in text("#insights")
    print("PASS geometry click, shift selection, worst corners, local window, edits and JSON")
    choose("B", 2)
    assert "最小間隔" in text("#insights")
    assert "80 nm" in text("#insights .number")
    assert "側壁容量" in text("#evaluation")
    choose("B", 11)
    assert "最小投影重なり" in text("#insights")
    assert "対向容量" in text("#evaluation")
    choose("B", 12)
    assert "UNKNOWN" in text("#evaluation")
    page.select_option("#filter", "GDR")
    assert at("#list tbody tr").count() == 1
    click("#list tbody tr")
    assert text("#insights .number").strip() == "62 nm"
    assert at("[data-view=design]").get_attribute("aria-pressed") == "true"
    page.select_option("#filter", "加工後")
    click("#list [data-metric=area]")
    assert "3737.5" in text("#insights .number")
    assert at("[data-view=worst]").get_attribute("aria-pressed") == "true"
    click("[data-mode=single]")
    click("[data-layer='1/0']")
    assert not at("#g-1").count()
    assert at("#pick-A").input_value() not in ("0", "1", "2", "3", "4")
    click("[data-layer='1/0']")
    click("[data-view=design]")
    click("[data-list=objects]")
    click("#list [data-row='1']")
    hit(7)
    assert "Via" in text("#insights")
    click("#selected [data-hit='1']")
    expect(at("#pick-A")).to_have_value("1")
    print("PASS conductor pairs, diagnostic navigation, per-layer visibility and overlap picking")
    hit(6)
    click("#selected [data-hit='0']")
    click("[data-mode=pair]")
    expect(at("#pick-B")).to_have_value("6")
    point = saved()["point_nm"]
    assert abs(point[0] - 995) < 3 and abs(point[1] - 155) < 3
    click("[data-mode=single]")
    hit(1, 225 / 1640)
    click("#selected [data-hit='1']")
    click("[data-mode=pair]")
    expect(at("#pick-B")).to_have_value("11")
    click("[data-mode=single]")
    hit(1)
    click("[data-view=typ]")
    at("#g-1").hover()
    expect(at("#hover")).to_contain_text("1640 × 90 nm")
    click("[data-view=design]")
    print(
        "PASS local pairing on a wire with multiple vias, wire crossing and processed hover dimensions"
    )
    click("#settings")
    expect(at("#dialog")).to_be_visible()
    page.screenshot(path=OUT / "settings.png")
    tol = at("#dialog [data-param='layers.M1.thicknessTol']")
    tol.fill("100")
    click("[data-action=apply]")
    assert "最小値" in text("#modal-error")
    tol.fill("5")
    click("[data-action=apply]")
    assert "± 5" in text("#insights")
    value = saved()
    assert value["selection"][0]["resistance"]["high"] > 10.25
    page.select_option("#dataset", "1")
    assert "55.556" in text("#evaluation")
    click("[data-mode=pair]")
    assert "−2.5 nm" in text("#insights")
    click("#focus")
    page.screenshot(path=OUT / "original.png")
    page.select_option("#dataset", "0")
    assert "± 5" in text("#insights")
    click("#restore")
    load_result(value)
    expect(at("#resume-view")).to_be_checked()
    click("[data-action=apply]")
    assert "± 5" in text("#insights")
    click("#restore")
    print("PASS profile validation, data switching, original model, settings re-import")
    choose("A", 2)
    data["relationship"]["range"]["enclosure"]["low"] = 1234
    load_result(data)
    expect(at("#resume-view")).to_be_checked()
    click("[data-action=apply]")
    expect(at("#pick-A")).to_have_value("1")
    expect(at("#pick-B")).to_have_value("7")
    assert at("[data-view=worst]").get_attribute("aria-pressed") == "true"
    assert saved()["point_nm"] == data["point_nm"]
    assert "5 nm" in text("#insights .number")
    click("#restore")
    click("[data-mode=single]")
    choose("A", 2)
    load_result(data)
    at("#resume-view").uncheck()
    click("[data-action=apply]")
    expect(at("#pick-A")).to_have_value("2")
    assert not at("#pick-B").count()
    data["gds"]["sha256"] = "0" * 64
    load_result(data)
    assert not at("#resume-view").count()
    assert "工程設定のみ" in text("#dialog")
    click("[data-action=cancel]")
    click("#restore")
    print("PASS result replay, fresh calculation, selection opt-out and GDS mismatch protection")
    for idx, count in [(2, 46), (3, 48), (4, 190)]:
        page.select_option("#dataset", str(idx))
        assert text("#shape-count") == str(count)
        assert "UNKNOWN" in text("#insights")
        assert "UNKNOWN" in text("#evaluation")
        assert "0 Ω" not in text("#evaluation")
    page.select_option("#dataset", "2")
    page.screenshot(path=OUT / "sky130.png")
    choose("A", 3)
    unassigned = saved()
    choose("A", 4)
    load_result(unassigned)
    click("[data-action=apply]")
    expect(at("#pick-A")).to_have_value("3")
    assert saved()["profile"] is None
    click("#visibility")
    click("[data-only='68/20']")
    assert at("[data-shape]").count() == 2
    click("#visibility")
    click("[data-action=show-all]")
    click("[data-action=visibility]")
    assert at("[data-shape]").count() == 46
    page.set_input_files("#import", ROOT / "data" / "sky130" / "sky130_fd_sc_hd__inv_1.gds")
    expect(at("#dataset")).to_have_value("5")
    assert text("#shape-count") == "46"
    click("#settings")
    at("[data-mapping=M1]").select_option("68/20")
    click("[data-action=apply]")
    assert "加工目標" in text("#insights")
    assert saved()["selection"][0]["shape"]["layer"] == "68/20"
    page.set_input_files(
        "#import",
        {"name": "corrupt.gds", "mimeType": "application/octet-stream", "buffer": b"corrupt"},
    )
    expect(at("#dialog")).to_be_visible()
    assert "開けません" in text("#dialog")
    assert text("#shape-count") == "46"
    click("#dialog [data-action=close]")
    assert not at("#dialog").is_visible()
    print(
        "PASS all SKY130 geometries, local upload, explicit mapping, malformed input preservation"
    )
    page.select_option("#dataset", "0")
    click("[data-mode=pair]")
    click("[data-view=worst]")
    for size in [
        (1920, 1080),
        (1280, 720),
        (1024, 768),
        (926, 768),
        (820, 1180),
        (390, 844),
        (360, 780),
        (320, 700),
    ]:
        check_width(size)
        if size[0] in (1280, 926, 390):
            page.screenshot(path=OUT / ("width" + str(size[0]) + ".png"), full_page=True)
    check_width((390, 844))
    click("[data-mode=single]")
    click("#fit")
    hit(2, 0.48)
    expect(at("#pick-A")).to_have_value("2")
    click("#help")
    assert "操作ガイド" in text("#dialog")
    page.keyboard.press("Escape")
    print("PASS screen widths from 320 through 1920, mobile picking and keyboard dismissal")


def main():
    OUT.mkdir(exist_ok=True)
    html = (ROOT / "PCE.html").read_text(encoding="utf-8")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=os.environ.get("CHROMIUM") or shutil.which("chromium")
        )
        page = browser.new_page(viewport={"width": 1440, "height": 960}, locale="ja-JP")
        page.set_default_timeout(4500)
        errors, network = [], []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on(
            "request",
            lambda req: network.append(req.url)
            if req.url.startswith(("http:", "https:"))
            else None,
        )
        page.set_content(html)
        try:
            exercise(page)
            assert not errors, errors
            assert not network, network
        except BaseException:
            page.screenshot(path=OUT / "failure.png", full_page=True)
            print("Uncaught errors", errors, "Network requests", network)
            raise
        finally:
            browser.close()


if __name__ == "__main__":
    main()
