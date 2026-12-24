"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const M = require("../viewer/analysis.js");
const G = require("../viewer/reader.js");
const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "PCE.html"), "utf8");
const { examples } = JSON.parse(html.split('id="pce-data">')[1].split("</script>")[0]);
function fixture(which = 0, edit = null) {
  const ex = structuredClone(examples[which]);
  const p = ex.profile;
  if (edit) edit(p);
  const shapes = M.prepare(ex.shapes, p),
    scan = M.scan(shapes, p);
  const one = (id) => scan.singles.find((j) => j.shape.id === id);
  const pair = (x, y) => M.pair(one(x), one(y), p, shapes);
  return { p, shapes, scan, one, pair };
}
const approx = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + " vs " + b);
function buffer(file) {
  return Uint8Array.from(fs.readFileSync(path.join(root, file))).buffer;
}
function canon(shape) {
  // Polygon winding and the start vertex may differ between readers.
  const list = shape.points.map((p) => p.join(","));
  const order = [];
  for (const ring of [list, list.slice().reverse()]) {
    for (let i = 0; i < ring.length; i++) order.push(ring.slice(i).concat(ring.slice(0, i)).join(";"));
  }
  return JSON.stringify([shape.layer, shape.path, shape.rect, order.sort()[0]]);
}
test("All GDS outlines and hierarchy paths match the bundled KLayout output", () => {
  let total = 0;
  for (const ex of examples) {
    const folder = ex.name.includes("sky") ? "data/sky130/" : ex.name === "crossbar.gds" ? "data/array/" : "";
    const data = G.read(buffer(folder + ex.name));
    assert.equal(ex.dbu, data.dbu);
    assert.equal(ex.top, data.top);
    assert.equal(ex.labels, data.labels);
    assert.deepEqual(ex.shapes.map(canon).sort(), data.shapes.map(canon).sort());
    total += data.shapes.length;
  }
  assert.equal(total, 303);
});
test("Incomplete GDS and out-of-scope files fail without partial results", () => {
  const src = buffer("demo.gds");
  assert.throws(() => G.read(new ArrayBuffer(30)));
  assert.throws(() => G.read(src.slice(0, -5)));
  assert.throws(() => G.read(new ArrayBuffer(G.MAX_BYTES + 1)));
  assert.throws(() => G.read(src.slice(0, 1)));
});
test("Reference wire pair agrees with the original Python calculation", () => {
  const baseline = JSON.parse(fs.readFileSync(path.join(root, "result.json"))).baseline;
  const { one, pair } = fixture(1);
  const wire = one("M1-01"),
    via = pair("M1-01", "V1-01"),
    neighbor = pair("M1-01", "M1-02");
  assert.deepEqual(wire.width, { typ: 90, low: 80, high: 100 });
  approx(wire.resistance.typ, baseline.R);
  approx(wire.resistance.high, baseline.rules.R_max.value);
  approx(neighbor.capacitance.typ, baseline.C);
  approx(neighbor.range.distance.low, baseline.rules.space.value);
  approx(via.range.enclosure.low, baseline.rules.enclosure.value);
  approx(via.rules[0].margin, -7.5);
  assert.equal(neighbor.rules[0].stage, "GDR");
  assert.equal(neighbor.rules[1].stage, "加工後");
});
test("Specific points resolve distinct repeated via instances; reverse clicks agree", () => {
  const { pair } = fixture();
  const x = pair("M1-02", "V1-03"),
    y = pair("V1-03", "M1-02");
  assert.deepEqual(x, y);
  assert.deepEqual(x.range.enclosure, { typ: 12.5, low: -2.5, high: 17.5 });
  approx(x.range.area.low, 4062.5);
  const z = pair("M1-03", "V1-04");
  assert.deepEqual(z.range.enclosure, { typ: 7.5, low: -7.5, high: 17.5 });
  approx(z.range.area.low, 3737.5);
  assert.equal(z.range.limiting, 3);
  assert.equal(z.rules[1].state, "FAIL");
});
test("Both layer variations enter enclosure and overlap with different corners", () => {
  const { pair } = fixture(0, (p) => {
    p.layers.V1.cd = 4;
    p.layers.V1.bias = 2;
    p.layers.M1.cd = 14;
  });
  const v = pair("M1-02", "V1-03");
  approx(v.range.enclosure.low, (76 - 71) / 2 - 10);
  approx(v.range.area.low, 63 * ((76 + 63) / 2 - 10));
  assert.equal(M.size(v.range.worstEnclosure[1])[0], 71);
  assert.equal(M.size(v.range.worstArea[1])[0], 63);
});
test("Overlay only alters relative projections, and equality at a limit passes", () => {
  for (const y of [2.4999, 2.5, 2.5001]) {
    const { pair, one } = fixture(0, (p) => (p.pairs["M1/V1"].overlayY = y));
    const v = pair("M1-02", "V1-03");
    assert.equal(v.rules[0].state, y > 2.5 ? "FAIL" : "PASS");
    approx(v.range.enclosure.low, 7.5 - y);
    approx(v.design.area, 4225);
    approx(one("M1-02").resistance.high, 10.25);
  }
});
test("M2 enclosure uses the X edge; vertical wire resistance uses the Y length", () => {
  const { one, pair } = fixture();
  const upper = one("M2-02");
  assert.equal(upper.axis, 0);
  approx(upper.resistance.typ, (45 * 1000) / (114 * 120));
  const via = pair("V1-03", "M2-02");
  approx(via.range.enclosure.low, (108 - 65) / 2 - 8);
  assert.equal(via.range.limiting, 0);
});
test("Via and conductor Z variation have opposite effects on R", () => {
  const { one, pair } = fixture(0, (p) => {
    p.layers.V1.thicknessTol = 8;
    p.layers.M1.thicknessTol = 7;
    p.pairs["M1/M2"].gapTol = 10;
  });
  approx(one("V1-03").resistance.high, (85 * 98) / (65 * 65) + 0.4);
  approx(one("M1-02").resistance.high, (50 * 1640) / (80 * 93));
  const side = pair("M1-02", "M1-03");
  approx(side.capacitance.high, (8.8541878128e-6 * 3.9 * 1430 * 107) / 80);
  const plate = pair("M1-02", "M2-01");
  approx(plate.capacitance.high, (8.8541878128e-6 * 3.9 * 100 * 140) / 80);
  const bridge = pair("M1-02", "M2-02");
  assert.equal(bridge.capacitance, undefined);
  assert.match(bridge.capReason, /Via/);
});
test("Profiles do not fabricate a metric for an unmapped or invalid shape", () => {
  const { scan } = fixture(2);
  assert.equal(scan.unknown, scan.singles.length);
  assert.ok(scan.singles.every((q) => !q.resistance && q.rules.length === 0));
  const ex = fixture(0, (p) => {
    p.layers.M1.bias = -96;
  });
  assert.equal(ex.one("M1-02").resistance, undefined);
  assert.equal(ex.pair("M1-02", "V1-03").range, undefined);
  assert.ok(ex.one("M1-02").reason);
  assert.throws(() =>
    fixture(0, (p) => {
      p.layers.M1.layer = "2/0";
    }),
  );
  assert.throws(() =>
    fixture(0, (p) => {
      p.layers.V1.rho = -1;
    }),
  );
  assert.throws(() =>
    fixture(0, (p) => {
      p.layers.M1.thicknessTol = 100;
    }),
  );
  assert.throws(() =>
    fixture(0, (p) => {
      p.pairs.foo = {};
    }),
  );
});
test("Connected chords vary locally and ignore a separate lobe", () => {
  const polygon = [
    [0, 0],
    [10, 0],
    [10, 10],
    [7, 10],
    [7, 2],
    [3, 2],
    [3, 10],
    [0, 10],
  ];
  assert.deepEqual(
    M.sectionAt(polygon, [1, 5]).map((c) => c.length),
    [3, 10],
  );
  assert.deepEqual(
    M.sectionAt(polygon, [5, 1]).map((c) => c.length),
    [10, 2],
  );
  assert.equal(M.sectionAt(polygon, [5, 5]), null);
  assert.equal(M.sectionAt(polygon, [0, 0]), null);
});
test("GDR and process failures are counted independently; centers remain fixed", () => {
  const ex = fixture();
  assert.equal(ex.scan.issues.length, 6);
  const x = ex.pair("M1-04", "M1-05");
  assert.deepEqual(
    x.rules.map((r) => [r.stage, r.value, r.state]),
    [
      ["GDR", 62, "FAIL"],
      ["加工後", 62, "FAIL"],
    ],
  );
  const improved = fixture(0, (p) => (p.layers.M1.bias = 0));
  assert.equal(improved.one("M1-02").rules[0].value, 100);
  approx(improved.pair("M1-02", "M1-03").range.distance.low, 70);
  assert.deepEqual(improved.pair("M1-04", "M1-05").rules, x.rules);
});
test("A collapsed process corner does not hide a failing design spacing", () => {
  const ex = fixture(0, (p) => (p.layers.M1.bias = -120));
  const x = ex.pair("M1-04", "M1-05");
  assert.equal(x.range, undefined);
  assert.deepEqual(
    x.rules.map((r) => [r.stage, r.value, r.state]),
    [["GDR", 62, "FAIL"]],
  );
  assert.equal(ex.scan.issues.filter((i) => i.stage === "GDR" && i.value === 62).length, 1);
  assert.equal(x.capacitance, undefined);
});
test("Analytic extrema enclose exhaustive CD and relative alignment sweep", () => {
  // Axis-aligned bounds use independent X and Y shifts. Exact centering may be
  // inside the range; integer centers and steps put those points in the sweep.
  const boxes = (x, y, w, h, delta) => {
    function box(t) {
      return [x - w - t, y - h - t, x + w + t, y + h + t];
    }
    return { low: box(-delta), typ: box(0), high: box(delta) };
  };
  let seed = 707;
  const random = (max) => {
    seed = (seed * 16807) % 2147483647;
    return seed % max;
  };
  for (let n = 0; n < 60; n++) {
    const A = boxes(0, 0, 6 + random(14), 5 + random(12), random(4));
    const B = boxes(random(53) - 26, random(57) - 28, 5 + random(9), 4 + random(10), random(4));
    const X = random(7),
      Y = random(7);
    const calc = M.extremes(A, B, [X, Y]);
    const values = { area: [], distance: [], enclosure: [] };
    for (const a of Object.values(A))
      for (const b of Object.values(B))
        for (let dx = -X; dx <= X; dx++)
          for (let dy = -Y; dy <= Y; dy++) {
            const left = b[0] + dx - a[0],
              bottom = b[1] + dy - a[1],
              right = a[2] - b[2] - dx,
              top = a[3] - b[3] - dy;
            values.enclosure.push(Math.min(left, right, bottom, top));
            const w = a[2] - a[0] - Math.max(0, left) - Math.max(0, right);
            const h = a[3] - a[1] - Math.max(0, bottom) - Math.max(0, top);
            values.area.push(Math.max(0, w) * Math.max(0, h));
            values.distance.push(Math.hypot(Math.min(0, w), Math.min(0, h)));
          }
    for (const [k, v] of Object.entries(values)) {
      approx(calc[k].low, Math.min(...v));
      approx(calc[k].high, Math.max(...v));
    }
    approx(Math.min(...M.geometry(...calc.worstEnclosure).edges), calc.enclosure.low);
    approx(M.geometry(...calc.worstArea).area, calc.area.low);
    approx(M.geometry(...calc.nearest).distance, calc.distance.low);
  }
});

test("Common target-width shift reproduces the analytic design conflict", () => {
  let b = fixture(1),
    p = b.pair("M1-01", "V1-01");
  let w = M.widthWindow(p, b.scan.singles);
  approx(w.boundR, 10 / 3);
  approx(w.lower, 15);
  approx(w.upper, 10);
  assert.equal(w.conflict, true);
  b = fixture(1, (cfg) => {
    cfg.pairs["M1/V1"].overlayY = 5;
  });
  w = M.widthWindow(b.pair("V1-01", "M1-01"), b.scan.singles);
  approx(w.lower, 5);
  approx(w.upper, 10);
  assert.equal(w.conflict, false);
  b = fixture(0, (cfg) => {
    cfg.pairs["M1/V1"].overlayY = 2.5;
  });
  w = M.widthWindow(b.pair("M1-02", "V1-03"), b.scan.singles);
  approx(w.lower, 2);
  approx(w.upper, 10);
  assert.equal(w.neighbor.id, "M1-03");
  assert.equal(M.widthWindow(b.pair("M1-02", "M1-03"), b.scan.singles), null);
});
