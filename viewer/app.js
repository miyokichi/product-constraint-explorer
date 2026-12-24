"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const { examples, license, largeSample, largeDigest } = JSON.parse($("pce-data").textContent);
  const demoPreset = examples.findLast((ex) => ex.name === "crossbar.gds" && ex.top === "PCE_ARRAY").profile;
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const escape = (x) =>
    String(x).replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const swatch = (color) => `<span class="swatch" style="--swatch:${color}"></span>`;
  const badge = (state) =>
    `<span class="tag ${state}">${state === "PASS" ? icon("pass") : state === "FAIL" ? icon("alert") : icon("info")}${state}</span>`;
  const fmt = (value, digits = 2) => {
    if (value == null || !Number.isFinite(value)) return "—";
    const f = +value.toFixed(digits);
    return (f === 0 && value !== 0 ? value.toExponential(2) : String(f)).replace(/^-/, "−");
  };
  const sign = (v) => (v > 0 ? "+" + fmt(v, 4) : fmt(v, 4));
  const unit = (v, u = "nm", digits = 2) => `${fmt(v, digits)} <small>${u}</small>`;
  const cleanName = (ex) => ex.name.replace(/^sky130_fd_sc_hd__/, "SKY130 / ");
  const dims = (b) =>
    Analysis.size(b)
      .map((v) => fmt(v, 4))
      .join(" × ");
  function selectPress(id, attr, value) {
    for (const button of $(id).querySelectorAll("button"))
      button.setAttribute("aria-pressed", button.dataset[attr] === value);
  }
  function toast(message) {
    $("toast").textContent = message;
    $("toast").hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => ($("toast").hidden = true), 4000);
  }
  const info = (message) => `<p class="banner">${icon("info")}<span>${escape(message)}</span></p>`;
  let layout, profile, shapes, scan, palette;
  let a = 0,
    b = null,
    mode = "single",
    view = "design",
    list = "issues",
    hidden = new Set(),
    hits = [],
    activePoint = null;
  let filter = "all",
    listPage = 0,
    markers = true,
    draft = null,
    resume = null,
    criterion = "enclosure";
  const inspector = document.querySelector(".inspector");
  const edits = new Map();
  const viewer = Drawing.create($("canvas"), onCanvas);
  const regions = RegionPicker.create(openRegion, largeDigest);
  const selected = () => [scan.singles[a], mode === "pair" ? scan.singles[b] : null].filter(Boolean);
  const getPair = () =>
    mode === "pair" && b !== null
      ? Analysis.pair(scan.singles[a], scan.singles[b], profile, shapes, layout.region)
      : null;
  const roleName = (s) => (s.role === "V1" ? "Via" : s.role ? "配線" : s.rect ? "矩形" : "多角形");
  const nameAndLayer = (s) => s.id + "  ·  " + s.layer;
  const dirty = () => JSON.stringify(profile) !== JSON.stringify(layout.profile);

  function compute() {
    shapes = Analysis.prepare(layout.shapes, profile);
    scan = Analysis.scan(shapes, profile, layout.region);
    palette = new Map();
    for (const s of shapes)
      if (!palette.has(s.layer))
        palette.set(s.layer, Drawing.colors[s.role] || Drawing.others[palette.size % Drawing.others.length]);
  }
  function openExample(index) {
    const next = examples[index];
    if (next.profile) Analysis.validateProfile(next.profile);
    layout = next;
    profile = clone(edits.has(layout) ? edits.get(layout) : layout.profile);
    criterion = "enclosure";
    onCanvas.last = null;
    view = "design";
    mode = "single";
    filter = "all";
    listPage = 0;
    hits = [];
    activePoint = null;
    hidden.clear();
    compute();
    a =
      layout.top === "PCE_ARRAY" || layout.top === "PCE_LARGE"
        ? (shapes.find((s) => s.id === "M1-02")?.index ?? 0)
        : (shapes.find((s) => s.role === "M1")?.index ??
          shapes.find((s) => s.layer === "68/20" && s.rect)?.index ??
          0);
    b = null;
    list = profile && scan.issues.length ? "issues" : "objects";
    $("dataset").innerHTML =
      examples.map((ex, i) => `<option value="${i}">${escape(cleanName(ex))}</option>`).join("") +
      '<option value="demo-area">大規模デモ · 約1,573万図形</option>';
    $("dataset").value = String(index);
    $("dataset").title = layout.name;
    $("origin").textContent = layout.top + "  ·  " + fmt(layout.dbu, 6) + " nm/DBU";
    $("origin").title = layout.name + " / " + layout.reader;
    const area = layout.region;
    $("region-summary").hidden = !area;
    if (area) {
      $("change-region").hidden = !layout.indexLayers;
      const [x, y, u, v] = area.box_nm;
      const of = area.expanded ? " / " + area.expanded.toLocaleString("ja-JP") : "";
      $("region-count").textContent =
        shapes.length.toLocaleString("ja-JP") +
        of +
        " 図形　" +
        (area.automatic ? "自動抽出範囲のみ判定" : area.partial ? "抽出範囲内のみ判定" : "全図形");
      $("region-coordinates").textContent =
        `X ${fmt(x, 5)} 〜 ${fmt(u, 5)}　Y ${fmt(y, 5)} 〜 ${fmt(v, 5)} nm`;
      $("region-coordinates").title = $("region-coordinates").textContent;
    }
    $("cursor").textContent = "X —   Y — nm";
    $("list").scrollTop = 0;
    inspector.scrollTop = 0;
    viewer.fit(shapes);
    render();
    if (
      area &&
      area.partial &&
      shapes.some((s) => Analysis.size(s.box).some((v, i) => v > 6 * (area.box_nm[i + 2] - area.box_nm[i])))
    )
      viewer.fitArea(area.box_nm);
  }
  function openRegion(result, { sample, previous, isChange, layers, snapshot }) {
    result.indexLayers = layers;
    result.profile = isChange
      ? clone(previous.profile)
      : sample || result.digest === largeDigest
        ? clone(demoPreset)
        : null;
    // A new window retains the current file's process edits, including mappings
    // to layers absent from this particular window. Never reuse another file's.
    if (isChange && edits.has(previous)) edits.set(result, edits.get(previous));
    if (snapshot) edits.set(result, clone(snapshot.profile));
    const slot = previous ? examples.indexOf(previous) : -1;
    if (slot >= 0) {
      edits.delete(previous);
      examples[slot] = result;
    } else examples.push(result);
    openExample(slot >= 0 ? slot : examples.length - 1);
    if (snapshot) {
      const saved = savedView(snapshot, profile);
      if (saved) updateProfile(profile, saved);
      toast(
        saved
          ? "保存した範囲と選択位置を復元し、再計算しました。"
          : "範囲と工程設定を復元しました。選択位置を確認してください。",
      );
      return;
    }
    toast(
      `${result.shapes.length} 図形を読み込みました。${result.region.partial ? "判定は抽出範囲内のみです。" : ""}`,
    );
  }
  function preferredPartner(i) {
    const s = shapes[i];
    const local = new Set(hits.includes(i) ? hits : []);
    const candidates = shapes
      .filter((q) => q.layer !== s.layer && !hidden.has(q.layer))
      .map((q) => {
        const geo = Analysis.geometry(s.box, q.box);
        const [x, y] = Analysis.center(q.box);
        return {
          index: q.index,
          atPoint: local.has(q.index),
          overlap: geo.area > 0,
          gap: geo.distance,
          priority: q.role === "V1" ? 2 : s.role === "V1" && q.role === "M1" ? 1 : 0,
          distance: activePoint ? Math.hypot(x - activePoint[0], y - activePoint[1]) : 0,
        };
      });
    candidates.sort(
      (p, q) =>
        q.atPoint - p.atPoint ||
        q.overlap - p.overlap ||
        p.gap - q.gap ||
        q.priority - p.priority ||
        p.distance - q.distance ||
        p.index - q.index,
    );
    return candidates[0]?.index ?? null;
  }

  function pick(index, asB = false, retainHits = false) {
    if (!Number.isInteger(index) || !shapes[index]) return;
    if (asB && a !== null && index !== a) {
      b = index;
      mode = "pair";
    } else if (asB && index === a && b !== null) {
      [a, b] = [b, a];
    } else if (asB && index === a) {
      toast("比較する別の図形を選択してください");
      return;
    } else {
      if (index === b) b = a;
      a = index;
    }
    if (!retainHits) {
      hits = [];
      activePoint = null;
    }
    criterion = "enclosure";
    inspector.scrollTop = 0;
    hidden.delete(shapes[index].layer);
    render();
    if (!viewer.isVisible(shapes[index])) viewer.fitSelection(selected().map((o) => o.shape));
  }

  function navigate(indices, kind = "enclosure") {
    criterion = kind;
    inspector.scrollTop = 0;
    [a, b = null] = indices;
    mode = b === null ? "single" : "pair";
    hits = [];
    activePoint = null;
    for (const i of indices) hidden.delete(shapes[i].layer);
    render();
    if (indices.some((i) => !viewer.isVisible(shapes[i]) || viewer.isSmall(shapes[i])))
      viewer.fitSelection(indices.map((i) => shapes[i]));
    if (window.innerWidth < 926) $("selected").scrollIntoView({ block: "center" });
  }

  function onCanvas(type, event) {
    const hover = $("hover");
    if (type === "issue") {
      hover.hidden = true;
      const item = scan.issues[event];
      if (item) {
        view = item.stage === "GDR" ? "design" : "worst";
        navigate(item.indices, item.unit === "nm²" ? "area" : "enclosure");
      }
      return;
    }
    if (type === "leave") {
      hover.hidden = true;
      return;
    }
    const { items, xy, p, shift } = event;
    if (type === "pick") {
      hover.hidden = true;
      if (!items.length) {
        hits = [];
        activePoint = null;
        render();
        return;
      }
      hits = items;
      activePoint = xy;
      const asB = shift || (mode === "pair" && a !== null);
      const choices = items.filter((i) => !asB || i !== a);
      let index = choices[0];
      if (choices.length > 1) {
        const current = asB ? b : a;
        const repeated = onCanvas.last && onCanvas.last[0] === xy[0] && onCanvas.last[1] === xy[1];
        if (repeated && choices.includes(current))
          index = choices[(choices.indexOf(current) + 1) % choices.length];
      }
      onCanvas.last = xy;
      if (index === undefined) {
        if (mode === "pair" && items.length === 1 && items[0] === a) {
          mode = "single";
          b = null;
        }
        render();
        return;
      }
      pick(index, asB, true);
      return;
    }
    $("cursor").textContent = `X ${fmt(xy[0], 1)}  Y ${fmt(xy[1], 1)} nm`;
    hover.hidden = !items.length;
    if (items.length) {
      hover.innerHTML =
        items
          .slice(0, 5)
          .map((i, j) => {
            const s = shapes[i];
            return `${swatch(palette.get(s.layer))} ${escape(s.id)}  ${dims(event.boxes[j])} nm`;
          })
          .join("<br>") + (items.length > 5 ? "<br>…" : "");
      hover.style.left =
        Math.max(3, Math.min(p[0] + 15, $("stage").clientWidth - hover.offsetWidth - 5)) + "px";
      hover.style.top = (p[1] > hover.offsetHeight + 18 ? p[1] - hover.offsetHeight - 12 : p[1] + 14) + "px";
    }
  }

  function renderCanvas() {
    const pair = getPair(),
      sels = selected(),
      marks = new Map();
    for (const [i, r] of scan.issues.entries()) {
      if (r.state !== "FAIL") continue;
      const key = r.indices.find((idx) => shapes[idx].role === "V1") ?? r.indices[0];
      if (!marks.has(key)) marks.set(key, i);
    }
    selectPress("view-mode", "view", view);
    $("layers").innerHTML = [...palette]
      .map(([layer, color]) => {
        const on = !hidden.has(layer);
        const label = Analysis.roleOf(profile, layer) || layer;
        return `<button data-layer="${layer}" aria-pressed="${on}" title="${layer} の表示切り替え">${swatch(color)}${label}${icon(on ? "eye" : "eye-off")}</button>`;
      })
      .join("");
    const explain =
      view === "design"
        ? mode === "single"
          ? "図形をクリックして選択  ·  Shift＋クリックで比較"
          : "比較相手をクリック  ·  A は選択欄で変更"
        : view === "typ"
          ? "加工目標の形状  ·  白破線は設計形状"
          : (pair
              ? pair.via && criterion !== "area"
                ? "包囲量が最小の条件"
                : pair.same
                  ? "間隔が最小の条件"
                  : "重なり面積が最小の条件"
              : "選択図形の最小寸法") + "  ·  他は目標";
    $("context").textContent =
      view !== "design" && (sels.some((s) => !s.boxes) || (pair && !pair.range))
        ? "モデル対象外の図形は設計形状を表示"
        : explain;
    viewer.render({
      shapes,
      scan,
      view,
      selected: sels,
      pair,
      hidden,
      colors: palette,
      marks: markers ? marks : [],
      area: layout.region?.partial ? layout.region.box_nm : null,
      criterion,
      point: activePoint,
    });
  }

  function renderSelection() {
    selectPress("selection-mode", "mode", mode);
    function field(i, slot) {
      const s = shapes[i];
      const options = shapes
        .map(
          (q) =>
            `<option value="${q.index}" ${q.index === i ? "selected" : ""}>${escape(nameAndLayer(q))}</option>`,
        )
        .join("");
      return `<label>
     <span class="picked">${mode === "pair" ? `<strong class="mini">${slot}</strong>` : ""}${swatch(s ? palette.get(s.layer) : "#ced6de")}
      <select id="pick-${slot}" aria-label="選択図形 ${slot}">${!s ? "<option disabled selected>選択</option>" : ""}${options}</select>${icon("down")}</span></label>`;
    }
    const pair = mode === "pair";
    let detail = "";
    if (hits.length > 1) {
      detail = `<div class="location">クリック位置${hits
        .slice(0, 12)
        .map(
          (i) =>
            `<button class="${i === a || i === b ? "on" : ""}" data-hit="${i}">${escape(shapes[i].id)}</button>`,
        )
        .join("")}</div>`;
    } else if (a !== null) {
      const path = shapes[a].path.map(escape).join("  /  ");
      detail = `<div class="hint">${pair ? (b === null ? "2つ目の図形をクリックしてください" : shapes[a].layer === shapes[b].layer ? "同層の間隔を比較中" : "A と B の加工後の関係を比較中") : roleName(shapes[a]) + "　" + path + "　·　" + dims(shapes[a].box) + " nm"}</div>`;
    }
    // Keep long option lists alive while the selection moves over one layout.
    const signature = mode + (b === null ? "-noB" : "");
    if (renderSelection.source === shapes && renderSelection.signature === signature) {
      for (const [slot, index] of [
        ["A", a],
        ["B", b],
      ]) {
        const el = $("pick-" + slot);
        if (!el || index === null) continue;
        el.value = String(index);
        el.previousElementSibling.style.setProperty("--swatch", palette.get(shapes[index].layer));
      }
      $("selected").lastElementChild.outerHTML = detail;
    } else {
      $("selected").innerHTML =
        `<div class="pick">${field(a, "A")}${pair ? icon("compare") + field(b, "B") : ""}</div>${detail}`;
      renderSelection.source = shapes;
      renderSelection.signature = signature;
    }
  }
  function renderList() {
    selectPress("list-tabs", "list", list);
    const fails = scan.issues.filter((r) => r.state === "FAIL").length;
    $("issue-count").textContent = scan.issues.length + scan.omitted;
    $("issue-count").className = fails ? "red" : "";
    $("shape-count").textContent = shapes.length;
    const layers = [...palette.keys()];
    const filters =
      list === "issues"
        ? [
            ["all", "すべて"],
            ["GDR", "設計GDR"],
            ["加工後", "加工後"],
            ["UNKNOWN", "未評価"],
          ]
        : [["all", "全レイヤー"], ...layers.map((l) => [l, Analysis.roleOf(profile, l) || l])];
    if (!filters.some((row) => row[0] === filter)) filter = "all";
    $("filter").innerHTML = filters
      .map(([k, v]) => `<option value="${k}" ${filter === k ? "selected" : ""}>${v}</option>`)
      .join("");
    const track = selected().map((s) => s.shape.index);
    const rowStart = (indices, rule) =>
      `<tr data-row="${indices.join(",")}" data-stage="${rule?.stage || ""}" data-metric="${rule?.unit === "nm²" ? "area" : "enclosure"}" class="${indices.length === track.length && indices.every((i) => track.includes(i)) ? "viewing" : ""}" tabindex="0">`;
    let rows = "",
      header = "";
    const pageSize = 100;
    const filtered =
      list === "issues"
        ? scan.issues.filter((item) => filter === "all" || filter === item.stage || filter === item.state)
        : shapes.filter((s) => filter === "all" || s.layer === filter);
    const pages = Math.ceil(filtered.length / pageSize);
    listPage = Math.min(listPage, Math.max(0, pages - 1));
    const page = $("list-page");
    page.hidden = pages <= 1;
    if (pages > 1) {
      page.innerHTML = Array.from(
        { length: pages },
        (_, i) =>
          `<option value="${i}">${i * pageSize + 1} 〜 ${Math.min((i + 1) * pageSize, filtered.length)}</option>`,
      ).join("");
      page.value = String(listPage);
    }
    const entries = filtered.slice(listPage * pageSize, (listPage + 1) * pageSize);
    if (list === "issues") {
      header =
        '<th>判定項目</th><th class="left">対象図形</th><th>実値</th><th class="compact">要求</th><th>余裕</th><th></th>';
      for (const item of entries) {
        const { state, indices } = item;
        const ids = indices.map((i) => escape(shapes[i].id)).join(" / ");
        rows +=
          rowStart(indices, item) +
          `<td class="${state === "UNKNOWN" ? "explanation" : ""}"><span class="${state}">${icon(state === "FAIL" ? "alert" : "info")}</span>${escape(item.label)}</td>
        <td class="left loc">${ids}</td><td>${item.value == null ? "—" : unit(item.value, item.unit, 4)}</td>
        <td class="compact">${item.limit == null ? "—" : item.op + " " + fmt(item.limit)}</td>
        <td class="${state}">${item.margin == null ? "未評価" : sign(item.margin)}</td><td>${icon("next")}</td></tr>`;
      }
    } else {
      header =
        '<th>図形ID</th><th class="left">レイヤー</th><th>設計 X × Y</th><th class="compact">抵抗</th><th></th>';
      for (const s of entries) {
        const r = scan.singles[s.index];
        rows +=
          rowStart([s.index]) +
          `<td class="loc">${swatch(palette.get(s.layer))} ${escape(s.id)}</td>
        <td class="left">${s.layer}</td><td>${dims(s.box)} nm</td><td class="compact">${r.resistance ? unit(r.resistance.typ, "Ω", 3) : "—"}</td><td>${icon("next")}</td></tr>`;
      }
    }
    const prev = $("list").scrollTop;
    $("list").innerHTML =
      (scan.omitted
        ? info(
            `間隔違反の詳細は2万件まで保存します。画面と JSON で ${scan.omitted.toLocaleString("ja-JP")} 件を省略しました。範囲を絞ってください。`,
          )
        : "") +
      (rows
        ? `<table><thead><tr>${header}</tr></thead><tbody>${rows}</tbody></table>`
        : `<div class="empty">${filter === "all" ? "このモデルで判定した範囲に懸念点はありません" : "該当項目がありません"}</div>`);
    $("list").scrollTop = prev;
  }

  function cutView(pair) {
    const [metal, via] = pair.range.worstEnclosure;
    const [cx, cy] = Analysis.center(metal);
    const axis = pair.range.limiting % 2;
    const m = Analysis.size(metal)[axis],
      v = Analysis.size(via)[axis];
    const delta = Analysis.center(via)[axis] - (axis ? cy : cx);
    const left = Math.min(-m / 2, delta - v / 2),
      right = Math.max(m / 2, delta + v / 2),
      scale = 96 / (right - left);
    const mid = 12 - left * scale;
    const mx = mid - (m / 2) * scale,
      vx = mid + (delta - v / 2) * scale,
      w = v * scale;
    const col = Drawing.colors[pair.a.shape.role] || "#7dc8dc";
    const protrude = Math.max(0, Math.min(w, -pair.range.enclosure.low * scale));
    return `<svg viewBox="0 0 120 68" class="cut" aria-label="包囲量が最小になる辺の断面模式図">
    <path d="M${mx} 9V51M${mx + m * scale} 9V51" stroke="#596f8a" stroke-dasharray="2 2"/>
    <rect x="${mx}" y="33" width="${m * scale}" height="14" fill="${col}" stroke="#325879" rx="1"/>
    <rect x="${vx}" y="13" width="${w}" height="20" fill="#ffcb5f" stroke="#b57524" rx="1"/>
    ${protrude > 0 ? `<rect x="${delta < 0 ? vx : vx + w - protrude}" y="13" width="${Math.max(1, protrude)}" height="20" fill="#df432f"/>` : ""}
    <g text-anchor="middle" font-size="10" fill="#52647a"><text x="60" y="63">${Analysis.EDGE[pair.range.limiting]}辺・${axis ? "Y" : "X"} 方向</text></g>
   </svg>`;
  }
  function summaryNumbers(rows) {
    return `<div class="range-line">${rows.map(([label, value]) => `<div>${label}<b>${value}</b></div>`).join("")}</div>`;
  }
  function dimensionsTable(rows) {
    return `<table class="detail-table"><thead><tr><th>寸法</th><th>設計</th><th>目標</th><th>最小</th><th>最大</th></tr></thead><tbody>
    ${rows.map(([name, value, i, digits = 2]) => `<tr><td>${name}</td><td>${fmt(value, digits)}</td><td class="key">${fmt(i?.typ, digits)}</td><td>${fmt(i?.low, digits)}</td><td>${fmt(i?.high, digits)}</td></tr>`).join("")}</tbody></table>`;
  }
  function feasibility(pair) {
    const w = Analysis.widthWindow(pair, scan.singles);
    if (!w) return "";
    const label = w.conflict
      ? "幅変更だけでは解消不可"
      : w.insideModel
        ? "必要な幅変更量"
        : "適用範囲の確認が必要";
    const limit = w.conflict
      ? w.fixed.length
        ? escape(w.fixed.join("、"))
        : `${sign(w.lower)} nm 以上と ${sign(w.upper)} nm 以下が競合`
      : `${sign(w.lower)} 〜 ${sign(w.upper)} nm`;
    return `<details class="window ${w.conflict ? "conflict" : ""}" id="feasibility">
    <summary>${label}<span>${limit}</span></summary>
    <p>中心と Via を固定し、選択配線と隣接する同層の平行配線の目標幅を同じ量だけ動かす場合です。</p>
    <table class="detail-table"><tbody>
      <tr><td>選択 Via 包囲量</td><td>${sign(w.boundVia)} nm 以上</td></tr>
      <tr><td>最大配線抵抗</td><td>${sign(w.boundR)} nm 以上</td></tr>
      <tr><td>加工後 最小幅</td><td>${sign(w.boundWidth)} nm 以上</td></tr>
      <tr><td>${escape(w.neighbor.id)} との間隔</td><td>${sign(w.upper)} nm 以下</td></tr>
    </tbody></table>
    <p>対象の制約から求めた必要条件です。設計GDRや他の箇所の成立性は別に確認してください。</p>
  </details>`;
  }
  function overview(s, pair) {
    if (mode === "pair" && !pair) return info("図面から比較相手を選択してください。");
    if (!pair) {
      if (!s.width) {
        const cut = !s.shape.rect && Analysis.sectionAt(s.shape.points, activePoint);
        return (
          info(s.reason) +
          (cut
            ? `<div class="sub"><h3>クリック点を通る設計寸法</h3>
        ${summaryNumbers([
          ["X 方向", unit(cut[0].length)],
          ["Y 方向", unit(cut[1].length)],
        ])}
        <p class="hint">選択した位置で図形の境界までを測定。加工幅には換算していません。</p></div>`
            : "") +
          `<div class="sub"><h3>設計${s.shape.rect ? "寸法" : "外接寸法"}</h3>
        ${summaryNumbers([
          ["X 方向", unit(s.dims[0])],
          ["Y 方向", unit(s.dims[1])],
          ["加工後", badge("UNKNOWN")],
        ])}</div>`
        );
      }
      const d = s.dims[s.axis],
        w = s.width,
        m = s.model;
      const summary = summaryNumbers([
        ["設計値", unit(d)],
        ["加工後 最小", unit(w.low)],
        ["加工後 最大", unit(w.high)],
      ]);
      const rule = s.rules[1];
      return `<div class="hero ${rule.state === "FAIL" ? "danger" : ""}">
      <div class="itemTitle"><span>${s.via ? "Via 短辺" : "配線幅"}・加工目標</span><span class="mini">最小寸法 ${badge(rule.state)}</span></div>
      <div class="number">${unit(w.typ)}</div>
      <div class="equation">設計 ${fmt(d)} ${m.bias < 0 ? "−" : "+"} ${fmt(Math.abs(m.bias))}（Bias） ± ${fmt(m.cd)}（CD）nm</div>
      ${summary}
    </div>${s.reason ? info(s.reason) : ""}
    <div class="sub">
    <div class="row"><strong>${s.via ? "Via 寸法" : "配線寸法"} <small>nm</small></strong><small>${s.via ? "高さ" : "膜厚"} ${fmt(m.thickness)} ± ${fmt(m.thicknessTol)} nm</small></div>
    ${dimensionsTable(
      [0, 1].map((i) => [
        (i ? "Y" : "X") + (s.via ? " 寸法" : i === s.axis ? " 幅" : " 長さ"),
        s.dims[i],
        s.boxes
          ? Object.fromEntries(Object.entries(s.boxes).map(([k, v]) => [k, Analysis.size(v)[i]]))
          : null,
      ]),
    )}
    </div>`;
    }
    const { range: r, design: d } = pair;
    if (!r)
      return (
        info(pair.reason) +
        (d
          ? `<div class="sub">${summaryNumbers([
              ["設計距離", unit(d.distance)],
              ["設計重なり", unit(d.area, "nm²")],
              ["加工後", badge("UNKNOWN")],
            ])}</div>`
          : "")
      );
    const { model: m } = pair;
    let title,
      value,
      u = "nm",
      equation,
      graph = "";
    const showArea = pair.via && criterion === "area";
    if (showArea) {
      title = "最小重なり面積";
      value = r.area.low;
      u = "nm²";
      equation = `要求 ≥ ${fmt(m.minArea)} nm²　余裕 ${sign(pair.rules[1].margin)} nm²`;
    } else if (pair.via) {
      title = "最小Via包囲量";
      value = r.enclosure.low;
      const margin = pair.rules[0].margin;
      graph = cutView(pair);
      equation = `要求 ≥ ${fmt(m.enclosure)} nm　余裕 ${sign(margin)} nm`;
    } else if (pair.same) {
      title = "最小間隔";
      value = r.distance.low;
      equation = `要求 ≥ ${fmt(pair.a.model.minSpace)} nm　余裕 ${sign(pair.rules[1].margin)} nm`;
    } else {
      title = "最小投影重なり面積";
      value = r.area.low;
      u = "nm²";
      equation = `相対位置 X ±${fmt(m.overlayX)} / Y ±${fmt(m.overlayY)} nm`;
    }
    const primary = pair.via ? pair.rules[showArea ? 1 : 0] : pair.same ? pair.rules[1] : null;
    const negative = primary?.state === "FAIL";
    const body = [
      ...(pair.via ? [["包囲量", Math.min(...d.edges), r.enclosure]] : []),
      ["重なり X", d.overlap[0], r.overlap[0]],
      ["重なり Y", d.overlap[1], r.overlap[1]],
      ["面積 (nm²)", d.area, r.area],
      ["投影間隔", d.distance, r.distance],
    ];
    return `<div class="hero ${negative ? "danger" : ""}">
    <div class="itemTitle"><span>${title}</span>${primary ? badge(primary.state) : "幾何計算"}</div>
    <div class="summary"><div class="number ${negative ? "fail-value" : ""}">${unit(value, u)}</div>${graph}</div>
    <div class="equation">${equation}</div>
    ${pair.via ? `<button data-action="criterion" class="text-btn">最小${showArea ? "包囲量" : "重なり面積"}を見る ${icon("next")}</button>` : ""}
    </div>${feasibility(pair)}<div class="sub">
    <div class="row"><strong>図形間の関係 <small>nm</small></strong><small>${pair.same ? "同一レイヤー" : pair.key}</small></div>
    ${dimensionsTable(body)}
    ${pair.via ? `<p class="hint">辺別最小値　${r.edges.map((x, i) => Analysis.EDGE[i] + " " + fmt(x)).join("　")} nm</p>` : ""}
    <p class="hint">各項目の最悪条件は異なる場合があります。</p>
    </div>`;
  }

  const labels = {
    bias: ["加工Bias", "nm"],
    cd: ["CD ±", "nm"],
    thickness: ["膜厚・高さ", "nm"],
    rho: ["抵抗率", "nΩ·m"],
    contact: ["両端の接触抵抗", "Ω"],
    gdrWidth: ["GDR 最小幅", "nm"],
    minWidth: ["加工後 最小幅", "nm"],
    gdrSpace: ["GDR 最小間隔", "nm"],
    minSpace: ["加工後 最小間隔", "nm"],
    maxR: ["抵抗上限", "Ω"],
    epsilon: ["比誘電率", ""],
    overlayX: ["Overlay X ±", "nm"],
    overlayY: ["Overlay Y ±", "nm"],
    gapTol: ["絶縁膜厚 ±", "nm"],
    thicknessTol: ["膜厚・高さ ±", "nm"],
    enclosure: ["包囲量下限", "nm"],
    minArea: ["重なり下限", "nm²"],
    gap: ["絶縁膜厚", "nm"],
  };
  function input(path, record, field) {
    const [title, u] = labels[field];
    const min = ["rho", "thickness", "epsilon", "gap", "maxR"].includes(field)
      ? 1e-8
      : field === "bias"
        ? -1e8
        : 0;
    const key = path + "." + field;
    return `<label>${title}
    <span><input aria-label="${path.split(".")[1]} ${title}" data-param="${key}" type="number" step="any" min="${min}" max="100000000" required
    value="${record[field]}" inputmode="decimal"><small>${u}</small></span></label>`;
  }
  function renderParameters(s, pair) {
    const html = [];
    function add(title, path, fields) {
      const [kind, key] = path.split(".");
      html.push(`<div class="sub"><div class="row"><h3>${title}</h3><button class="text-btn" data-action="settings">詳細設定 ${icon("next")}</button></div>
      <div class="fields">${fields.map((k) => input(path, profile[kind][key], k)).join("")}</div></div>`);
    }
    if (pair && pair.key) {
      add("相対位置のばらつき", "pairs." + pair.key, ["overlayX", "overlayY"]);
      html.push(`<div class="sub"><h3>各層のアサンプション <small>nm</small></h3>
      ${[pair.a, pair.b]
        .map(
          (
            q,
          ) => `<div class="fields"><label><b>${q.shape.role} ${q.via ? "短辺" : "幅"}</b><span data-range="${q.shape.index}">${fmt(q.width.low)} 〜 ${fmt(q.width.high)}</span></label>
      ${["bias", "cd"].map((k) => input("layers." + q.shape.role, q.model, k)).join("")}</div>`,
        )
        .join("")}</div>`);
    } else if (s.model && s.shape.rect) {
      add(s.shape.role + " のアサンプション", "layers." + s.shape.role, ["bias", "cd", "thickness"]);
    } else if (!s.model) {
      html.push(
        `<div class="sub"><button class="btn" data-action="settings">${icon("tune")}工程条件を割り当てる</button></div>`,
      );
    }
    $("parameters").innerHTML = html.join("");
  }
  function electrical(s, pair) {
    const list = pair ? [pair.a, pair.b] : [s];
    let body = "";
    for (const t of list) {
      const r = t.resistance;
      body += `<div class="row"><span>${escape(t.shape.id)} ${t.via ? "Via抵抗" : "配線抵抗"}</span>${!r ? badge("UNKNOWN") : ""}</div>
     ${r ? `<div class="measure"><b>${unit(r.typ, "Ω", 3)}</b><small>最大 ${fmt(r.high, 3)} Ω　上限 ${fmt(t.model.maxR)} Ω</small>${badge(t.rules.at(-1).state)}</div>` : ""}`;
    }
    if (pair?.capacitance) {
      const c = pair.capacitance;
      body += `<div class="row"><span>${pair.same ? "側壁容量" : "対向容量（平行平板近似）"}</span>
      <strong>${unit(c.typ, "fF", 5)}</strong></div><p class="hint">最小 ${fmt(c.low, 5)} 〜 最大 ${fmt(c.high, 5)} fF</p>`;
    } else if (pair?.capReason) {
      body += `<p class="hint">対向容量　UNKNOWN　${escape(pair.capReason)}</p>`;
    } else if (pair?.same && !pair.a.via) {
      body += '<p class="hint">側壁容量　UNKNOWN　間隔が正で対向する平行な配線に限定しています。</p>';
    }
    return `<div class="sub"><div class="row"><h3>${icon("resistor")}電気特性</h3><small>公称値・矩形近似</small></div><div class="electrical">${body}</div></div>`;
  }
  function evaluatePanel(s, pair) {
    const rows = pair ? pair.rules : s.rules;
    const rules = rows.length
      ? `<div class="sub">
    <div class="row"><h3>制約判定</h3><small>余裕 0 以上で合格</small></div>
    <table class="detail-table"><thead><tr><th>項目</th><th>実値</th><th>要求</th><th>余裕</th><th>判定</th></tr></thead>
    <tbody>${rows
      .map(
        (r) => `<tr><td>${r.stage === "GDR" ? '<span class="flag">GDR</span>' : ""}${r.label}</td>
    <td>${unit(r.value, r.unit, 4)}</td><td>${r.op} ${fmt(r.limit, 4)}</td>
    <td class="${r.state}">${sign(r.margin)}</td><td><span class="tag ${r.state}">${r.state}</span></td></tr>`,
      )
      .join("")}</tbody></table>
    ${pair ? '<p class="hint">単層ごとの制約は「1レイヤー」で確認できます。</p>' : ""}</div>`
      : "";
    return electrical(s, pair) + rules;
  }

  function tracePanel(s, pair) {
    const items = pair ? [pair.a, pair.b] : [s];
    const text = [];
    for (const item of items) {
      const { shape: q, model: m, resistance: r, dims: d, axis } = item;
      text.push(`<p><b>${escape(q.id)}</b>　${escape(q.path.join(" / "))}　${q.layer}<br>
     左下 (${fmt(q.box[0], 6)}, ${fmt(q.box[1], 6)})　右上 (${fmt(q.box[2], 6)}, ${fmt(q.box[3], 6)}) nm</p>`);
      if (!item.width) continue;
      text.push(
        `<code>加工寸法 = 設計寸法 + Bias ± CD<br>${item.via ? "X・Y の両方向に適用" : "短辺に適用。長さは設計値で固定"}<br>${fmt(d[axis])} + (${fmt(m.bias)}) ± ${fmt(m.cd)} nm</code>`,
      );
      if (!r) continue;
      const wh = Analysis.size(item.boxes.typ);
      const formula = item.via
        ? `ρh / (xy) + Rc = ${m.rho} × ${m.thickness} / (${fmt(wh[0])} × ${fmt(wh[1])}) + ${m.contact}`
        : `ρL / (wt) = ${m.rho} × ${fmt(d[1 - axis])} / (${fmt(wh[axis])} × ${m.thickness})`;
      text.push(`<code>R = ${formula} = ${fmt(r.typ, 5)} Ω</code>`);
    }
    if (pair?.range) {
      const { range: r, model: m } = pair;
      if (pair.via) {
        const j = r.limiting % 2;
        const span = Analysis.size(pair.a.boxes.low)[j],
          cut = Analysis.size(pair.b.boxes.high)[j];
        const offset = Math.abs(Analysis.center(pair.a.shape.box)[j] - Analysis.center(pair.b.shape.box)[j]);
        text.push(`<p>最小包囲量は、配線を最小、Via を最大にして両者の中心ずれに Overlay 上限を加算し、4辺の最小値をとります。</p>
       <code>${Analysis.EDGE[r.limiting]}辺 = (${fmt(span)} − ${fmt(cut)}) / 2 − ${fmt(offset)} − ${j ? m.overlayY : m.overlayX} = ${fmt(r.enclosure.low)} nm</code>`);
      }
      text.push(`<p>重なりは各軸の区間の共通部分です。最小面積は両図形を最小にして最も離す条件、最小間隔は両図形を最大にして最も近づける条件です。</p>
      <code>Amin = ${fmt(r.overlap[0].low)} × ${fmt(r.overlap[1].low)} = ${fmt(r.area.low)} nm²</code>`);
      if (pair.capacitance) {
        const formula = pair.same
          ? `ε₀ εr t L / S = ε₀ × ${pair.a.model.epsilon} × ${pair.a.model.thickness} × ${fmt(pair.parallelLength)} / ${fmt(r.distance.typ)}`
          : `ε₀ εr A / d = ε₀ × ${m.epsilon} × ${fmt(r.area.typ)} / ${m.gap}`;
        text.push(
          `<code>C = ${formula} = ${fmt(pair.capacitance.typ, 7)} fF<br>ε₀ = ${Analysis.EPS0} fF/nm</code>`,
        );
      }
    }
    return `<details id="trace-details"><summary>計算式・入力座標・適用条件</summary>
    ${text.join("")}<p>${escape(profile?.source || "工程設定なし")}${dirty() ? "（編集あり）" : ""}</p>
    <p>${escape(layout.reader)}　${escape(layout.name)}　1 DBU = ${fmt(layout.dbu, 8)} nm</p>
    <p>矩形の局所近似。抵抗率は nΩ·m、寸法は nm。接続や周辺配線、フリンジ電界、温度依存性は未評価です。設計判定は元GDSに固定されます。</p>
    </details>`;
  }
  function renderAnalysis(editing = false) {
    const s = scan.singles[a],
      pair = getPair();
    $("dirty").hidden = !dirty();
    $("model-note").textContent = profile
      ? "仮想工程モデル・未校正" + (dirty() ? "　条件を編集中" : "")
      : "設計形状のみ・工程条件未設定";
    $("restore").disabled = !dirty();
    $("export").disabled = !s;
    if (!s) {
      $("insights").innerHTML = info("図形をクリックして解析を開始してください。");
      for (const id of ["parameters", "evaluation", "trace"]) $(id).innerHTML = "";
      return;
    }
    const traceOpen = $("trace-details")?.open;
    const windowOpen = $("feasibility")?.open;
    $("insights").innerHTML = overview(s, pair);
    if ($("feasibility")) $("feasibility").open = !!windowOpen;
    if (!editing) renderParameters(s, pair);
    else
      for (const node of $("parameters").querySelectorAll("[data-range]")) {
        const w = scan.singles[+node.dataset.range].width;
        node.textContent = fmt(w.low) + " 〜 " + fmt(w.high);
      }
    $("evaluation").innerHTML = evaluatePanel(s, pair);
    $("trace").innerHTML = tracePanel(s, pair);
    $("trace-details").open = !!traceOpen;
  }
  function render(editing = false) {
    if (dirty()) edits.set(layout, profile);
    else edits.delete(layout);
    renderCanvas();
    renderList();
    if (!editing) renderSelection();
    renderAnalysis(editing);
  }

  function modal(title, body, buttons = "") {
    $("dialog-content").innerHTML = `<div class="topline"><h2>${escape(title)}</h2>
   <button class="icon-btn" data-action="close" aria-label="閉じる">${icon("close")}</button></div>
   <div class="body">${body}</div>
   <div class="end"><span id="modal-error" class="error" role="alert"></span><span class="spacer"></span>
     ${buttons || '<button data-action="close" class="btn">閉じる</button>'}</div>`;
    if (!$("dialog").open) $("dialog").showModal();
    $("dialog").scrollTop = 0;
  }
  function setVisible(nextHidden) {
    if (nextHidden.size >= palette.size) {
      toast("1つ以上のレイヤーを表示してください");
      return;
    }
    hidden = nextHidden;
    if (hidden.has(shapes[a].layer)) {
      a = b !== null && !hidden.has(shapes[b].layer) ? b : shapes.find((s) => !hidden.has(s.layer)).index;
      b = null;
      mode = "single";
    }
    if (b !== null && hidden.has(shapes[b].layer)) {
      b = null;
      mode = "single";
    }
    hits = [];
    activePoint = null;
    render();
  }
  function visibility() {
    const counts = new Map([...palette.keys()].map((n) => [n, 0]));
    for (const s of shapes) counts.set(s.layer, counts.get(s.layer) + 1);
    modal(
      "レイヤーの表示",
      `<p>任意のレイヤーだけを表示してクリックできます。懸念点は全レイヤーで判定します。</p>
   <h3>${palette.size} レイヤー　<button class="text-btn" data-action="show-all">すべて選択</button></h3>
   <div class="layer-list">${[...palette]
     .map(
       ([layer, color]) => `<div class="row">
     <label><input type="checkbox" value="${layer}" ${hidden.has(layer) ? "" : "checked"}>${swatch(color)}${Analysis.roleOf(profile, layer) || ""} ${layer} <small>(${counts.get(layer)})</small></label>
     <button class="text-btn" data-only="${layer}">単独表示</button></div>`,
     )
     .join("")}</div>`,
      '<button class="btn" data-action="cancel">キャンセル</button><button class="btn primary" data-action="visibility">適用する</button>',
    );
  }
  function help() {
    modal(
      "操作ガイド",
      `<h3>最初に試す操作</h3>
   <ol><li>crossbar.gds の下から2本目の水色の配線 M1-02 をクリック。加工後の幅は 80 〜 100 nm です。</li>
   <li>「2レイヤー」で比較します。クリックした位置の別レイヤーを優先します。Shift＋クリックで V1-03 を指定することもできます。</li>
   <li>「最悪条件」で断面図の辺と平面図の寸法を確認します。Overlay Y を 10 から 2.5 nm に変えると包囲量は 5 nm になります。初期条件で戻せます。</li>
   <li>赤い印または懸念点の行を選択すると、対象の図形と判定条件が表示されます。判定は非表示のレイヤーも含めて計算します。</li></ol>
   <h3>レイアウト操作</h3>
   <p>ドラッグで移動、ホイールまたは ＋ / − でズーム。F で全体、Z で選択にズーム。重なった図形は選択欄の候補ボタンで切り替えられます。2レイヤーでは A を固定し、クリックで B を選びます。同層の図形を2つ選ぶと間隔を確認できます。</p>
   <p>最悪条件では単層は最小寸法、配線と Via は包囲量最小、異層の配線は重なり最小、同層は間隔最小を表示します。白破線は元の設計です。断面図は最悪辺の位置関係を示す模式図です。</p>
   <h3>手元のGDSを開く</h3>
   <p>ボタンまたはドロップで GDS を開きます。大きなファイルや配列は端末内で索引を作成します。ファイル一覧の「大規模デモ」でも試せます。</p>
   <p>配置マップをドラッグするか、左下の座標と幅・高さを入力して「この範囲を開く」を押します。1回の抽出は最大 4,000 図形・80,000 頂点です。「範囲を変更」で同じ索引から別の場所を取り出せます。</p>
   <p>「結果を保存」で作成した JSON は同じ GDS の範囲選択画面で読み込めます。元の範囲、工程設定と選択位置を復元し、計算をやり直します。</p>
   <p>外接枠が触れる図形を切断せずに取得します。配線の抵抗は図形の全長を使用します。範囲外や対象外レイヤーとの間隔、接続、制約は判定できません。</p>
   <p>加工条件のないデータでは「工程設定」でレイヤーを割り当てます。変更はメモリ内のみです。「結果を保存」で工程設定と範囲を含む JSON を保存できます。</p>
   <p>同じ GDS を開いて「工程設定」から結果 JSON を読み込むと、選択図形、クリック座標、表示条件を復元して再計算できます。</p>
   <p>抵抗と重なりの評価は矩形が対象です。自動の Via 関係は設計上1つだけ重なる配線を選びます。接続抽出や実製品の保証には使用できません。モデルは未校正です。</p>
   <h3>データとライセンス</h3>
   <p>初期の2ファイルは架空データです。ほかの3ファイルは SkyWater 提供の SKY130 High Density Digital Standard Cells に由来します。図形データは KLayout で表示用に変換しています。</p>
   <p><a target="_blank" rel="noopener noreferrer" href="https://github.com/google/skywater-pdk-libs-sky130_fd_sc_hd/tree/ac7fb61f06e6470b94e8afdf7c25268f62fbd7b1">SKY130 公開データの出典</a></p>
   <details><summary>Apache License 2.0</summary><pre>${escape(license)}</pre></details>`,
    );
  }
  // Restore only selection metadata from a verified layout. All physical results
  // are recomputed, and shape references survive changes to layer assignments.
  function savedView(data, p) {
    if (
      !(
        (layout.digest && data.gds?.sha256 === layout.digest) ||
        (layout.fingerprint && data.gds?.fingerprint === layout.fingerprint)
      ) ||
      data.gds?.top !== layout.top ||
      data.version !== "PCE-L1/2.0" ||
      !Array.isArray(data.selection) ||
      ![1, 2].includes(data.selection.length) ||
      !["design", "typ", "worst"].includes(data.view)
    )
      return null;
    const original = Analysis.prepare(layout.shapes, p);
    const items = [];
    for (const record of data.selection) {
      const q = record?.shape;
      const target = Number.isInteger(q?.index) ? original[q.index] : null;
      if (
        !target ||
        items.includes(target) ||
        target.layer !== q.layer ||
        target.cell !== q.cell ||
        !Array.isArray(q.box) ||
        q.box.length !== 4 ||
        !target.box.every((v, k) => v === q.box[k])
      )
        return null;
      items.push(target);
    }
    const point = data.point_nm;
    if (
      point != null &&
      (!Array.isArray(point) ||
        point.length !== 2 ||
        !point.every(Number.isFinite) ||
        !items.some((s) => point.every((v, k) => v >= s.box[k] - 2e8 && v <= s.box[k + 2] + 2e8)))
    )
      return null;
    return {
      items,
      point: point ?? null,
      view: data.view,
      criterion: data.criterion === "area" ? "area" : "enclosure",
    };
  }
  function showSettings(initial, result = null) {
    resume = result && savedView(result, initial);
    if (result && !initial && !resume)
      throw Error("工程設定のない結果です。保存時と同じ GDS で読み込んでください。");
    draft = clone(initial || (!result && profile) || demoPreset);
    if ((!profile || result) && !initial) {
      for (const r of Analysis.ROLES) draft.layers[r].layer = null;
    }
    const layers = layout.indexLayers || [...palette.keys()];
    const html = [];
    for (const type of ["layers", "pairs"])
      for (const [key, record] of Object.entries(draft[type])) {
        const mapping =
          type === "layers"
            ? `<div class="fields"><label>GDS レイヤー<select data-mapping="${key}">
      <option value="">未割り当て</option>${layers.map((layer) => `<option ${layer === record.layer ? "selected" : ""} value="${layer}">${layer}</option>`).join("")}
     </select></label></div>`
            : "";
        const fields = Object.keys(record)
          .filter((k) => Object.hasOwn(labels, k))
          .map((k) => `<div class="fields">${input(type + "." + key, record, k)}</div>`)
          .join("");
        html.push(`<div class="block"><h3>${escape(key)}　${type === "pairs" ? "層間条件" : key === "V1" ? "Via" : "配線"}</h3>
      <div class="settings">${mapping}${fields}</div></div>`);
      }
    modal(
      "工程設定",
      `<p>各層に共通の仮定です。Bias と CD は直線配線の幅全体、Via は X・Y 各寸法に適用します。Overlay は層間の相対ずれ上限です。</p>
    <p class="hint">${escape(draft.source)}</p>
    <button class="text-btn" data-action="load-profile">工程設定・解析結果 JSON を読み込む</button><input type="file" accept=".json" id="profile-import" hidden>
    ${
      resume
        ? `<label class="banner"><input type="checkbox" checked id="resume-view">保存した位置と表示条件も復元する（${resume.items.map((q) => escape(q.id)).join(" / ")}）</label>`
        : result
          ? info("同じ GDS と選択箇所を確認できないため、工程設定のみ読み込みます。")
          : ""
    }
    ${initial || result ? '<p class="hint" id="import-note">レイヤーと値を確認して適用してください。結果は再計算します。</p>' : ""}
    <div id="settings-fields">${html.join("")}</div>`,
      '<button class="btn" data-action="cancel">キャンセル</button><button class="btn primary" data-action="apply">適用する</button>',
    );
    $("profile-import").onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        if (f.size > 32 * 1024 * 1024) throw Error("32 MiB 以下の JSON を選択してください");
        const data = JSON.parse(await f.text());
        const result = data?.version === "PCE-L1/2.0" ? data : null;
        const p = result?.profile === null ? null : Analysis.validateProfile(result ? result.profile : data);
        showSettings(p, result);
      } catch (error) {
        $("modal-error").textContent = error.message;
      }
    };
  }
  function assignParam(data, element) {
    const [type, key, field] = element.dataset.param.split(".");
    data[type][key][field] = element.valueAsNumber;
  }
  function applySettings() {
    try {
      for (const el of $("settings-fields").querySelectorAll("input")) {
        if (!el.checkValidity()) {
          el.reportValidity();
          return;
        }
        assignParam(draft, el);
      }
      for (const el of $("settings-fields").querySelectorAll("select"))
        draft.layers[el.dataset.mapping].layer = el.value || null;
      Analysis.validateProfile(draft);
      const restoreView = $("resume-view")?.checked ? resume : null;
      updateProfile(Analysis.ROLES.some((r) => draft.layers[r].layer) ? draft : null, restoreView);
      $("dialog").close();
      toast(restoreView ? "選択位置を復元し、再計算しました" : "工程設定を適用しました");
    } catch (error) {
      $("modal-error").textContent = error.message;
    }
  }
  function updateProfile(next, saved = null) {
    const rawA = saved ? saved.items[0].points : shapes[a]?.points,
      rawB = saved ? saved.items[1]?.points : shapes[b]?.points;
    profile = next;
    compute();
    a = Math.max(
      0,
      shapes.findIndex((s) => s.points === rawA),
    );
    b = shapes.find((s) => s.points === rawB)?.index ?? null;
    mode = b === null ? "single" : "pair";
    hits = [];
    onCanvas.last = null;
    activePoint = saved?.point ?? null;
    filter = "all";
    hidden.clear();
    if (saved) {
      view = saved.view;
      criterion = saved.criterion;
      inspector.scrollTop = 0;
      viewer.fit(shapes);
    }
    render();
    if (activePoint) {
      hits = viewer.itemsAt(activePoint);
      renderSelection();
    }
  }
  function exportResult() {
    const pair = getPair(),
      items = selected();
    const payload = {
      version: "PCE-L1/2.0",
      calibration: "unvalidated",
      units: { length: "nm", resistance: "Ω", capacitance: "fF", area: "nm²" },
      gds: {
        file: layout.name,
        sha256: layout.digest || null,
        fingerprint: layout.fingerprint || null,
        region: layout.region || null,
        reader: layout.reader,
        dbu_nm: layout.dbu,
        top: layout.top,
      },
      profile,
      edited: dirty(),
      mode,
      view,
      criterion: pair?.via ? criterion : null,
      selection: items,
      point_nm: activePoint,
      local_sections_nm: items.map((s) => Analysis.sectionAt(s.shape.points, activePoint)),
      relationship: pair,
      width_window_nm: Analysis.widthWindow(pair, scan.singles),
      issues: scan.issues.map((r) => ({ ...r, ids: r.indices.map((i) => shapes[i].id) })),
      coverage: {
        rules: scan.total,
        unknown: scan.unknown,
        autoPairs: true,
        omittedSpacingIssues: scan.omitted,
        scope: layout.region?.partial ? "selected_region" : "layout",
        loaded: shapes.length,
      },
      validity:
        "Uniform rectangular wires, rectangular vias, independent CD and relative overlay bounds. No net extraction.",
    };
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "PCE_" + items.map((o) => o.shape.id.replace(/\//g, "_")).join("_") + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async function importGds(file) {
    if (!file) return;
    try {
      if (file.size > 256 * 1024) return regions.open(file);
      const buf = await file.arrayBuffer();
      const item = GdsReader.read(buf, file.name);
      if (window.crypto?.subtle) {
        const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
        item.digest = Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
      }
      const match = examples.find((ex) => item.digest && ex.digest === item.digest && ex.profile);
      if (match) item.profile = clone(match.profile);
      examples.push(item);
      openExample(examples.length - 1);
      toast(`${file.name}　${item.shapes.length} 図形を読み込みました`);
    } catch (err) {
      if (err.needsIndex) return regions.open(file);
      modal("GDSを開けません", `<p>${escape(err.message)}</p><p>現在のレイアウトはそのままです。</p>`);
    }
  }

  $("dataset").onchange = (e) => {
    if (e.target.value !== "demo-area") return openExample(+e.target.value);
    e.target.value = String(examples.indexOf(layout));
    const bytes = Uint8Array.from(atob(largeSample), (c) => c.charCodeAt(0));
    regions.open(new File([bytes], "large-array.gds"), true);
  };
  $("change-region").onclick = () => regions.reopen(layout);
  $("focus-region").onclick = () => viewer.fitArea(layout.region.box_nm);
  $("markers").onclick = () => {
    markers = !markers;
    $("markers").setAttribute("aria-pressed", String(markers));
    renderCanvas();
  };
  $("open").onclick = () => $("import").click();
  $("import").onchange = (e) => {
    importGds(e.target.files[0]);
    e.target.value = "";
  };
  $("restore").onclick = () => {
    updateProfile(clone(layout.profile));
    toast("初期条件に戻しました");
  };
  $("help").onclick = help;
  $("visibility").onclick = visibility;
  $("settings").onclick = () => showSettings();
  $("export").onclick = exportResult;
  $("zoom-in").onclick = () => viewer.zoom(1.35);
  $("zoom-out").onclick = () => viewer.zoom(1 / 1.35);
  $("focus").onclick = () =>
    viewer.fitSelection(
      selected().map((o) => o.shape),
      activePoint,
    );
  $("fit").onclick = () => {
    viewer.fit(shapes);
    renderCanvas();
  };
  $("view-mode").onclick = (e) => {
    const cmd = e.target.closest("[data-view]");
    if (cmd) {
      view = cmd.dataset.view;
      renderCanvas();
    }
  };
  $("selection-mode").onclick = (e) => {
    const cmd = e.target.closest("[data-mode]");
    if (!cmd) return;
    mode = cmd.dataset.mode;
    criterion = "enclosure";
    if (mode === "single") b = null;
    else if (a !== null && b === null) b = preferredPartner(a);
    if (!hits.includes(a)) {
      hits = [];
      activePoint = null;
    }
    onCanvas.last = null;
    render();
  };
  $("selected").onchange = (e) => {
    if (e.target.id === "pick-A" || e.target.id === "pick-B") pick(+e.target.value, e.target.id === "pick-B");
  };
  $("selected").onclick = (e) => {
    const el = e.target.closest("[data-hit]");
    if (!el) return;
    const i = +el.dataset.hit;
    if (mode === "pair" && i === a) return;
    pick(i, mode === "pair", true);
  };
  $("layers").onclick = (e) => {
    const layer = e.target.closest("[data-layer]")?.dataset.layer;
    if (!layer) return;
    const next = new Set(hidden);
    if (hidden.has(layer)) next.delete(layer);
    else next.add(layer);
    setVisible(next);
  };
  $("list-tabs").onclick = (e) => {
    const el = e.target.closest("[data-list]");
    if (!el) return;
    list = el.dataset.list;
    filter = "all";
    listPage = 0;
    $("list").scrollTop = 0;
    renderList();
  };
  $("filter").onchange = (e) => {
    filter = e.target.value;
    listPage = 0;
    $("list").scrollTop = 0;
    renderList();
  };
  $("list-page").onchange = (e) => {
    listPage = +e.target.value;
    $("list").scrollTop = 0;
    renderList();
  };
  function activateRow(e) {
    const r = e.target.closest("[data-row]");
    if (!r) return;
    if (list === "issues") view = r.dataset.stage === "加工後" ? "worst" : "design";
    navigate(r.dataset.row.split(",").map(Number), r.dataset.metric);
  }
  $("list").onclick = activateRow;
  $("list").onkeydown = (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      activateRow(e);
    }
  };
  $("parameters").oninput = (e) => {
    const el = e.target;
    if (!el.dataset.param) return;
    el.setCustomValidity("");
    if (!el.checkValidity()) return;
    const next = clone(profile);
    assignParam(next, el);
    try {
      profile = Analysis.validateProfile(next);
    } catch (error) {
      el.setCustomValidity(error.message);
      return;
    }
    scan = Analysis.scan(shapes, profile, layout.region);
    render(true);
  };
  $("parameters").onfocusout = (e) => {
    const el = e.target;
    if (el.dataset.param && !el.checkValidity()) {
      const [type, key, field] = el.dataset.param.split(".");
      toast(el.validationMessage);
      el.value = profile[type][key][field];
      el.setCustomValidity("");
    }
  };
  document.addEventListener("click", (e) => {
    const cmd = e.target.closest("[data-action]")?.dataset.action;
    const only = e.target.closest("[data-only]")?.dataset.only;
    if (only) {
      setVisible(new Set([...palette.keys()].filter((k) => k !== only)));
      $("dialog").close();
    }
    if (cmd === "show-all")
      for (const el of document.querySelectorAll(".layer-list input")) el.checked = true;
    if (cmd === "visibility") {
      const next = new Set(
        [...document.querySelectorAll(".layer-list input:not(:checked)")].map((el) => el.value),
      );
      if (next.size >= palette.size) {
        $("modal-error").textContent = "レイヤーを選択してください";
        return;
      }
      setVisible(next);
      $("dialog").close();
    }
    if (cmd === "close" || cmd === "cancel") $("dialog").close();
    if (cmd === "apply") applySettings();
    if (cmd === "settings") showSettings();
    if (cmd === "criterion") {
      criterion = criterion === "area" ? "enclosure" : "area";
      view = "worst";
      render();
    }
    if (cmd === "load-profile") $("profile-import").click();
  });
  document.addEventListener("keydown", (e) => {
    if (
      $("dialog").open ||
      regions.isOpen() ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      ["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)
    )
      return;
    const k = e.key.toLowerCase();
    if (k === "f") $("fit").click();
    else if (k === "z") $("focus").click();
    else if (k === "+" || k === "=") $("zoom-in").click();
    else if (k === "-") $("zoom-out").click();
    else if (k === "escape") {
      mode = "single";
      b = null;
      hits = [];
      render();
    } else if (e.target === $("canvas") && k.startsWith("arrow")) {
      e.preventDefault();
      viewer.pan(
        k === "arrowleft" ? 35 : k === "arrowright" ? -35 : 0,
        k === "arrowup" ? 35 : k === "arrowdown" ? -35 : 0,
      );
    }
  });
  document.addEventListener("dragover", (e) => {
    e.preventDefault();
    if (!$("dialog").open && !regions.isOpen()) $("drop").hidden = false;
  });
  document.addEventListener("dragleave", (e) => {
    if (!e.relatedTarget) $("drop").hidden = true;
  });
  document.addEventListener("drop", (e) => {
    e.preventDefault();
    $("drop").hidden = true;
    if (!$("dialog").open && !regions.isOpen()) importGds(e.dataTransfer.files[0]);
  });
  try {
    openExample(0);
  } catch (error) {
    openExample(1);
    modal("工程設定を確認してください", "<p>" + escape(error.message) + "</p>");
  }
})();
