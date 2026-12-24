"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs");
const Reader = require("../viewer/reader.js");
const Spatial = require("../viewer/spatial.js");
const M = require("../viewer/analysis.js");
const ROOT = path.resolve(__dirname, "..");
const fixture = (file) => fs.readFileSync(path.join(ROOT, file));
const bytes = (buffer) => Uint8Array.from(buffer).buffer;
const file = (buffer, name = "fixture.gds") => new File([buffer], name);
const sample = fixture("data/array/large-array.gds");
const pair = fixture("demo.gds");
const shapeKey = (s) => JSON.stringify([s.layer, s.path, s.rect, s.cell, s.points]);
function compare(a, b) {
  assert.deepEqual(a.map(shapeKey).sort(), b.map(shapeKey).sort());
}
function rectangle(x, y, u, v, layer = 1, properties = false) {
  const b = Buffer.from(pair.subarray(98, 162));
  assert.equal(b.readUInt32BE(60), 0x00041100);
  b.writeUInt16BE(layer, 8);
  [x, y, x, v, u, v, u, y, x, y].forEach((z, k) => b.writeInt32BE(z, 20 + 4 * k));
  return properties
    ? Buffer.concat([b.subarray(0, 60), Buffer.from("00062b02000100062c066162", "hex"), b.subarray(60)])
    : b;
}
const layout = (...records) => Buffer.concat([pair.subarray(0, 98), ...records, pair.subarray(-8)]);
const topFor = (meta) => ({ top: meta.tops[0].name, box: meta.tops[0].box });
test("Both offline readers agree on every bundled shape, hierarchy and label count", async () => {
  let count = 0;
  const files = [
    "demo.gds",
    "data/array/crossbar.gds",
    ...fs
      .readdirSync(path.join(ROOT, "data/sky130"))
      .filter((s) => s.endsWith(".gds"))
      .map((s) => "data/sky130/" + s),
  ];
  for (const p of files) {
    const src = fixture(p),
      small = Reader.read(bytes(src)),
      index = await Spatial.open(file(src));
    const all = await index.extract(topFor(index.meta));
    compare(all.shapes, small.shapes);
    assert.equal(all.region.partial, false);
    assert.equal(all.dbu, small.dbu);
    assert.equal(all.top, small.top);
    assert.equal(index.meta.labels, small.labels);
    count += all.shapes.length;
  }
  assert.equal(count, 303);
});
test("A 1024² array stays hierarchical, and only distinct source objects are read", async () => {
  assert.throws(() => Reader.read(bytes(sample)), { needsIndex: true });
  const index = await Spatial.open(file(sample));
  const top = topFor(index.meta);
  assert.equal(index.meta.stored, 10);
  assert.equal(index.meta.tops[0].count, 15728640);
  assert.deepEqual(top.box, [0, 0, 2047640, 1433200]);
  assert.ok(index.meta.indexBytes < 10000);
  assert.equal(index.preview(top).approximate, true);
  assert.ok(index.probe(top).dense);
  await assert.rejects(index.extract(top), { code: "dense" });
  for (const [i, j] of [
    [0, 0],
    [545, 789],
    [1023, 1023],
  ]) {
    const x = i * 2000,
      y = j * 1400;
    const scene = await index.extract({ ...top, box: [x, y, x + 1640, y + 1000] });
    assert.equal(scene.shapes.length, 15);
    assert.equal(scene.stats.unique, 10);
    const profile = require("../viewer/process.json");
    const shapes = M.prepare(scene.shapes, profile),
      scan = M.scan(shapes, profile);
    assert.deepEqual(shapes[1].box, [x, y + 350, x + 1640, y + 450]);
    assert.equal(M.pair(scan.singles[1], scan.singles[7], profile).range.enclosure.low, -2.5);
    assert.equal(scan.issues.length, 6);
  }
  const square = await index.extract({ ...top, box: [0, 0, 3640, 2400] });
  assert.equal(square.shapes.length, 60);
  assert.equal(square.stats.unique, 10);
  assert.equal(square.stats.reads, 1);
});
test("Inclusive edges, unclipped long wires, empty windows and layer filters", async () => {
  const index = await Spatial.open(file(sample)),
    top = topFor(index.meta);
  const q = { ...top, box: [647.5, 399, 648, 400] };
  assert.equal(index.probe(q).count, 3);
  const pair = await index.extract({ ...q, layers: ["1/0", "2/0"] });
  assert.equal(pair.shapes.length, 2);
  assert.deepEqual(M.bbox(pair.shapes.find((s) => s.layer === "1/0").points), [0, 350, 1640, 450]);
  assert.equal(index.probe({ ...top, box: [647.51, 399, 648, 400], layers: ["2/0"] }).count, 0);
  await assert.rejects(index.extract({ ...top, box: [1750, 1100, 1900, 1300] }), { code: "empty" });
  await assert.rejects(index.extract({ ...q, layers: [] }));
  await assert.rejects(index.extract({ ...q, box: [-1, -2, 1, NaN] }));
  await assert.rejects(index.extract({ ...q, box: [2, 0, 2, 5] }));
  await assert.rejects(index.extract({ ...q, top: "NOT_A_CELL" }));
});
test("Record boundaries, mixed layers, optional properties and large signed offsets", async () => {
  const data = layout(
    rectangle(-2147483600, -200, -2147483500, -100),
    ...Array.from({ length: 3650 }, (_, j) =>
      rectangle(
        -600000 + j * 400,
        -50 + (j % 5),
        -599988 + j * 400,
        30 + (j % 13),
        1 + (j % 4),
        j % 17 === 0,
      ),
    ),
    rectangle(2147483100, 70000, 2147483600, 140000),
  );
  const small = Reader.read(bytes(data));
  const reads = [];
  const mock = {
    size: data.length,
    slice(start, end) {
      reads.push([start, end]);
      return new Blob([data.subarray(start, end)]);
    },
  };
  for (const stride of [65536, 65537, 65551, 65598, 99771]) {
    reads.length = 0;
    const index = await Spatial.open(mock, () => {}, stride);
    assert.ok(reads.length > 2 && reads.every(([a, b]) => b - a <= stride + 65535));
    const full = topFor(index.meta);
    compare((await index.extract(full)).shapes, small.shapes);
    const local = await index.extract({ ...full, box: [-5000, 0, 5000, 40], layers: ["1/0", "3/0"] });
    const expected = small.shapes.filter((s) => {
      const [x, y, r, t] = M.bbox(s.points);
      return r >= -5000 && x <= 5000 && y <= 40 && t >= 0 && ["1/0", "3/0"].includes(s.layer);
    });
    compare(local.shapes, expected);
    assert.ok(local.stats.bytes < 4096);
  }
});
test("4,000 is a window limit, never a silent truncation", async () => {
  const src = layout(...Array.from({ length: 4001 }, (_, i) => rectangle(i * 20, 0, i * 20 + 4, 4)));
  const index = await Spatial.open(file(src));
  const top = topFor(index.meta);
  assert.equal(index.probe(top).dense, true);
  await assert.rejects(index.extract(top), { code: "dense" });
  const all = await index.extract({ ...top, box: [0, 0, 39990, 2] });
  assert.equal(all.shapes.length, 4000);
});
test("Multiple tops are independent and malformed input never installs a partial layout", async () => {
  const first = layout(rectangle(0, 0, 50, 50));
  const second = Buffer.from(first.subarray(62, -4));
  second.write("NEXT", 32, "ascii");
  const data = Buffer.concat([first.subarray(0, -4), second, first.subarray(-4)]);
  const index = await Spatial.open(file(data));
  assert.deepEqual(
    index.meta.tops.map((t) => t.name),
    ["PAIR", "NEXT"],
  );
  assert.equal((await index.extract({ ...topFor(index.meta), top: "NEXT" })).shapes[0].cell, "NEXT");
  await assert.rejects(Spatial.open(file(pair.subarray(0, -1))));
  await assert.rejects(Spatial.open(file(layout(rectangle(1, 1, 1, 2)))));
  const bad = Buffer.from(sample);
  const pos = bad.lastIndexOf(Buffer.from("PCE_ARRAY"));
  assert.ok(pos > 0);
  bad.write("PCE_LARGE", pos, "ascii");
  await assert.rejects(Spatial.open(file(bad)), /循環/);
});

test("Automatic checks cover a 3,840-shape region, including all 256 repeated via conflicts", async () => {
  const index = await Spatial.open(file(sample));
  const q = await index.extract({ top: "PCE_LARGE", box: [0, 0, 31640, 22000] });
  const profile = require("../viewer/process.json");
  const check = M.scan(M.prepare(q.shapes, profile), profile, q.region);
  assert.equal(check.singles.length, 3840);
  assert.equal(check.omitted, 0);
  assert.equal(check.issues.length, 256 * 6);
  assert.equal(check.issues.filter((s) => s.label === "最小Via包囲量" && s.value === -2.5).length, 256);
  assert.equal(check.total, 5060096);
});
test("Accelerated design and process spacing match full pairwise geometry", () => {
  let seed = 8221;
  const rand = (n) => {
    seed = (seed * 16807) % 2147483647;
    return seed % n;
  };
  const shapes = [];
  for (let i = 0; i < 65; i++) {
    const x = rand(1200) * 0.5,
      y = rand(1300) * 0.5,
      w = 10 + rand(120),
      h = 15 + rand(100);
    shapes.push({
      points: [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ],
      layer: "1/0",
      path: ["one"],
      cell: "one",
      rect: true,
    });
  }
  for (const bias of [-60, -3, 24.5]) {
    const p = structuredClone(require("../viewer/process.json"));
    Object.assign(p.layers.M1, { bias, cd: 8.25, minSpace: 72.25, gdrSpace: 57 });
    const check = M.scan(M.prepare(shapes, p), p);
    const found = check.issues
      .filter((r) => r.indices.length === 2)
      .map(({ indices, stage, value }) => JSON.stringify([indices, stage, value]))
      .sort();
    const ref = [];
    let total = check.singles.reduce((n, s) => n + s.rules.length, 0);
    for (const [i, a] of check.singles.entries())
      for (let j = i + 1; j < check.singles.length; j++) {
        for (const r of M.pair(a, check.singles[j], p).rules) {
          total++;
          if (r.state === "FAIL") ref.push(JSON.stringify([[i, j], r.stage, r.value]));
        }
      }
    assert.equal(check.total, total);
    assert.deepEqual(found, ref.sort());
  }
});
test("Omitted spacing details are counted and unavailable layers stay unknown", async () => {
  const index = await Spatial.open(file(sample));
  const p = require("../viewer/process.json");
  const onlyVia = await index.extract({ top: "PCE_LARGE", box: [0, 0, 1640, 1000], layers: ["2/0"] });
  const viaScan = M.scan(M.prepare(onlyVia.shapes, p), p, onlyVia.region);
  assert.ok(
    viaScan.issues.some((q) => q.stage === "接続確認" && q.label.includes("範囲外") && q.state === "UNKNOWN"),
  );
  const wires = await index.extract({ top: "PCE_LARGE", box: [0, 0, 1640, 1000], layers: ["1/0", "3/0"] });
  const shapes = M.prepare(wires.shapes, p);
  const records = M.scan(shapes, p, wires.region).singles;
  const relation = M.pair(records[1], records[6], p, shapes, wires.region);
  assert.equal(relation.capacitance, undefined);
  assert.ok(relation.capReason.includes("範囲外"));
  const copies = Array.from({ length: 180 }, (_, i) => ({ ...shapes[0], index: i }));
  const scan = M.scan(copies, p);
  assert.equal(scan.issues.length, 20000);
  assert.equal(scan.omitted, 180 * 179 - 20000);
});
