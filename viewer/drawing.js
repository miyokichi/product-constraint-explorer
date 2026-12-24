// SVG layout coordinates stay in nm. Text, picking tolerances and controls use CSS pixels.
"use strict";
const Drawing = (() => {
  const colors = { M1: "#41c9ed", V1: "#ffc355", M2: "#b192ff" };
  const others = ["#5f9dff", "#e696b8", "#77d9ba", "#ff987a", "#9b9eff", "#dfcb84", "#4ed5dd"];
  const scaleSteps = [1, 2, 5, 10];
  function step(approx) {
    const n = 10 ** Math.floor(Math.log10(approx));
    return scaleSteps.find((x) => x * n >= approx - 1e-8) * n || 10 * n;
  }
  function boxPoints([l, b, r, t]) {
    return [
      [l, b],
      [r, b],
      [r, t],
      [l, t],
    ];
  }
  function rectAttr([l, b, r, t]) {
    return `x="${l}" y="${b}" width="${Math.max(0, r - l)}" height="${Math.max(0, t - b)}"`;
  }
  function inside(p, polygon) {
    const [x, y] = p;
    let hit = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [a, b] = polygon[i],
        [c, d] = polygon[j];
      if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) hit = !hit;
    }
    return hit;
  }

  function create(svg, notify) {
    const scene = document.getElementById("scene"),
      ctx = scene.getContext("2d");
    let W = 1,
      H = 1,
      scale = 1,
      base = 1,
      mid = [0, 0],
      all = null;
    let drawn = [],
      last = null;
    const toXY = ([x, y]) => [W / 2 + (x - mid[0]) * scale, H / 2 - (y - mid[1]) * scale];
    const fromXY = ([x, y]) => [(x - W / 2) / scale + mid[0], (H / 2 - y) / scale + mid[1]];
    const toBox = ([l, b, r, t]) => [...toXY([l, t]), ...toXY([r, b])];
    function extents(shapes) {
      return Analysis.bbox(
        shapes.flatMap((s) => [
          [s.box[0], s.box[1]],
          [s.box[2], s.box[3]],
        ]),
      );
    }
    function fit(shapes, focus = false) {
      if (!shapes.length) return;
      [W, H] = [svg.clientWidth || 600, svg.clientHeight || 420];
      const full = extents(shapes);
      const [w, h] = Analysis.size(full);
      const factor = focus ? 0.68 : 1;
      scale = Math.min(Math.max(90, W - (W < 525 ? 82 : 142)) / w, Math.max(80, H - 116) / h) * factor;
      mid = Analysis.center(full);
      if (!focus) {
        base = scale;
        all = full;
      } else scale = Math.min(scale, base * 1000);
    }
    function zoom(amt, x = W / 2, y = H / 2) {
      const [px, py] = fromXY([x, y]);
      const next = Math.min(base * 1000, Math.max(base * 0.35, scale * amt));
      mid = [px - (x - W / 2) / next, py + (y - H / 2) / next];
      scale = next;
      redraw();
    }
    function pan(dx, dy) {
      mid = [mid[0] - dx / scale, mid[1] + dy / scale];
      redraw();
    }
    function grid() {
      const spacing = step(50 / scale),
        d = spacing * scale;
      const [x, y] = toXY([0, 0]);
      const lines = `<pattern id="grid" width="${d}" height="${d}" patternUnits="userSpaceOnUse" x="${x % d}" y="${y % d}">
      <path d="M0 ${d}V0H${d}" fill="none" stroke="#273956" stroke-width="1"/>
      <path d="M${d / 2} 0V${d} M0 ${d / 2}H${d}" fill="none" stroke="#263a56" stroke-width=".55" opacity=".65"/>
      <circle r="1.4" fill="#476385"/></pattern>`;
      return [lines, '<rect width="100%" height="100%" fill="url(#grid)"/>'];
    }
    function ruler() {
      const n = step((W < 560 ? 30 : 48) / scale),
        w = n * scale;
      const x = W - (W < 560 ? 47 : 70);
      return `<g transform="translate(${x},${H - 19})" fill="#d4e1f3">
        <rect x="${-w / 2 - 5}" y="-22" width="${w + 10}" height="29" rx="3" fill="#101c2fa8"/>
        <path d="M${-w / 2} -3v5H${w / 2}v-5" stroke="currentColor" stroke-width="1.4" fill="none"/>
        <text x="0" y="-6" text-anchor="middle">${+n.toPrecision(6)} nm</text></g>`;
    }
    function tag(x, y, label, color, anchor = "middle") {
      const width = label.length * 7.1 + 15;
      const left = Math.max(2, Math.min(W - width - 2, x - (anchor === "middle" ? width / 2 : 0)));
      const top = Math.max(3, Math.min(H - 23, y - 10));
      return `<g transform="translate(${left},${top})">
        <rect width="${width}" height="21" rx="4" fill="#0c182a" stroke="${color}" stroke-opacity=".73"/>
        <text text-anchor="middle" x="${width / 2}" y="14.4" fill="${color}" style="font-weight:bold">${label}</text>
        </g>`;
    }
    function dimension(a, b, axis, label, where, color = "#f2fbff") {
      const low = Math.min(a, b),
        high = Math.max(a, b),
        length = high - low;
      if (where < 2 || where > (axis ? W : H) - 2 || high < 0 || low > (axis ? H : W)) return "";
      const dir = length > 17 ? 1 : -1;
      const trans = axis ? `translate(${where} ${low})` : `translate(${low} ${where}) rotate(-90)`;
      return (
        `<g transform="${trans}" stroke="${color}" fill="${color}" stroke-width="1.25">
        <path d="M-7 0H7 M-7 ${length}H7 M0 ${-(dir === 1 ? 0 : 11)} V${length + (dir === 1 ? 0 : 11)}" fill="none"/>
        <path d="M-2.4 ${dir * 5} 0 0 2.4 ${dir * 5}Z M-2.4 ${length - dir * 5} 0 ${length} 2.4 ${length - dir * 5}Z" /></g>` +
        (axis
          ? tag(where + 10, (a + b) / 2, label, color, "start")
          : tag((a + b) / 2, where - 17, label, color))
      );
    }
    function dimensionLabel(value) {
      return +value.toFixed(3) + " nm";
    }
    function annotation(selected, pair, states, criterion, point) {
      if (!selected.length) return "";
      const a = pair?.a || selected[0];
      const A = states.get(a.shape.index),
        c = toBox(A);
      if (!a.shape.rect) {
        const sections = Analysis.sectionAt(a.shape.points, point);
        if (!sections || pair) return "";
        const [x, y] = toXY(point);
        const x1 = toXY([sections[0].start, 0])[0],
          x2 = toXY([sections[0].end, 0])[0];
        const y1 = toXY([0, sections[1].start])[1],
          y2 = toXY([0, sections[1].end])[1];
        return `<path d="M${x1} ${y}H${x2} M${x} ${y1}V${y2}" fill="none" stroke="#fff" stroke-width="1.4" stroke-dasharray="5 2"/>
        <circle cx="${x}" cy="${y}" r="3" fill="#fff" stroke="#1d3d6a"/>`;
      }
      if (pair?.range && !pair.same && (!pair.via || criterion === "area")) {
        const B = states.get(pair.b.shape.index),
          d = toBox(B);
        const box = [Math.max(c[0], d[0]), Math.max(c[1], d[1]), Math.min(c[2], d[2]), Math.min(c[3], d[3])];
        if (box[0] >= box[2] || box[1] >= box[3]) return "";
        const area = Analysis.geometry(A, B).area;
        return (
          `<rect ${rectAttr(box)} fill="#fff49055" stroke="#fff3a1" stroke-width="2"/>` +
          tag((box[0] + box[2]) / 2, box[1] - 18, +area.toFixed(2) + " nm²", "#fff1ae")
        );
      }
      if (pair?.range && pair.via) {
        const B = states.get(pair.b.shape.index),
          d = toBox(B);
        const { edges } = Analysis.geometry(A, B),
          idx = edges.indexOf(Math.min(...edges));
        const numbers = [0, 3, 2, 1],
          edge = numbers[idx];
        const where =
          idx % 2
            ? Math.max(8, Math.min(W - 100, (d[0] + d[2]) / 2))
            : Math.max(55, Math.min(H - 42, (d[1] + d[3]) / 2));
        return dimension(
          c[edge],
          d[edge],
          idx % 2,
          dimensionLabel(edges[idx]),
          where,
          edges[idx] < pair.model.enclosure ? "#ff9e89" : "#f8fcff",
        );
      }
      if (pair?.range && pair.same) {
        const B = states.get(pair.b.shape.index),
          d = toBox(B);
        const signed = [0, 1].map((i) => Math.min(d[i + 2], c[i + 2]) - Math.max(d[i], c[i]));
        if (signed.some((v) => v > 0) && signed.some((v) => v < 0)) {
          const i = signed[0] < 0 ? 0 : 1,
            j = 1 - i;
          const x = Math.min(d[i + 2], c[i + 2]),
            y = Math.max(d[i], c[i]);
          const loc = (Math.min(c[j + 2], d[j + 2]) + Math.max(c[j], d[j])) / 2;
          return dimension(x, y, i, dimensionLabel((y - x) / scale), loc);
        }
      }
      const axis = a.axis;
      const j = 1 - axis;
      const max = axis ? W : H,
        low = Math.max(c[j], 3),
        high = Math.min(c[j + 2], max - 3);
      if (high < low) return "";
      // Prefer a gap between crossings, so a dimension tag does not obscure a via.
      const blocked = drawn
        .filter((o) => o.shape.index !== a.shape.index)
        .map((o) => toBox(o.box))
        .filter((rect) => rect[axis] <= c[axis + 2] && rect[axis + 2] >= c[axis]);
      let where = (low + high) / 2;
      if (!a.via && high - low > 100) {
        let best = -Infinity;
        for (let i = 1; i < 40; i++) {
          const p = low + ((high - low) * i) / 40;
          const l = axis ? p - 9 : p - 35,
            r = axis ? p + 78 : p + 5;
          const margin = Math.min(
            l - low - (axis ? 44 : 0),
            high - r,
            ...blocked.map((o) => Math.max(o[j] - r, l - o[j + 2])),
          );
          const score = margin - Math.abs((p - low) / (high - low) - 0.4) * 7;
          if (score > best) {
            best = score;
            where = p;
          }
        }
      }
      return dimension(c[axis], c[axis + 2], axis, dimensionLabel(Analysis.size(A)[axis]), where);
    }
    function redraw() {
      if (last) render(last);
    }
    function render(state) {
      last = state;
      const { shapes, scan, view, selected, pair, hidden, colors: palette, marks, criterion, point } = state;
      W = svg.clientWidth;
      H = svg.clientHeight;
      if (!W || !H || !all) return;
      svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
      const ids = selected.map((o) => o.shape.index);
      const [pat, ground] = grid();
      let defs = pat,
        background = ground,
        parts = "",
        highlight = "",
        notes = "";
      const states = new Map();
      const corner =
        pair?.range && view === "worst"
          ? pair.via && criterion !== "area"
            ? pair.range.worstEnclosure
            : pair.same
              ? pair.range.nearest
              : pair.range.worstArea
          : null;
      for (const [i, [, color]] of Object.entries([...palette.entries()])) {
        defs += `<pattern id="h${i}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(${i % 2 ? 45 : -45})"><path d="M0 0V7" stroke="${color}" opacity=".48" stroke-width="1.25"/></pattern>`;
      }
      const sorted = shapes
        .filter((s) => !hidden.has(s.layer))
        .sort((a, b) => {
          const z = (s) => (s.role === "V1" ? 3 : s.role === "M2" ? 2 : s.role === "M1" ? 1 : 0);
          return z(a) - z(b);
        });
      drawn = [];
      const mapIdx = new Map([...palette.keys()].map((k, i) => [k, i]));
      for (const s of sorted) {
        const q = scan.singles[s.index],
          sel = ids.includes(s.index);
        let box = s.box;
        if (view === "typ" && q.boxes) box = q.boxes.typ;
        if (view === "worst" && q.boxes) {
          box = q.boxes.typ;
          if (sel) box = corner ? corner[pair.a === q ? 0 : 1] : q.boxes.low;
        }
        states.set(s.index, box);
        const screen = toBox(box),
          [x, y, u, v] = screen;
        if (x > W || y > H || u < 0 || v < 0) continue;
        drawn.push({ shape: s, box, vertices: s.rect ? null : s.points, screen, sel });
      }
      // Canvas handles dense background geometry in a single layer. Hit testing
      // still uses the original coordinates. Selected shapes stay in SVG.
      const dense = drawn.length > 300;
      scene.hidden = !dense;
      if (dense) {
        const dpi = Math.min(devicePixelRatio || 1, 2);
        scene.width = Math.round(W * dpi);
        scene.height = Math.round(H * dpi);
        ctx.scale(dpi, dpi);
      }
      for (const { shape: s, box, vertices, screen, sel } of drawn) {
        const [x, y, u, v] = screen,
          col = palette.get(s.layer);
        if (dense && !sel) {
          ctx.strokeStyle = ctx.fillStyle = col;
          const via = s.role === "V1";
          const thin = u - x < 4 || v - y < 4;
          ctx.globalAlpha = via ? 0.95 : thin ? 0.62 : 0.28;
          if (s.rect) ctx.fillRect(x, y, Math.max(0.8, u - x), Math.max(0.8, v - y));
          else {
            ctx.beginPath();
            for (const p of vertices) ctx.lineTo(...toXY(p));
            ctx.closePath();
            ctx.fill("evenodd");
          }
          if (!thin) {
            ctx.globalAlpha = 0.92;
            if (s.rect) ctx.strokeRect(x, y, u - x, v - y);
            else ctx.stroke();
          }
          continue;
        }
        const attr = s.rect
          ? `rect ${rectAttr(screen)}`
          : `polygon points="${vertices
              .map((p) =>
                toXY(p)
                  .map((v) => v.toFixed(3))
                  .join(","),
              )
              .join(" ")}" fill-rule="evenodd"`;
        const opacity = s.role === "V1" ? 0.96 : sel ? 0.53 : s.role ? 0.22 : 0.13;
        parts += `<g data-shape="${s.index}" id="g-${s.index}">
          <${attr} fill="${col}" fill-opacity="${opacity}" stroke="${col}" stroke-width="${sel ? 2 : 1.25}" stroke-opacity="${s.role || sel ? 1 : 0.7}"/>
          ${s.role && s.role !== "V1" ? `<${attr} fill="url(#h${mapIdx.get(s.layer)})" />` : ""}
        </g>`;
        if (sel) {
          highlight += `<${attr} fill="none" stroke="#fff" stroke-width="2" stroke-opacity=".95"/>`;
          if (view !== "design" && s.rect) {
            highlight += `<rect ${rectAttr(toBox(s.box))} stroke="#ffffffb0" stroke-dasharray="3 4" fill="none"/>`;
          }
          if (s.rect)
            for (const [cx, cy] of boxPoints(screen)) {
              highlight += `<rect x="${cx - 2.4}" y="${cy - 2.4}" width="4.8" height="4.8" fill="white" stroke="#19395c" stroke-width=".7"/>`;
            }
        }
        if (s.role === "V1" && u - x >= 10) {
          const gap = Math.min(5, (u - x) * 0.17, (v - y) * 0.17);
          parts += `<rect ${rectAttr([x + gap, y + gap, u - gap, v - gap])} fill="none" stroke="#7d4e11" stroke-width="1.25" stroke-opacity=".8"/>`;
        }
        if (s.role && s.role !== "V1" && shapes.length <= 55 && W > 455 && v - y > 12 && u - x > 19) {
          if (u - x > 100 && (v + y) / 2 > 40 && (v + y) / 2 < H - 42 && v - y < u - x) {
            const left =
              x > 51 &&
              !drawn.some(
                (o) =>
                  o.shape !== s &&
                  o.shape.layer === s.layer &&
                  o.box[2] <= box[0] &&
                  (box[0] - o.box[2]) * scale < 55 &&
                  o.box[3] > box[1] &&
                  o.box[1] < box[3],
              );
            if (left || u < W - 52)
              notes += `<text x="${left ? x - 9 : u + 9}" y="${(v + y) / 2 + 4}" text-anchor="${left ? "end" : "start"}" fill="${sel ? "white" : col}" style="font-weight:600">${s.id}</text>`;
          }
          if (
            v - y > 120 &&
            y > 18 &&
            y < H - 60 &&
            (u + x) / 2 > 20 &&
            (u + x) / 2 < W - 52 &&
            v - y > u - x
          )
            notes += `<text x="${(x + u) / 2}" y="${y - 8}" text-anchor="middle" fill="${sel ? "white" : col}">${s.id}</text>`;
        }
      }
      let warnings = "";
      if (state.area) {
        const [l, b, r, t] = toBox(state.area);
        const size = Math.min(r - l, t - b);
        if (size > 1)
          notes += `<rect ${rectAttr([l, b, r, t])} stroke="#ffc763" stroke-dasharray="6 5" stroke-opacity=".8" fill="none"/>`;
      }
      for (const [key, n] of marks) {
        const item = shapes[key];
        if (!states.has(key) || (!item.role && shapes.length > 55)) continue;
        const [x, y, u, v] = toBox(states.get(key));
        if (Math.min(u - x, v - y) < 9 || dense) {
          const px = u - 2,
            py = y + Math.min(3, (v - y) / 2);
          if (u - x > 6 && px > 0 && py > 0 && px < W && py < H)
            warnings += `<circle data-warning="${n}" cx="${px}" cy="${py}" r="2.1" fill="#ff7765" stroke="#431f30" stroke-width=".6" style="cursor:pointer"/>`;
          continue;
        }
        const via = item.role === "V1",
          px = via ? u + 3 : u - 12,
          py = via ? y - 3 : (y + v) / 2;
        if (px < 8 || px > W - 8 || py < 12 || py > H - 12 || u - x < 8) continue;
        warnings += `<g data-warning="${n}" transform="translate(${px},${py})" style="cursor:pointer">
        <circle r="8.8" fill="#f5604d" stroke="#182239" stroke-width="1.4"/>
        <text y="4" text-anchor="middle" style="fill:white;font-weight:bold;font-size:13px">!</text></g>`;
      }
      svg.innerHTML = `<defs>${defs}</defs>${background}${parts}<g pointer-events="none">${highlight}${notes}${annotation(selected, pair, states, criterion, point)}${ruler()}</g>${warnings}`;
    }
    function point(evt) {
      const b = svg.getBoundingClientRect();
      return [evt.clientX - b.left, evt.clientY - b.top];
    }
    function hits(p) {
      const [x, y] = fromXY(p);
      const contains = ({ box: [l, b, r, t], shape, vertices }) =>
        x >= l && x <= r && y >= b && y <= t && (shape.rect || inside([x, y], vertices));
      const result = drawn.filter(contains);
      const area = (o) => (o.box[2] - o.box[0]) * (o.box[3] - o.box[1]);
      return result.sort(
        (a, b) => Number(b.shape.role === "V1") - Number(a.shape.role === "V1") || area(a) - area(b),
      );
    }
    let grab = null;
    svg.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        zoom(e.deltaY > 0 ? 0.81 : 1.235, ...point(e));
        notify("leave");
      },
      { passive: false },
    );
    svg.addEventListener("pointerdown", (e) => {
      if (grab || e.button !== 0) return;
      const p = point(e);
      grab = {
        start: p,
        prior: p,
        moved: false,
        pointer: e.pointerId,
        warn: e.target.closest("[data-warning]")?.dataset.warning,
      };
      svg.setPointerCapture(e.pointerId);
    });
    svg.addEventListener("pointermove", (e) => {
      const p = point(e);
      if (grab && grab.pointer === e.pointerId) {
        if (grab.moved || Math.hypot(p[0] - grab.start[0], p[1] - grab.start[1]) > 4) {
          svg.classList.add("dragging");
          grab.moved = true;
          pan(p[0] - grab.prior[0], p[1] - grab.prior[1]);
          grab.prior = p;
          notify("leave");
        }
      } else {
        const items = hits(p);
        svg.style.cursor = items.length ? "pointer" : "crosshair";
        notify("move", {
          items: items.map((o) => o.shape.index),
          boxes: items.map((o) => o.box),
          p,
          xy: fromXY(p),
        });
      }
    });
    svg.addEventListener("pointerleave", () => notify("leave"));
    svg.addEventListener("pointercancel", () => {
      grab = null;
      svg.classList.remove("dragging");
    });
    svg.addEventListener("pointerup", (e) => {
      if (!grab || grab.pointer !== e.pointerId) return;
      const { moved, warn } = grab;
      grab = null;
      svg.classList.remove("dragging");
      if (moved) return;
      if (warn != null) notify("issue", +warn);
      else
        notify("pick", {
          items: hits(point(e)).map((o) => o.shape.index),
          shift: e.shiftKey,
          xy: fromXY(point(e)),
        });
    });
    function fitSelection(items, point = null) {
      if (!items.length) return;
      const via = items.find((s) => s.role === "V1");
      if (via && items.length > 1) {
        const [x, y] = Analysis.center(via.box);
        const radius = Math.max(...Analysis.size(via.box)) * 1.65;
        fit([{ box: [x - radius, y - radius, x + radius, y + radius] }], true);
      } else {
        const bounds = extents(items);
        const [w, h] = Analysis.size(bounds);
        if (Math.max(w, h) > 4 * Math.min(w, h)) {
          const [x, y] = point || Analysis.center(bounds);
          const r = 1.7 * Math.min(w, h);
          fit([{ box: [x - r, y - r, x + r, y + r] }], true);
        } else fit(items, true);
      }
      redraw();
    }
    function isVisible(s) {
      const [x, y, u, v] = toBox(s.box);
      return x < W - 12 && y < H - 12 && u > 12 && v > 12;
    }
    function fitArea(area) {
      fit([{ box: area }], true);
      redraw();
    }
    function isSmall(shape) {
      const s = toBox(shape.box);
      return Math.min(s[2] - s[0], s[3] - s[1]) < 7;
    }
    new ResizeObserver(() => {
      if (last && (W !== svg.clientWidth || H !== svg.clientHeight)) {
        fit(last.shapes);
        redraw();
      }
    }).observe(svg);
    const itemsAt = (point) => hits(toXY(point)).map((o) => o.shape.index);
    return { fit, zoom, pan, render, fitSelection, fitArea, isSmall, isVisible, itemsAt };
  }
  return { create, colors, others, inside };
})();
