// Offline, two-stage GDS reader. Coordinates in the index are integer DBU.
// The worker retains byte offsets, bounding boxes and placement transforms,
// never a flattened hierarchy, copied GDS buffer or expanded polygon list.
"use strict";
const SpatialGDS = (() => {
  const G = typeof module === "undefined" ? GdsReader : require("./reader.js");
  const CHUNK = 4 * 1024 * 1024,
    PAGE = 512,
    MAX_INDEX = 1024 ** 3;
  const MAX_COUNT = Number.MAX_SAFE_INTEGER;
  const ID = [1, 0, 0, 1, 0, 0];
  const U = (a, b) =>
    a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : b.slice();
  const touches = (b, r) => b && b[0] <= r[2] && b[1] <= r[3] && b[2] >= r[0] && b[3] >= r[1];
  const plus = (a, b) => Math.min(MAX_COUNT, a + b);
  const round = (v) => +v.toFixed(8);
  const fail = (message, code = "invalid") => {
    throw Object.assign(new Error(message), { code });
  };
  const dense = () =>
    fail("範囲内の図形が 4,000 件を超えます。範囲を狭めるかレイヤーを絞ってください。", "dense");
  const orientations = Array.from({ length: 8 }, (_, i) => {
    const c = [1, 0, -1, 0][i % 4],
      s = [0, 1, 0, -1][i % 4],
      m = i < 4 ? 1 : -1;
    return [c, -s * m, s, c * m];
  });
  function point(t, x, y) {
    return [t[0] * x + t[1] * y + t[4], t[2] * x + t[3] * y + t[5]];
  }
  function rect(t, b) {
    const [x, y] = point(t, b[0], b[1]),
      [u, v] = point(t, b[2], b[3]);
    return [Math.min(x, u), Math.min(y, v), Math.max(x, u), Math.max(y, v)];
  }
  function inverse(t) {
    return [t[0], t[2], t[1], t[3], -t[0] * t[4] - t[2] * t[5], -t[1] * t[4] - t[3] * t[5]];
  }
  function place(t, rot, x, y) {
    const [a, b, c, d] = orientations[rot];
    return [
      t[0] * a + t[1] * c,
      t[0] * b + t[1] * d,
      t[2] * a + t[3] * c,
      t[2] * b + t[3] * d,
      ...point(t, x, y),
    ];
  }
  function bounds(xy) {
    let l = Infinity,
      b = Infinity,
      r = -Infinity,
      t = -Infinity,
      area = 0;
    const [ox, oy] = xy[0];
    for (let k = 0; k < xy.length; k++) {
      const [x, y] = xy[k],
        q = xy[(k + 1) % xy.length];
      l = Math.min(l, x);
      b = Math.min(b, y);
      r = Math.max(r, x);
      t = Math.max(t, y);
      area += (x - ox) * (q[1] - oy) - (y - oy) * (q[0] - ox);
    }
    if (!area) fail("面積のない図形です");
    return [l, b, r, t];
  }
  function arrayBlock(e, child, rotation) {
    const [[x, y], p, q] = e.xy;
    const step = (u, v, n) => {
      if ((u - v) % n) fail("DBU 未満のアレイ間隔には KLayout を使用してください。");
      return (u - v) / n;
    };
    const a = [step(p[0], x, e.cols), step(p[1], y, e.cols)];
    const b = [step(q[0], x, e.rows), step(q[1], y, e.rows)];
    return { child, rotation, x, y, a, b, cols: e.cols, rows: e.rows };
  }
  function arrayBounds(arr, lo = 0, hi = arr.cols - 1, bot = 0, top = arr.rows - 1) {
    const { base, a, b } = arr;
    return base.map((v, k) => {
      const i = k % 2,
        cmp = k < 2 ? Math.min : Math.max;
      return v + cmp(lo * a[i], hi * a[i]) + cmp(bot * b[i], top * b[i]);
    });
  }
  // Restrict a lattice index to the displacement interval on both axes.
  // Bounds include edge contacts. Handles negative steps and degenerate arrays.
  function restrict(n, step, low, high) {
    let first = 0,
      last = n - 1;
    for (let d = 0; d < 2; d++) {
      const v = step[d];
      if (v === 0) {
        if (low[d] > 0 || high[d] < 0) return null;
        continue;
      }
      first = Math.max(first, Math.ceil((v > 0 ? low[d] : high[d]) / v));
      last = Math.min(last, Math.floor((v > 0 ? high[d] : low[d]) / v));
    }
    return first <= last ? [first, last] : null;
  }
  function arrayRange(arr, r) {
    const { base, a, b, cols, rows } = arr;
    const low = [r[0] - base[2], r[1] - base[3]],
      high = [r[2] - base[0], r[3] - base[1]];
    const range = (n, s, other, m) =>
      restrict(
        n,
        s,
        low.map((v, i) => v - Math.max(0, other[i] * (m - 1))),
        high.map((v, i) => v - Math.min(0, other[i] * (m - 1))),
      );
    const xs = range(cols, a, b, rows),
      ys = range(rows, b, a, cols);
    return xs && ys ? { xs, ys, low, high } : null;
  }

  function buildIndex() {
    const catalog = new Map(),
      cells = [],
      layers = [],
      layerIds = new Map();
    let cell,
      usedBytes = 0,
      stored = 0,
      labels = 0,
      placements = 0;
    function reserve(n) {
      usedBytes += n;
      if (usedBytes > MAX_INDEX)
        fail("索引のメモリ枠（1 GiB）を超えました。KLayout の --region で範囲抽出してください。");
    }
    function identify(name) {
      let q = catalog.get(name);
      if (!q) {
        reserve(400 + name.length * 2);
        q = {
          id: cells.length,
          name,
          defined: false,
          used: false,
          pages: [],
          refs: [],
          arrays: [],
          count: 0,
          box: null,
        };
        catalog.set(name, q);
        cells.push(q);
      }
      return q;
    }
    const coords = new Float64Array(PAGE * 4),
      offsets = new Uint16Array(PAGE),
      layerIndex = new Uint16Array(PAGE);
    let n = 0,
      start = 0,
      end = 0,
      l,
      b,
      r,
      t,
      maxW,
      maxH,
      mixed = false,
      uniform = true;
    let lastLayer = -1,
      lastIndex = -1;
    const packed = (span) =>
      span <= 255
        ? new Uint8Array(n)
        : span <= 65535
          ? new Uint16Array(n)
          : span <= 4294967295
            ? new Uint32Array(n)
            : new Float64Array(n);
    function flushShapes() {
      if (!n) return;
      // Store DBU offsets from the page origin, and sizes independently.
      // The integer width of each column is chosen without any quantization.
      const xs = packed(r - l),
        ys = packed(t - b),
        ws = packed(maxW),
        hs = packed(maxH);
      for (let i = 0, j = 0; i < n; i++, j += 4) {
        xs[i] = coords[j] - l;
        ys[i] = coords[j + 1] - b;
        ws[i] = coords[j + 2] - coords[j];
        hs[i] = coords[j + 3] - coords[j + 1];
      }
      const stride = uniform ? (end - start) / n : 0;
      const starts = stride ? null : offsets.slice(0, n);
      const ids = mixed
        ? layers.length <= 256
          ? new Uint8Array(layerIndex.subarray(0, n))
          : layerIndex.slice(0, n)
        : null;
      reserve(
        960 +
          xs.byteLength +
          ys.byteLength +
          ws.byteLength +
          hs.byteLength +
          (starts?.byteLength || 0) +
          (ids?.byteLength || 0),
      );
      const box = [l, b, r, t];
      cell.pages.push({ box, xs, ys, ws, hs, start, end, n, stride, starts, ids, layer: layerIndex[0] });
      cell.box = U(cell.box, box);
      cell.count += n;
      stored += n;
      n = 0;
    }
    // Only offsets inside a small page use word indexing. Absolute offsets
    // remain JS numbers, including offsets beyond signed 32-bit file sizes.
    function box(at, to, layer, type, x, y, u, v) {
      if (n && (n === PAGE || at - start > 131070)) flushShapes();
      const key = layer * 65536 + type;
      if (key !== lastLayer) {
        if (!layerIds.has(key)) {
          if (layers.length >= 65536) fail("レイヤーの種類が上限を超えました");
          layerIds.set(key, layers.length);
          layers.push(layer + "/" + type);
        }
        lastLayer = key;
        lastIndex = layerIds.get(key);
      }
      if (!n) {
        start = at;
        l = x;
        b = y;
        r = u;
        t = v;
        maxW = u - x;
        maxH = v - y;
        mixed = false;
        uniform = true;
      } else {
        l = Math.min(l, x);
        b = Math.min(b, y);
        r = Math.max(r, u);
        t = Math.max(t, v);
        maxW = Math.max(maxW, u - x);
        maxH = Math.max(maxH, v - y);
        if (lastIndex !== layerIndex[0]) mixed = true;
        if (at !== end || end - start !== n * (to - at)) uniform = false;
      }
      end = to;
      const j = n * 4;
      coords[j] = x;
      coords[j + 1] = y;
      coords[j + 2] = u;
      coords[j + 3] = v;
      layerIndex[n] = lastIndex;
      offsets[n] = (at - start) / 2;
      n++;
    }
    const refs = new Int32Array(PAGE * 3);
    let refsUsed = 0;
    function flushRefs() {
      if (!refsUsed) return;
      const data = refs.slice(0, refsUsed);
      reserve(data.byteLength + 224);
      cell.refs.push({ data, box: null, count: 0 });
      refsUsed = 0;
    }
    const visitor = {
      box,
      cell(name) {
        cell = identify(name);
        if (cell.defined) fail("セル名が重複しています");
        cell.defined = true;
      },
      endCell() {
        flushShapes();
        flushRefs();
        cell = null;
      },
      element(e, to) {
        if (e.tag === 12) {
          labels++;
          return;
        }
        if (!e.ref) {
          box(e.start, to, e.layer, e.type, ...bounds(e.xy));
          return;
        }
        const child = identify(e.ref);
        child.used = true;
        placements++;
        const rot = (((Math.round(e.rotation / 90) % 4) + 4) % 4) + (e.mirror ? 4 : 0);
        if (e.tag === 11) {
          reserve(496);
          cell.arrays.push(arrayBlock(e, child, rot));
          return;
        }
        if (refsUsed === refs.length) flushRefs();
        refs[refsUsed++] = child.id * 8 + rot;
        refs[refsUsed++] = e.xy[0][0];
        refs[refsUsed++] = e.xy[0][1];
      },
    };
    function finish(dbu) {
      function resolve(c, depth) {
        if (!c.defined) fail("参照先セルがありません");
        if (depth > 60) fail("セル階層が深すぎます");
        if (c.resolving) fail("循環参照のあるセルです");
        if (c.ready) return;
        c.resolving = true;
        for (const block of c.refs) {
          const { data } = block;
          for (let j = 0; j < data.length; j += 3) {
            const key = data[j],
              child = cells[key >>> 3];
            resolve(child, depth + 1);
            if (!child.box) continue;
            const transform = place(ID, key % 8, data[j + 1], data[j + 2]);
            block.box = U(block.box, rect(transform, child.box));
            block.count = plus(block.count, child.count);
          }
          if (block.box) c.box = U(c.box, block.box);
          c.count = plus(c.count, block.count);
        }
        for (const arr of c.arrays) {
          const child = arr.child;
          resolve(child, depth + 1);
          if (!child.box) continue;
          arr.base = rect(place(ID, arr.rotation, arr.x, arr.y), child.box);
          arr.box = arrayBounds(arr);
          c.box = U(c.box, arr.box);
          c.count = plus(c.count, child.count * arr.rows * arr.cols);
        }
        c.resolving = false;
        c.ready = true;
        if (c.box && c.box.some((x) => Math.abs(x * dbu) > 1e12)) fail("座標の範囲を超えています");
      }
      for (const c of cells) resolve(c, 0);
      const tops = cells.filter((c) => !c.used && c.box);
      if (!tops.length) fail("表示可能なトップセルがありません");
      return { tops, cells, layers, dbu, stored, labels, placements, usedBytes };
    }
    return { visitor, finish };
  }

  const MIN_SIZE = 1e-8;
  function pageBox(p, j) {
    const x = p.xs[j] + p.box[0],
      y = p.ys[j] + p.box[1];
    return [x, y, x + p.ws[j], y + p.hs[j]];
  }
  const offset = (p, j) => (j === p.n ? p.end : p.start + (p.stride ? j * p.stride : p.starts[j] * 2));
  function seed(c, cells) {
    if (c.pages.length) return pageBox(c.pages[0], 0);
    for (const { data } of c.refs) {
      for (let i = 0; i < data.length; i += 3) {
        const q = cells[data[i] >>> 3];
        if (q.box) return rect(place(ID, data[i] % 8, data[i + 1], data[i + 2]), seed(q, cells));
      }
    }
    const a = c.arrays.find((a) => a.box);
    return rect(place(ID, a.rotation, a.x, a.y), seed(a.child, cells));
  }

  // Difference image of projected bounding boxes. Coarse areas summarize whole
  // pages / placements. Only exact polygon data enters the analysis panel.
  function raster(window) {
    const width = 256,
      height = 160,
      pitch = width + 1;
    const z = new Float64Array(pitch * (height + 1));
    const sx = width / (window[2] - window[0]),
      sy = height / (window[3] - window[1]);
    let approximate = false;
    function add(box, mass = 1, group = false) {
      if (!touches(box, window)) return;
      if (group) approximate = true;
      const l = Math.floor((box[0] - window[0]) * sx),
        r = Math.ceil((box[2] - window[0]) * sx);
      const b = Math.floor((box[1] - window[1]) * sy),
        t = Math.ceil((box[3] - window[1]) * sy);
      const delta = mass / (Math.max(1, r - l) * Math.max(1, t - b));
      const x = Math.max(0, l),
        u = Math.min(width, r),
        y = Math.max(0, b),
        v = Math.min(height, t);
      z[y * pitch + x] += delta;
      z[y * pitch + u] -= delta;
      z[v * pitch + x] -= delta;
      z[v * pitch + u] += delta;
    }
    function finish() {
      const values = new Float32Array(width * height);
      let peak = 0;
      for (let j = 0; j < height; j++)
        for (let i = 0; i < width; i++) {
          const k = j * pitch + i;
          z[k] += (i ? z[k - 1] : 0) + (j ? z[k - pitch] : 0) - (i && j ? z[k - pitch - 1] : 0);
          const val = Math.max(0, z[k]);
          values[(height - 1 - j) * width + i] = val;
          peak = Math.max(peak, val);
        }
      return { width, height, values, peak, approximate };
    }
    return { add, finish };
  }

  function collect(index, top, area, layers, map = null, limit = G.MAX_SHAPES) {
    const selected = layers
      ? new Set(layers.map((k) => index.layers.indexOf(k)).filter((i) => i !== -1))
      : null;
    if (selected && (!selected.size || selected.size !== layers.length))
      fail("レイヤーの選択を確認してください。");
    const hits = [];
    let visits = 0,
      inspected = 0;
    const fraction = (b, r) =>
      Math.min(1, (r[2] - r[0]) / Math.max(1, b[2] - b[0])) *
      Math.min(1, (r[3] - r[1]) / Math.max(1, b[3] - b[1]));
    // Skip a whole sub-tree if it contains none of the requested layers.
    const cache = new Map();
    function relevant(q) {
      if (!selected) return true;
      if (cache.has(q)) return cache.get(q);
      let found = q.pages.some((p) => (p.ids ? p.ids.some((v) => selected.has(v)) : selected.has(p.layer)));
      if (!found) found = q.arrays.some((ar) => relevant(ar.child));
      if (!found)
        for (const { data } of q.refs) {
          for (let j = 0; j < data.length && !found; j += 3) found = relevant(index.cells[data[j] >>> 3]);
          if (found) break;
        }
      cache.set(q, found);
      return found;
    }
    function walk(c, t, path) {
      if (!c.box) return;
      const r = rect(inverse(t), area);
      if (!touches(c.box, r) || !relevant(c)) return;
      if (++visits > 150000) {
        if (map) {
          map.add(rect(t, c.box), c.count, true);
          return;
        }
        fail("配置が密集しています。範囲を狭めるかレイヤーを絞ってください。", "dense");
      }
      const here = map ? null : [...path, c.name];
      const aggregate = map && c.count * fraction(c.box, r) > 65000;
      for (const p of c.pages) {
        if (!touches(p.box, r) || (selected && !p.ids && !selected.has(p.layer))) continue;
        if (map && (aggregate || inspected > 400000) && fraction(p.box, r) > 0.06) {
          map.add(rect(t, p.box), p.n, true);
          continue;
        }
        const [x, y] = p.box;
        const left = r[0] - x,
          right = r[2] - x,
          bottom = r[1] - y,
          up = r[3] - y;
        for (let j = 0; j < p.n; j++) {
          if (p.xs[j] > right || p.ys[j] > up || p.xs[j] + p.ws[j] < left || p.ys[j] + p.hs[j] < bottom)
            continue;
          const layer = p.ids ? p.ids[j] : p.layer;
          if (selected && !selected.has(layer)) continue;
          if (map) {
            map.add(rect(t, pageBox(p, j)));
            inspected++;
          } else {
            if (hits.length >= limit) dense();
            hits.push({ at: offset(p, j), to: offset(p, j + 1), t, path: here, layer: index.layers[layer] });
          }
        }
      }
      for (const group of c.refs) {
        if (!touches(group.box, r)) continue;
        if (map && aggregate && fraction(group.box, r) > 0.1) {
          map.add(rect(t, group.box), group.count, true);
          continue;
        }
        const d = group.data;
        for (let j = 0; j < d.length; j += 3) {
          const child = index.cells[d[j] >>> 3];
          if (!child.box) continue;
          const next = place(t, d[j] % 8, d[j + 1], d[j + 2]);
          const bounds = rect(next, child.box);
          if (!touches(bounds, area)) continue;
          if (map && (aggregate || inspected > 400000) && fraction(bounds, area) > 0.15)
            map.add(bounds, child.count, true);
          else walk(child, next, here);
        }
      }
      for (const ar of c.arrays) {
        if (!touches(ar.box, r) || !relevant(ar.child)) continue;
        const range = arrayRange(ar, r);
        if (!range) continue;
        const {
          xs: [lo, hi],
          ys: [down, up],
          low,
          high,
        } = range;
        const sites = (hi - lo + 1) * (up - down + 1);
        if (map && sites > 12000) {
          map.add(rect(t, arrayBounds(ar, lo, hi, down, up)), ar.child.count * sites, true);
          continue;
        }
        for (let j = down; j <= up; j++) {
          const columns = restrict(
            ar.cols,
            ar.a,
            low.map((v, i) => v - j * ar.b[i]),
            high.map((v, i) => v - j * ar.b[i]),
          );
          if (!columns) continue;
          for (let i = columns[0]; i <= columns[1]; i++) {
            const next = place(
              t,
              ar.rotation,
              ar.x + ar.a[0] * i + ar.b[0] * j,
              ar.y + ar.a[1] * i + ar.b[1] * j,
            );
            if (map && (sites * ar.child.count > 65000 || inspected > 400000) && sites > 1)
              map.add(rect(next, ar.child.box), ar.child.count, true);
            else walk(ar.child, next, here);
          }
        }
      }
    }
    walk(top, ID, []);
    return hits;
  }

  // Read each distinct source polygon once, even if several instances were hit.
  // Neighboring offsets share a slice. No full-file arrayBuffer() call is needed.
  async function materialize(file, hits, dbu) {
    const bySource = new Map();
    for (const hit of hits) {
      if (!bySource.has(hit.at)) bySource.set(hit.at, []);
      bySource.get(hit.at).push(hit);
    }
    const keys = [...bySource.keys()].sort((a, b) => a - b);
    let points = 0,
      bytes = 0,
      reads = 0;
    const shapes = [];
    for (let i = 0; i < keys.length; ) {
      const from = keys[i];
      let to = bySource.get(from)[0].to,
        j = i + 1;
      while (j < keys.length && keys[j] - to < 16384 && keys[j] - from < 2 ** 20) {
        to = bySource.get(keys[j])[0].to;
        j++;
      }
      const data = await file.slice(from, to).arrayBuffer();
      if (data.byteLength !== to - from) fail("ファイルを再読込できません。元のGDSを開き直してください。");
      bytes += data.byteLength;
      reads++;
      for (; i < j; i++) {
        const e = G.elementAt(data, keys[i] - from);
        const instances = bySource.get(keys[i]);
        if (e.layer + "/" + e.type !== instances[0].layer)
          fail("ファイルが変わりました。GDSを再度開いてください。");
        points += instances.length * e.xy.length;
        if (points > G.MAX_POINTS)
          fail("範囲内の頂点数が 80,000 点を超えます。範囲を狭めてください。", "dense");
        for (const h of instances) {
          const xy = e.xy.map(([x, y]) => point(h.t, x, y).map((v) => round(v * dbu)));
          shapes.push({ layer: h.layer, path: h.path, cell: h.path.at(-1), rect: G.isRect(xy), points: xy });
        }
      }
    }
    return { shapes, stats: { reads, bytes, points, unique: keys.length } };
  }

  async function open(file, progress = () => {}, chunkSize = CHUNK) {
    if (!file?.size) fail("空のファイルです");
    if (chunkSize < 65536 || !Number.isSafeInteger(chunkSize)) fail("読み込み単位が不正です");
    const builder = buildIndex();
    const scan = G.scanner(builder.visitor, true);
    const crypto = globalThis.crypto?.subtle;
    const hashes = [];
    let base = 0;
    for (let start = 0; start < file.size; start += chunkSize) {
      const end = Math.min(start + chunkSize, file.size);
      const data = await file.slice(base, end).arrayBuffer();
      if (data.byteLength !== end - base) fail("GDS の読み込みが中断されました");
      // File identity for saved inspections. Hash fixed-size slices in sequence,
      // excluding bytes reread at a record boundary. This is NOT file SHA-256.
      const hash = crypto?.digest("SHA-256", new Uint8Array(data, start - base, end - start));
      if (!scan.done) base += scan.feed(data, base);
      if (scan.done) base = end;
      if (hash) hashes.push(new Uint8Array(await hash));
      progress(end, file.size);
    }
    const index = builder.finish(scan.finish());
    let fingerprint = null;
    if (hashes.length) {
      const bytes = new Uint8Array(hashes.length * 32);
      hashes.forEach((h, i) => bytes.set(h, 32 * i));
      const digest = hashes.length === 1 ? hashes[0] : new Uint8Array(await crypto.digest("SHA-256", bytes));
      fingerprint =
        (hashes.length === 1 ? "sha256:" : "sha256-chunks-" + chunkSize + ":") +
        Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
    }
    const nm = (b) => b.map((x) => round(x * index.dbu));
    const tops = index.tops.map((c) => ({
      name: c.name,
      box: nm(c.box),
      count: c.count,
      seed: nm(seed(c, index.cells)),
    }));
    const meta = {
      tops,
      layers: index.layers,
      dbu: round(index.dbu),
      cells: index.cells.length,
      stored: index.stored,
      labels: index.labels,
      placements: index.placements,
      bytes: file.size,
      indexBytes: index.usedBytes,
      name: file.name || "layout.gds",
      fingerprint,
    };
    function select(args) {
      const top = index.tops.find((c) => c.name === args.top);
      if (!top) fail("トップセルを選択してください。");
      const b = args.box;
      if (
        !Array.isArray(b) ||
        b.length !== 4 ||
        !b.every((q) => Number.isFinite(q) && Math.abs(q) <= 1e13) ||
        b[2] - b[0] < MIN_SIZE ||
        b[3] - b[1] < MIN_SIZE
      )
        fail("範囲の座標と幅・高さを確認してください。");
      // Inclusive bounds, allowing for the 8-place nm rounding used on export.
      const area = b.map((v, i) => (v + (i < 2 ? -1 : 1) * 0.000000006) / index.dbu);
      return { top, area };
    }
    function preview(args) {
      const { top, area } = select(args),
        map = raster(area);
      collect(index, top, area, null, map);
      return map.finish();
    }
    function probe(args) {
      const { top, area } = select(args);
      try {
        const count = collect(index, top, area, args.layers).length;
        return { count, dense: false };
      } catch (e) {
        if (e.code !== "dense") throw e;
        return { count: null, dense: true };
      }
    }
    async function extract(args) {
      const { top, area } = select(args);
      const hits = collect(index, top, area, args.layers);
      if (!hits.length) fail("範囲内に図形がありません。範囲またはレイヤーを変更してください。", "empty");
      const { shapes, stats } = await materialize(file, hits, index.dbu);
      const region = {
        box_nm: args.box,
        layers: args.layers ?? null,
        full_box_nm: nm(top.box),
        expanded: top.count,
        bytes: file.size,
        partial: shapes.length !== top.count,
      };
      return {
        shapes,
        stats,
        region,
        top: top.name,
        dbu: meta.dbu,
        name: meta.name,
        profile: null,
        digest: fingerprint?.startsWith("sha256:") ? fingerprint.slice(7) : null,
        fingerprint,
        reader: "GDSII / 範囲抽出",
      };
    }
    return { meta, probe, preview, extract };
  }
  return { open, CHUNK };
})();
if (typeof module !== "undefined") module.exports = SpatialGDS;
