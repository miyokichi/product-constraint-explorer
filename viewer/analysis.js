// Rectangular L1 process model. Length in nm, resistance in Ω, capacitance in fF.
"use strict";
const Analysis = (() => {
  const ROLES = ["M1", "V1", "M2"];
  const EPS0 = 8.8541878128e-6; // fF / nm
  const EDGE = ["左", "下", "右", "上"];
  const clean = (x) => +x.toFixed(8);
  const sub = (a, b) => clean(a - b);
  const center = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  const size = (b) => [sub(b[2], b[0]), sub(b[3], b[1])];
  const resize = (b, ds) => b.map((x, i) => clean(x + ((i < 2 ? -1 : 1) * ds[i % 2]) / 2));
  const move = (b, d) => b.map((x, i) => x + d[i % 2]);
  const interval = (low, typ, high) => ({ low, typ, high });

  function bbox(points) {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of points) {
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    }
    return box;
  }

  // Lengths of the two connected line segments through a user-selected point.
  // The half-open edge test avoids double counting vertices. No process model is
  // inferred from a chord. A point on a boundary is deliberately not measured.
  function sectionAt(points, point) {
    if (!point) return null;
    const [x, y] = point;
    if (
      points.some(([a, b], i) => {
        const [c, d] = points[(i + 1) % points.length];
        return (
          Math.abs((x - a) * (d - b) - (y - b) * (c - a)) < 1e-7 &&
          x >= Math.min(a, c) &&
          x <= Math.max(a, c) &&
          y >= Math.min(b, d) &&
          y <= Math.max(b, d)
        );
      })
    )
      return null;
    const axes = [0, 1].map((i) => {
      const j = 1 - i,
        crossings = [];
      for (let k = 0; k < points.length; k++) {
        const a = points[k],
          b = points[(k + 1) % points.length];
        if (a[j] > point[j] !== b[j] > point[j])
          crossings.push(a[i] + ((point[j] - a[j]) * (b[i] - a[i])) / (b[j] - a[j]));
      }
      crossings.sort((a, b) => a - b);
      for (let k = 1; k < crossings.length; k += 2) {
        const start = crossings[k - 1],
          end = crossings[k];
        if (start < point[i] && point[i] < end) return { start, end, length: sub(end, start) };
      }
      return null;
    });
    return axes.every(Boolean) ? axes : null;
  }

  function validateProfile(p) {
    if (!p || p.version !== "L1-2.0" || typeof p.source !== "string" || !p.source.trim())
      throw Error("工程設定の version または source が不正です");
    const assigned = new Set();
    const pairKeys = ["M1/V1", "M2/V1", "M1/M2"];
    function only(record, fields) {
      if (
        !record ||
        typeof record !== "object" ||
        Array.isArray(record) ||
        Object.keys(record).some((key) => !fields.includes(key))
      )
        throw Error("未対応の工程設定項目です");
    }
    only(p, ["version", "source", "layers", "pairs"]);
    only(p.layers, ROLES);
    only(p.pairs, pairKeys);
    function validate(record, keys, isLayer = false) {
      only(record, isLayer ? ["layer", ...keys] : keys);
      for (const k of keys) {
        const v = record?.[k];
        const positive = ["rho", "thickness", "epsilon", "gap", "maxR"].includes(k);
        if (!Number.isFinite(v) || Math.abs(v) > 1e8 || (k !== "bias" && v < 0) || (positive && v === 0))
          throw Error(k + " の値または単位を確認してください");
      }
    }
    for (const role of ROLES) {
      const item = p.layers?.[role];
      if (item?.layer !== null) {
        if (
          typeof item?.layer !== "string" ||
          !/^\d{1,5}\/\d{1,5}$/.test(item.layer) ||
          assigned.has(item.layer)
        )
          throw Error("GDSレイヤーの割り当てが不正または重複しています");
        assigned.add(item.layer);
      }
      validate(
        item,
        [
          "bias",
          "cd",
          "rho",
          "thickness",
          "thicknessTol",
          "gdrWidth",
          "minWidth",
          "gdrSpace",
          "minSpace",
          "maxR",
          role === "V1" ? "contact" : "epsilon",
        ],
        true,
      );
      if (item.thicknessTol >= item.thickness)
        throw Error(role + " 膜厚・高さの最小値は正の数にしてください");
    }
    for (const name of pairKeys) {
      const item = p.pairs?.[name];
      validate(item, [
        "overlayX",
        "overlayY",
        ...(name === "M1/M2" ? ["gap", "gapTol", "epsilon"] : ["minArea", "enclosure"]),
      ]);
      if (name === "M1/M2" && item.gapTol >= item.gap) throw Error("絶縁膜厚の最小値は正の数にしてください");
    }
    return p;
  }

  function roleOf(profile, layer) {
    return ROLES.find((r) => profile?.layers[r].layer === layer) || null;
  }

  // Stable ordering across both readers, independent of the layer table order.
  function prepare(raw, profile) {
    if (profile) validateProfile(profile);
    const items = raw.map((s) => ({ ...s, box: bbox(s.points), role: roleOf(profile, s.layer) }));
    items.sort((a, b) => {
      const ca = center(a.box),
        cb = center(b.box);
      return (
        a.layer.localeCompare(b.layer, "en", { numeric: true }) ||
        (a.role === "M2" ? ca[0] - cb[0] || ca[1] - cb[1] : ca[1] - cb[1] || ca[0] - cb[0])
      );
    });
    const counts = new Map();
    return items.map((s, i) => {
      const n = (counts.get(s.layer) || 0) + 1;
      counts.set(s.layer, n);
      return { ...s, index: i, id: (s.role || s.layer) + "-" + String(n).padStart(2, "0") };
    });
  }

  function rule(label, value, limit, unit = "nm", lower = true, stage = "加工後") {
    const margin = value == null ? null : (value - limit) * (lower ? 1 : -1);
    const exact = margin != null && Math.abs(margin) < 1e-10 ? 0 : margin;
    return {
      label,
      stage,
      value,
      unit,
      limit,
      op: lower ? "≥" : "≤",
      margin: exact,
      state: exact == null ? "UNKNOWN" : exact < 0 ? "FAIL" : "PASS",
    };
  }

  function single(shape, profile) {
    const { box, role, rect } = shape;
    const dims = size(box);
    const via = role === "V1";
    const axis = dims[0] < dims[1] ? 0 : 1;
    const model = role ? profile.layers[role] : null;
    const result = { shape, model, axis, via, dims, rules: [], reason: null };
    if (!rect || !model) {
      result.reason = !rect
        ? "矩形以外の図形です。加工後の形状と抵抗はモデルの対象外です。"
        : "工程条件が未設定です。レイヤーを割り当てると試算できます。";
      return result;
    }
    const designWidth = dims[axis];
    result.rules.push(
      rule(via ? "設計Via寸法" : "設計配線幅", designWidth, model.gdrWidth, "nm", true, "GDR"),
    );
    function corner(delta) {
      const ds = dims.map((_, i) => (via || i === axis ? delta : 0));
      return resize(box, ds);
    }
    const boxes = interval(corner(model.bias - model.cd), corner(model.bias), corner(model.bias + model.cd));
    const widths = interval(size(boxes.low)[axis], size(boxes.typ)[axis], size(boxes.high)[axis]);
    result.width = widths;
    result.rules.push(rule(via ? "最小Via寸法" : "最小配線幅", widths.low, model.minWidth));
    if (widths.low <= 0) {
      result.reason = "最小寸法が 0 nm 以下です。断線・消失の可能性があります。";
      return result;
    }
    result.boxes = boxes;
    if (!via && widths.high >= dims[1 - axis]) {
      result.reason = "最大幅が長さ以上です。均一な直線配線として抵抗を評価できません。";
      return result;
    }
    const t = model.thickness,
      dt = model.thicknessTol;
    result.thickness = interval(t - dt, t, t + dt);
    function resistance(b, z) {
      const d = size(b);
      return via
        ? (model.rho * z) / (d[0] * d[1]) + model.contact
        : (model.rho * d[1 - axis]) / (d[axis] * z);
    }
    result.resistance = interval(
      resistance(boxes.high, via ? t - dt : t + dt),
      resistance(boxes.typ, t),
      resistance(boxes.low, via ? t + dt : t - dt),
    );
    result.rules.push(
      rule(via ? "最大Via抵抗" : "最大配線抵抗", result.resistance.high, model.maxR, "Ω", false),
    );
    return result;
  }

  // Projections of closed rectangles at a specified corner. Distances are in XY.
  function geometry(a, b) {
    const signed = [0, 1].map((i) => sub(Math.min(a[i + 2], b[i + 2]), Math.max(a[i], b[i])));
    const overlap = signed.map((v) => Math.max(0, v));
    return {
      overlap,
      area: overlap[0] * overlap[1],
      distance: Math.hypot(...signed.map((v) => Math.min(0, v))),
      edges: [sub(b[0], a[0]), sub(b[1], a[1]), sub(a[2], b[2]), sub(a[3], b[3])],
    };
  }

  // Overlay is defined as the allowed displacement of B relative to A, per axis.
  // Moving away in both axes gives the smallest overlap, moving closer the largest.
  function extremes(A, B, ov) {
    const ac = center(A.typ),
      bc = center(B.typ);
    const far = ov.map((v, i) => (bc[i] < ac[i] ? -v : v));
    const near = ov.map((v, i) => Math.sign(ac[i] - bc[i]) * Math.min(v, Math.abs(ac[i] - bc[i])));
    const smallest = geometry(A.low, move(B.low, far));
    const largest = geometry(A.high, move(B.high, near));
    const nominal = geometry(A.typ, B.typ);
    const edges = geometry(A.low, B.high).edges.map((v, i) => sub(v, ov[i % 2]));
    const enclosure = Math.min(...edges);
    const limiting = edges.indexOf(enclosure);
    const displacement = [...far];
    displacement[limiting % 2] = limiting < 2 ? -ov[limiting] : ov[limiting % 2];
    return {
      area: interval(smallest.area, nominal.area, largest.area),
      distance: interval(largest.distance, nominal.distance, smallest.distance),
      overlap: [0, 1].map((i) => interval(smallest.overlap[i], nominal.overlap[i], largest.overlap[i])),
      enclosure: interval(
        enclosure,
        Math.min(...nominal.edges),
        Math.min(...geometry(A.high, move(B.low, near)).edges),
      ),
      edges,
      limiting,
      displacement,
      worstEnclosure: [A.low, move(B.high, displacement)],
      worstArea: [A.low, move(B.low, far)],
      nearest: [A.high, move(B.high, near)],
    };
  }

  function covered(scope, box, layer) {
    if (!scope?.partial) return true;
    return (
      !!layer &&
      (!scope.layers || scope.layers.includes(layer)) &&
      box.every((x, i) => (i < 2 ? scope.box_nm[i] <= x : scope.box_nm[i] >= x))
    );
  }
  function pair(first, second, profile, others = [], scope = null) {
    // For enclosure the metal is always A, independent of click order.
    let a = first,
      b = second;
    if (a.via && !b.via) [a, b] = [b, a];
    const same = a.shape.layer === b.shape.layer;
    const via = b.via && !same;
    const design = geometry(a.shape.box, b.shape.box);
    const result = { a, b, same, via, design, rules: [], reason: null };
    if (!a.shape.rect || !b.shape.rect) {
      result.design = null;
      result.reason = "少なくとも一方が矩形ではありません。外接枠で重なりや間隔を推定しません。";
      return result;
    }
    // A process corner that collapses a wire leaves the drawn GDR intact.
    if (same && a.model)
      result.rules.push(rule("設計間隔", design.distance, a.model.gdrSpace, "nm", true, "GDR"));
    if (!a.model || !b.model || !a.boxes || !b.boxes) {
      result.reason = a.reason || b.reason || "加工後形状を確定できません。";
      return result;
    }
    const key = same ? null : via ? a.shape.role + "/V1" : "M1/M2";
    const model = key ? profile.pairs[key] : { overlayX: 0, overlayY: 0 };
    const range = extremes(a.boxes, b.boxes, [model.overlayX, model.overlayY]);
    Object.assign(result, { key, model, range });
    if (via) {
      result.rules.push(rule("最小Via包囲量", range.enclosure.low, model.enclosure));
      result.rules.push(rule("最小重なり面積", range.area.low, model.minArea, "nm²"));
    } else if (same) {
      result.rules.push(rule("最小間隔", range.distance.low, a.model.minSpace));
      if (!a.via && !a.reason && !b.reason && a.axis === b.axis && range.distance.low > 0) {
        const length = design.overlap[1 - a.axis];
        if (length > 0) {
          const k = EPS0 * a.model.epsilon * length;
          const t = a.thickness;
          result.capacitance = interval(
            (k * t.low) / range.distance.high,
            (k * t.typ) / range.distance.typ,
            (k * t.high) / range.distance.low,
          );
          result.parallelLength = length;
        }
      }
    } else {
      const bridge = others.some(
        (s) =>
          s.role === "V1" && geometry(s.box, a.shape.box).area > 0 && geometry(s.box, b.shape.box).area > 0,
      );
      if (bridge) result.capReason = "両導体に重なるViaがあります。導体間容量は接続関係の確認が必要です。";
      else if (
        !covered(scope, a.shape.box, profile.layers.V1.layer) &&
        !covered(scope, b.shape.box, profile.layers.V1.layer)
      )
        result.capReason =
          "抽出範囲外に両導体をつなぐ Via がある可能性があります。Via 層と配線全体を含めてください。";
      else if (range.area.high > 0) {
        const k = EPS0 * model.epsilon;
        result.capacitance = interval(
          (k * range.area.low) / (model.gap + model.gapTol),
          (k * range.area.typ) / model.gap,
          (k * range.area.high) / (model.gap - model.gapTol),
        );
      } else result.capReason = "投影面の重なりがありません。フリンジ容量は対象外です。";
    }
    return result;
  }

  // Local necessary bounds for a common change to the target widths of parallel
  // wires at fixed centers. Unrelated GDR/other wires are deliberately excluded.
  function widthWindow(relation, singles) {
    if (!relation?.via || !relation.range || !relation.a.resistance || relation.design.area <= 0) return null;
    const { a, b, range, model } = relation;
    const { axis, dims, shape } = a;
    const parallel = singles.filter(
      (s) =>
        s !== a &&
        s.shape.layer === shape.layer &&
        s.resistance &&
        s.axis === axis &&
        geometry(shape.box, s.shape.box).overlap[1 - axis] > 0,
    );
    if (!parallel.length) return null;
    const fixed = [];
    const z = 1 - axis;
    if (Math.min(range.edges[z], range.edges[z + 2]) < model.enclosure)
      fixed.push("配線の長手端の包囲量不足");
    const small = size(b.boxes.low);
    if (small[0] * small[1] < model.minArea) fixed.push("Via 最小面積が要求未満");
    const boundVia = 2 * (model.enclosure - Math.min(range.edges[axis], range.edges[axis + 2]));
    const boundR = (a.model.rho * dims[1 - axis]) / (a.thickness.low * a.model.maxR) - a.width.low;
    const boundWidth = a.model.minWidth - a.width.low;
    const nearby = parallel
      .map((s) => {
        const distance = Math.abs(center(shape.box)[axis] - center(s.shape.box)[axis]);
        return { id: s.shape.id, upper: distance - (s.width.high + a.width.high) / 2 - a.model.minSpace };
      })
      .sort((x, y) => x.upper - y.upper);
    const neighbor = nearby[0];
    const lower = Math.max(boundVia, boundR, boundWidth);
    const upper = neighbor.upper;
    // Model validity changes for very large width shifts. Never declare a
    // numeric window outside the current conductor orientation.
    const wires = [a, ...parallel];
    const minValid = Math.max(...wires.map((s) => -s.width.low));
    const maxValid = Math.min(...wires.map((s) => s.dims[z] - s.width.high));
    const conflict = lower > upper + 1e-9 || fixed.length > 0;
    return {
      boundVia,
      boundR,
      boundWidth,
      lower,
      upper,
      neighbor,
      fixed,
      conflict,
      insideModel: lower > minValid && upper < maxValid,
    };
  }

  function scan(shapes, profile, scope = null) {
    const singles = shapes.map((s) => single(s, profile));
    const issues = [];
    let total = 0,
      unknown = 0;
    const count = (obj, indices) => {
      for (const check of obj.rules) {
        total++;
        if (check.state !== "PASS") issues.push({ ...check, indices });
      }
      if (obj.reason) {
        unknown++;
        issues.push({ label: obj.reason, stage: "未評価", state: "UNKNOWN", indices });
      }
    };
    singles.forEach((s, i) => count(s, [i]));
    const mapped = singles.filter((s) => s.model);
    const byRole = new Map(ROLES.map((role) => [role, mapped.filter((s) => s.shape.role === role)]));
    // Sweep over the union of the drawn and maximum processed boxes. A gap
    // larger than both limits on just one axis proves both spacing checks pass.
    // Only nearby pairs require a Euclidean distance. Do not build a pair graph.
    let omitted = 0;
    const maxStoredSpacing = 20000;
    let savedSpacing = 0;
    function checkSpacing(a, b, limit, stage, i, j) {
      if (!limit) return;
      const dx = Math.max(0, a[0] - b[2], b[0] - a[2]),
        dy = Math.max(0, a[1] - b[3], b[1] - a[3]);
      if (dx >= limit + 1e-8 || dy >= limit + 1e-8) return;
      const distance = dx || dy ? Math.hypot(clean(dx), clean(dy)) : 0;
      if (distance >= limit || Math.abs(distance - limit) < 1e-10) return;
      if (savedSpacing >= maxStoredSpacing) {
        omitted++;
        return;
      }
      const label = stage === "GDR" ? "設計間隔" : "最小間隔";
      issues.push({ ...rule(label, distance, limit, "nm", true, stage), indices: i < j ? [i, j] : [j, i] });
      savedSpacing++;
    }
    for (const members of byRole.values()) {
      const items = [];
      let processed = 0;
      for (const s of members) {
        if (!s.shape.rect) continue;
        const box = s.shape.box,
          high = s.boxes?.high;
        if (high) processed++;
        const bound = high ? box.map((v, i) => (i < 2 ? Math.min(v, high[i]) : Math.max(v, high[i]))) : box;
        items.push({ index: s.shape.index, box, high, bound });
      }
      const n = items.length;
      if (n < 2) continue;
      total += (n * (n - 1) + processed * (processed - 1)) / 2;
      const { gdrSpace, minSpace } = members[0].model;
      const distance = Math.max(gdrSpace, minSpace) + 1e-8;
      const span = [0, 1].map((k) => {
        let min = Infinity,
          max = -Infinity,
          sum = 0;
        for (const { bound: b } of items) {
          min = Math.min(min, b[k]);
          max = Math.max(max, b[k + 2]);
          sum += b[k + 2] - b[k] + distance;
        }
        return sum / (max - min + distance);
      });
      const axis = span[0] <= span[1] ? 0 : 1,
        other = 1 - axis;
      items.sort((a, b) => a.bound[axis] - b.bound[axis]);
      for (let i = 0; i < n - 1; i++) {
        const a = items[i];
        for (let j = i + 1; j < n; j++) {
          const b = items[j];
          if (b.bound[axis] - a.bound[axis + 2] > distance) break;
          if (
            b.bound[other] - a.bound[other + 2] > distance ||
            a.bound[other] - b.bound[other + 2] > distance
          )
            continue;
          checkSpacing(a.box, b.box, gdrSpace, "GDR", a.index, b.index);
          if (a.high && b.high) checkSpacing(a.high, b.high, minSpace, "加工後", a.index, b.index);
        }
      }
    }

    for (const via of byRole.get("V1")) {
      for (const role of ["M1", "M2"]) {
        const layer = profile.layers[role].layer;
        if (!layer) continue;
        const v = via.shape.box;
        const candidates = [];
        for (const s of byRole.get(role)) {
          const b = s.shape.box;
          if (b[0] < v[2] && b[1] < v[3] && b[2] > v[0] && b[3] > v[1]) candidates.push(s);
          if (candidates.length === 2) break;
        }
        if (candidates.length !== 1) {
          const missing =
            scope?.partial && !covered(scope, v, layer) ? " との接続は範囲外を含め要確認" : " の接続先なし";
          issues.push({
            label: role + (candidates.length ? " の接続先が複数" : missing),
            stage: "接続確認",
            state: "UNKNOWN",
            indices: [via.shape.index],
          });
          unknown++;
        } else {
          const conductor = candidates[0];
          count(pair(conductor, via, profile), [conductor.shape.index, via.shape.index]);
        }
      }
    }
    issues.sort((a, b) => Number(a.state === "UNKNOWN") - Number(b.state === "UNKNOWN"));
    return { singles, issues, total, unknown, omitted };
  }

  return {
    ROLES,
    EDGE,
    EPS0,
    bbox,
    center,
    size,
    sectionAt,
    geometry,
    extremes,
    validateProfile,
    prepare,
    single,
    pair,
    widthWindow,
    scan,
    roleOf,
  };
})();
if (typeof module !== "undefined") module.exports = Analysis;
