import argparse
import json
from pathlib import Path

from engine import analyze, extract, evaluate, bounds


def main(argv=None):
    parser = argparse.ArgumentParser(prog="run.py")
    parser.add_argument("gds", type=Path)
    parser.add_argument("config", type=Path)
    parser.add_argument("--delta", type=float, default=0)
    parser.add_argument("--html", type=Path)
    args = parser.parse_args(argv)
    try:
        g = extract(args.gds)
        p = json.loads(args.config.read_text(encoding="utf8"))
        result = analyze(g,p,args.delta)
    except (RuntimeError, ValueError, KeyError, OSError) as e:
        print(json.dumps(dict(status="UNKNOWN", reason=str(e)), ensure_ascii=False))
        raise SystemExit(2)
    print(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False))
    if args.html:
        scenarios = []
        for overlay in [p["overlay_pm_nm"], p["overlay_pm_nm"]/2]:
            params = dict(p, overlay_pm_nm=overlay)
            scenarios.append(dict(overlay=overlay, **bounds(g,params),
                                  rows=[evaluate(g,params,d) for d in range(-30,31)]))
        template = Path(__file__).with_name("report.html").read_text(encoding="utf8")
        data = json.dumps([result,scenarios], allow_nan=False).replace("<", r"\u003c")
        args.html.write_text(template.replace("DATA_HERE",data), encoding="utf8")


if __name__ == "__main__":
    main()
