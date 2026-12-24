// Small offline GDSII import. KLayout is the reference reader and the fallback for other records.
"use strict";
const GdsReader = (() => {
  const MAX_BYTES = 8 * 1024 * 1024,
    MAX_POINTS = 80000,
    MAX_SHAPES = 4000;
  const fail = (reason) => {
    throw new Error(reason);
  };
  const needKLayout = (reason) => fail(reason + "。build_viewer.py で KLayout から読み込んでください。");
  const close = (a, b) => Math.abs(a - b) < 1e-7;
  const round = (n) => +n.toFixed(8);
  function isRect(p) {
    return (
      p.length === 4 &&
      p.every(([x, y], i) => {
        const [u, v] = p[(i + 1) % 4];
        return (x === u) !== (y === v);
      }) &&
      p[0][0] !== p[2][0] &&
      p[0][1] !== p[2][1]
    );
  }

  function pathPolygon(e) {
    if (e.xy.length !== 2 || ![0, 2, 4].includes(e.pathType) || !(e.width > 0))
      needKLayout("2点の直線以外の PATH です");
    const [[x, y], [u, v]] = e.xy;
    if ((x === u) === (y === v)) needKLayout("水平・垂直の PATH のみ対応しています");
    // Match KLayout's integer polygon conversion, including odd-width paths.
    const r = Math.ceil(e.width / 2);
    const squareEnd = e.pathType === 2 ? Math.floor(e.width / 2) : 0;
    const start = e.pathType === 4 ? e.begin : squareEnd;
    const end = e.pathType === 4 ? e.end : squareEnd;
    const dx = Math.sign(u - x),
      dy = Math.sign(v - y);
    const a = x - start * dx,
      b = y - start * dy,
      c = u + end * dx,
      d = v + end * dy;
    if ((c - a) * dx + (d - b) * dy <= 0) fail("長さが不正な PATH です");
    return [
      [a - dy * r, b + dx * r],
      [a + dy * r, b - dx * r],
      [c + dy * r, d - dx * r],
      [c - dy * r, d + dx * r],
    ];
  }

  function read(bytes, name = "layout.gds") {
    const data = new DataView(bytes);
    if (data.byteLength > MAX_BYTES) fail("8 MiB 以下のGDSを選択してください");
    if (data.byteLength < 6 || data.getUint16(0) !== 6 || data.getUint8(2) !== 0)
      fail("GDSII ヘッダーを確認できません");
    const strings = new TextDecoder("ascii");
    const cells = new Map(),
      used = new Set();
    let cell = null,
      e = null,
      dbu = 0,
      end = false,
      encodedPoints = 0;
    let off = 0;
    while (off < data.byteLength) {
      if (off + 4 > data.byteLength) fail("レコードが途中で切れています");
      const n = data.getUint16(off),
        tag = data.getUint8(off + 2),
        p = off + 4;
      if (n < 4 || n % 2 || off + n > data.byteLength) fail("GDS レコード長が不正です");
      function requireBytes(length) {
        if (n - 4 !== length) fail("GDS レコードのデータ長が不正です");
      }
      function text() {
        return strings.decode(new Uint8Array(bytes, p, n - 4)).replace(/\0+$/, "");
      }
      function real8(q) {
        const exp = data.getUint8(q);
        let m = 0;
        for (let i = 1; i <= 7; i++) m = 256 * m + data.getUint8(q + i);
        return (exp & 128 ? -1 : 1) * m * 2 ** (-56 + 4 * ((exp & 127) - 64));
      }
      if (tag === 3) {
        requireBytes(16);
        dbu = real8(p + 8) * 1e9;
        if (!(round(dbu) > 0 && dbu <= 1e6)) fail("DBU が不正です");
      } else if (tag === 4) {
        if (e || cell) fail("未完了のセルがあります");
        end = true;
        break;
      } else if (tag === 5) {
        if (cell || e) fail("不正なセル境界です");
        cell = { name: null, items: [] };
      } else if (tag === 6) {
        if (!cell || cell.name || !text() || cells.has(text())) fail("セル名が不正または重複しています");
        cell.name = text();
        cells.set(cell.name, cell);
      } else if (tag === 7) {
        if (!cell?.name || e) fail("未完了の図形があります");
        cell = null;
      } else if ([8, 9, 10, 11, 12, 45].includes(tag)) {
        if (!cell?.name || e) fail("要素の開始位置が不正です");
        e = { tag, xy: [], rotation: 0, mirror: false, mag: 1, pathType: 0, begin: 0, end: 0 };
      } else if (tag === 17) {
        if (!e) fail("不正な ENDEL です");
        if (e.tag === 10 || e.tag === 11) {
          if (!e.ref || e.xy.length !== (e.tag === 10 ? 1 : 3)) fail("セル参照の座標が不正です");
          if (e.tag === 11 && !(e.cols > 0 && e.rows > 0)) fail("アレイの行列数が不正です");
          if (!close(e.rotation / 90, Math.round(e.rotation / 90)) || e.mag !== 1)
            needKLayout("直交回転以外のセルまたは倍率付きセルです");
          used.add(e.ref);
        } else if (e.tag !== 12) {
          if (e.layer == null || e.type == null) fail("レイヤー番号またはデータタイプがありません");
          if (e.tag === 9) e.xy = pathPolygon(e);
          else {
            const a = e.xy[0],
              b = e.xy.at(-1);
            if (e.xy.length < 4 || a[0] !== b[0] || a[1] !== b[1]) fail("閉じていない境界です");
            e.xy.pop();
          }
        }
        cell.items.push(e);
        e = null;
      } else if (e) {
        switch (tag) {
          case 13:
            requireBytes(2);
            e.layer = data.getUint16(p);
            break;
          case 14:
          case 46:
            requireBytes(2);
            e.type = data.getUint16(p);
            break;
          case 15:
            requireBytes(4);
            e.width = data.getInt32(p);
            break;
          case 16:
            if ((n - 4) % 8 || e.xy.length) fail("XY レコードが不正です");
            encodedPoints += (n - 4) / 8;
            if (encodedPoints > MAX_POINTS + MAX_SHAPES) fail("頂点数が上限を超えています");
            for (let k = p; k < off + n; k += 8) e.xy.push([data.getInt32(k), data.getInt32(k + 4)]);
            break;
          case 18:
            e.ref = text();
            break;
          case 19:
            requireBytes(4);
            e.cols = data.getInt16(p);
            e.rows = data.getInt16(p + 2);
            break;
          case 26:
            requireBytes(2);
            if (data.getUint16(p) & 6 && e.tag !== 12) needKLayout("絶対角度または絶対倍率指定です");
            e.mirror = !!(data.getUint16(p) & 0x8000);
            break;
          case 27:
            requireBytes(8);
            e.mag = real8(p);
            break;
          case 28:
            requireBytes(8);
            e.rotation = real8(p);
            break;
          case 33:
            requireBytes(2);
            e.pathType = data.getInt16(p);
            break;
          case 48:
            requireBytes(4);
            e.begin = data.getInt32(p);
            break;
          case 49:
            requireBytes(4);
            e.end = data.getInt32(p);
            break;
        }
      } else if (![0, 1, 2, 31, 32, 34, 35, 36, 54, 55, 56, 57, 58, 59, 60].includes(tag)) {
        needKLayout("未対応の GDS レコードです (0x" + tag.toString(16) + ")");
      }
      off += n;
    }
    if (!end || !dbu) fail("GDS の単位または終端が見つかりません");
    for (const ref of used) if (!cells.has(ref)) fail("未定義の参照セルがあります");
    const tops = [...cells.keys()].filter((key) => !used.has(key));
    if (tops.length !== 1) needKLayout("トップセルを1つに特定できません");
    const shapes = [];
    let vertices = 0,
      instances = 0,
      labels = 0;
    const visited = new Set();
    function visit(key, transform, path) {
      if (path.includes(key)) fail("循環参照のあるセルです");
      if (++instances > 16000 || path.length > 60) fail("階層展開の上限を超えています");
      visited.add(key);
      const here = [...path, key];
      for (const item of cells.get(key).items) {
        if (item.ref) {
          const [origin, across, up] = item.xy;
          const cols = item.cols || 1,
            rows = item.rows || 1;
          if (cols * rows > 16000 - instances) fail("アレイ展開の上限を超えています");
          const rot = ((Math.round(item.rotation / 90) % 4) + 4) % 4;
          const c = [1, 0, -1, 0][rot],
            s = [0, 1, 0, -1][rot];
          for (let j = 0; j < rows; j++)
            for (let i = 0; i < cols; i++) {
              const [ox, oy] = origin.map(
                (x, k) => x + (i ? ((across[k] - x) * i) / cols : 0) + (j ? ((up[k] - x) * j) / rows : 0),
              );
              if (!close(ox, Math.round(ox)) || !close(oy, Math.round(oy)))
                needKLayout("データベース単位より細かいアレイです");
              visit(
                item.ref,
                ([x, y]) => {
                  if (item.mirror) y = -y;
                  return transform([ox + c * x - s * y, oy + s * x + c * y]);
                },
                here,
              );
            }
          continue;
        }
        if (shapes.length + labels >= MAX_SHAPES) fail("表示上限は 4,000 要素です");
        if (item.tag === 12) {
          labels++;
          continue;
        }
        vertices += item.xy.length;
        if (vertices > MAX_POINTS) fail("頂点数の上限は 80,000 点です");
        const points = item.xy.map((xy) => transform(xy).map((x) => round(x * dbu)));
        if (points.some((pt) => pt.some((x) => Math.abs(x) > 1e12))) fail("座標の範囲を超えています");
        const twiceArea = points.reduce((v, [x, y], i) => {
          const b = points[(i + 1) % points.length];
          return v + (x - points[0][0]) * (b[1] - points[0][1]) - (y - points[0][1]) * (b[0] - points[0][0]);
        }, 0);
        if (!twiceArea) fail("面積のない図形があります");
        shapes.push({
          layer: item.layer + "/" + item.type,
          rect: isRect(points),
          points,
          cell: key,
          path: here,
        });
      }
    }
    visit(tops[0], (x) => x, []);
    if (visited.size !== cells.size) fail("到達できないセルがあります");
    if (!shapes.length) fail("表示可能な図形がありません");
    return { name, top: tops[0], dbu: round(dbu), shapes, labels, reader: "GDSII", profile: null };
  }
  return { read, MAX_BYTES };
})();
if (typeof module !== "undefined") module.exports = GdsReader;
