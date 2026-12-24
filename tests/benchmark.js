// Run manually with Node 22+ from the repository. Generates real BOUNDARY
// records (no padding or sparse files) only under outputs/. Never rewrites input.
"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const Spatial = require("../viewer/spatial.js"),
  M = require("../viewer/analysis.js");
const ROOT = path.resolve(__dirname, "..");
const big = process.argv.includes("--2g");
const cols = big ? 2048 : 256,
  rows = big ? 4097 : 256;
const dir = path.join(ROOT, "outputs");
const target = path.join(dir, big ? "flat-2g.gds" : "flat-16m.gds");
const dbu = 0.5,
  total = cols * rows * 4;
const expected = 98 + 64 * total + 8;
function generate() {
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(target)) {
    assert.equal(fs.statSync(target).size, expected, "Choose an empty outputs directory for this benchmark.");
    return;
  }
  const seed = fs.readFileSync(path.join(ROOT, "demo.gds"));
  const head = Buffer.from(seed.subarray(0, 98));
  assert.equal(head.readUInt32BE(90), 0x00080606);
  head.write("FLAT", 94, "ascii");
  const tail = Buffer.from("0004070000040400", "hex");
  const row = Buffer.alloc(cols * 4 * 64);
  function box(at, layer, x, y, w, h) {
    row.writeUInt32BE(0x00040800, at);
    row.writeUInt32BE(0x00060d02, at + 4);
    row.writeUInt16BE(layer, at + 8);
    row.writeUInt32BE(0x00060e02, at + 10);
    row.writeUInt32BE(0x002c1003, at + 16);
    row.writeUInt32BE(0x00041100, at + 60);
    row.writeInt32BE(x, at + 20);
    row.writeInt32BE(y, at + 24);
    row.writeInt32BE(x, at + 28);
    row.writeInt32BE(y + h, at + 32);
    row.writeInt32BE(x + w, at + 36);
    row.writeInt32BE(y + h, at + 40);
    row.writeInt32BE(x + w, at + 44);
    row.writeInt32BE(y, at + 48);
    row.writeInt32BE(x, at + 52);
    row.writeInt32BE(y, at + 56);
  }
  const fd = fs.openSync(target, "wx");
  try {
    fs.writeFileSync(fd, head);
    for (let j = 0; j < rows; j++) {
      const y = j * 2800;
      for (let i = 0; i < cols; i++) {
        const at = i * 256,
          x = i * 4000;
        box(at, 1, x, y + 700, 3280, 200);
        box(at + 64, 1, x, y + 1060, 3280, 200);
        box(at + 128, 2, x + 1165, y + 735, 130, 130);
        box(at + 192, 3, x + 1110, y, 240, 2000);
      }
      fs.writeFileSync(fd, row);
    }
    fs.writeFileSync(fd, tail);
  } finally {
    fs.closeSync(fd);
  }
  assert.equal(fs.statSync(target).size, expected);
}
async function check() {
  generate();
  const blob = await fs.openAsBlob(target);
  let maxSlice = 0;
  const file = {
    name: path.basename(target),
    size: blob.size,
    slice(start, end) {
      maxSlice = Math.max(maxSlice, end - start);
      return blob.slice(start, end);
    },
  };
  const start = performance.now();
  const index = await Spatial.open(file);
  const indexed = performance.now();
  const top = index.meta.tops[0],
    meta = index.meta;
  assert.equal(top.count, total);
  assert.equal(meta.dbu, dbu);
  assert.equal(meta.stored, total);
  const full = { top: top.name, box: top.box };
  assert.equal(index.probe(full).dense, true);
  assert.ok(index.preview(full).peak > 0);
  const profile = require("../viewer/process.json");
  let last;
  const times = [];
  for (const [i, j] of [
    [0, 0],
    [cols / 2, Math.floor(rows / 2)],
    [cols - 1, rows - 1],
  ]) {
    const x = i * 2000,
      y = j * 1400;
    const box = [x, y, x + 1640, y + 1000];
    const before = performance.now();
    const region = await index.extract({ top: top.name, box });
    times.push(+(performance.now() - before).toFixed(2));
    assert.equal(region.shapes.length, 4);
    assert.ok(region.shapes.every((s) => s.path.join("/") === "FLAT"));
    const { singles } = M.scan(M.prepare(region.shapes, profile), profile);
    assert.deepEqual(singles[0].shape.box, [x, y + 350, x + 1640, y + 450]);
    assert.equal(singles[0].resistance.high, 10.25);
    assert.equal(M.pair(singles[0], singles[2], profile).range.enclosure.low, -2.5);
    last = { box, bytesRead: region.stats.bytes };
  }
  assert.ok(maxSlice <= Spatial.CHUNK + 65535);
  console.log(
    JSON.stringify(
      {
        file: file.name,
        size: file.size,
        stored: meta.stored,
        indexMiB: +(meta.indexBytes / 2 ** 20).toFixed(1),
        seconds: +((indexed - start) / 1000).toFixed(3),
        maxRSSMiB: Math.round(process.resourceUsage().maxRSS / 1024),
        maxSlice,
        queryMilliseconds: times,
        last,
      },
      null,
      2,
    ),
  );
}
check().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
