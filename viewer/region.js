"use strict";
const RegionPicker = (() => {
  const $ = (id) => document.getElementById("region-" + id);
  const count = (n) => n.toLocaleString("ja-JP") + (n >= Number.MAX_SAFE_INTEGER ? " 以上" : "");
  const number = (v, d = 8) => +v.toFixed(d);
  const display = (nm) => (Math.abs(nm) >= 1000 ? number(nm / 1000, 4) + " µm" : number(nm, 3) + " nm");
  const size = (n) =>
    n >= 2 ** 30
      ? (n / 2 ** 30).toFixed(2) + " GiB"
      : n >= 2 ** 20
        ? (n / 2 ** 20).toFixed(1) + " MiB"
        : (n / 1024).toFixed(1) + " KiB";
  const width = (b) => b[2] - b[0],
    height = (b) => b[3] - b[1];
  const centered = (x, y, w, h) => [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
  const middle = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];

  function session(file, progress) {
    const src = ["reader-code", "spatial-code", "worker-code"].map(
      (id) => document.getElementById(id).textContent,
    );
    const url = URL.createObjectURL(new Blob(src, { type: "text/javascript" }));
    let worker;
    try {
      worker = new Worker(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    const requests = new Map();
    let serial = 0,
      finished = false;
    function stop(message = "キャンセルしました") {
      finished = true;
      worker.terminate();
      for (const { reject } of requests.values()) reject(new Error(message));
      requests.clear();
    }
    worker.onerror = (e) => {
      e.preventDefault();
      stop("読み込み処理が停止しました。ファイルを開き直してください。");
    };
    worker.onmessage = ({ data }) => {
      if (data.progress != null) {
        progress(data.progress);
        return;
      }
      const q = requests.get(data.id);
      if (!q) return;
      requests.delete(data.id);
      if (data.error) q.reject(Object.assign(new Error(data.error), { code: data.code }));
      else q.resolve(data.result);
    };
    function call(op, payload) {
      return new Promise((resolve, reject) => {
        if (finished) return reject(new Error("ファイルを開き直してください"));
        const id = ++serial;
        requests.set(id, { resolve, reject });
        worker.postMessage({ op, id, payload });
      });
    }
    return { call, stop, ready: call("open", file) };
  }

  function create(onSelect, sampleDigest) {
    const dialog = $("dialog"),
      surface = $("map"),
      context = surface.getContext("2d");
    const heat = document.createElement("canvas");
    const inputs = ["x", "y", "w", "h"].map($);
    let current = null,
      pending = null,
      top,
      box,
      view,
      heatView,
      grab,
      replay;
    let queryID = 0,
      imageID = 0,
      unit = 1,
      loading = false,
      probeTimer,
      drawTimer;
    const layerBoxes = () => Array.from($("layers").querySelectorAll("input"));
    function status(text, error = false) {
      $("status").textContent = text;
      $("status").classList.toggle("error", error);
    }
    function invalidate() {
      clearTimeout(probeTimer);
      clearTimeout(drawTimer);
      queryID++;
      imageID++;
      grab = null;
      $("apply").disabled = true;
    }
    function dismiss() {
      invalidate();
      replay = null;
      $("ui").inert = false;
      const previous = pending;
      pending = null;
      if (previous && previous !== current) previous.stop();
      dialog.close();
    }
    $("dismiss").onclick = $("cancel").onclick = dismiss;
    dialog.oncancel = (e) => {
      e.preventDefault();
      dismiss();
    };
    function options() {
      const choices = layerBoxes()
        .filter((el) => el.checked)
        .map((el) => el.value);
      if (!choices.length) throw Error("レイヤーを 1 つ以上選んでください。");
      if (!box || !box.every(Number.isFinite) || width(box) <= 0 || height(box) <= 0)
        throw Error("左下の座標と正の幅・高さを指定してください。");
      return {
        top: top.name,
        box: box.slice(),
        layers: choices.length === pending.meta.layers.length ? null : choices,
      };
    }
    function check() {
      replay = null;
      $("replay-note").hidden = true;
      const serial = ++queryID;
      clearTimeout(probeTimer);
      $("apply").disabled = true;
      if (loading) return;
      status("範囲を確認中…");
      probeTimer = setTimeout(async () => {
        try {
          const result = await pending.call("probe", options());
          if (serial !== queryID) return;
          if (result.dense)
            status("抽出上限は 4,000 図形です。範囲を狭めるか、レイヤーを絞ってください。", true);
          else if (!result.count) status("図形がありません。範囲や対象レイヤーを変更してください。", true);
          else {
            status(count(result.count) + " 図形を抽出　図形の全長を保持");
            $("apply").disabled = false;
          }
        } catch (e) {
          if (serial === queryID) status(e.message, true);
        }
      }, 75);
    }
    function setBox(b, write = true) {
      box = b?.every((v) => Number.isFinite(v) && Math.abs(v) <= 1e13) ? b.map((v) => number(v)) : null;
      if (box && (width(box) <= 0 || height(box) <= 0)) box = null;
      if (write && box) {
        const values = [box[0], box[1], width(box), height(box)];
        inputs.forEach((el, i) => (el.value = number(values[i] / unit, 11)));
      }
      paint();
      check();
    }
    function edit() {
      const [x, y, w, h] = inputs.map((el) => el.valueAsNumber * unit);
      const valid = [x, y, w, h].every(Number.isFinite) && w > 0 && h > 0;
      setBox(valid ? [x, y, x + w, y + h] : null, false);
    }
    inputs.forEach((el) => {
      el.oninput = edit;
      el.onchange = () => {
        if (box && view && (box[2] < view[0] || box[0] > view[2] || box[3] < view[1] || box[1] > view[3]))
          focus();
      };
    });
    $("unit").onchange = () => {
      unit = +$("unit").value;
      if (box) setBox(box);
      else edit();
    };
    function transform() {
      const w = surface.clientWidth,
        h = surface.clientHeight;
      const scale = Math.min(w / width(view), h / height(view));
      const [x, y] = middle(view);
      return {
        w,
        h,
        scale,
        toScreen: (u, v) => [w / 2 + (u - x) * scale, h / 2 - (v - y) * scale],
        toLayout: (i, j) => [x + (i - w / 2) / scale, y - (j - h / 2) / scale],
      };
    }
    function paint() {
      if (!view || !dialog.open || $("ui").hidden || !surface.clientWidth) return;
      const { w, h, toScreen, scale } = transform(),
        ctx = context;
      const dpi = Math.min(devicePixelRatio || 1, 2);
      surface.width = Math.round(w * dpi);
      surface.height = Math.round(h * dpi);
      ctx.scale(dpi, dpi);
      ctx.fillStyle = "#0d1b30";
      ctx.fillRect(0, 0, w, h);
      const [ox, oy] = toScreen(0, 0);
      const grid = 10 ** Math.floor(Math.log10(75 / scale));
      const step = grid * ([1, 2, 5, 10].find((n) => grid * n * scale >= 42) || 10) * scale;
      ctx.lineWidth = 1;
      ctx.strokeStyle = "#20354e";
      ctx.beginPath();
      for (let x = ox % step; x < w; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let y = oy % step; y < h; y += step) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();
      const screenBox = (b) => [...toScreen(b[0], b[3]), width(b) * scale, height(b) * scale];
      if (heatView) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(heat, ...screenBox(heatView));
      }
      ctx.strokeStyle = "#74b9da";
      ctx.lineWidth = 1;
      ctx.strokeRect(...screenBox(top.box));
      if (box) {
        const [x, y, u, v] = screenBox(box);
        ctx.strokeStyle = "#ffca63";
        ctx.lineWidth = 2;
        ctx.fillStyle = "#ffcd5433";
        ctx.fillRect(x, y, u, v);
        ctx.strokeRect(x, y, u, v);
        ctx.fillStyle = "#ffdc8d";
        if (Math.min(u, v) < 12) {
          const cx = x + u / 2,
            cy = y + v / 2;
          ctx.beginPath();
          ctx.arc(cx, cy, 8, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillRect(cx - 14, cy - 1, 28, 2);
          ctx.fillRect(cx - 1, cy - 14, 2, 28);
        } else for (const i of [x, x + u]) for (const j of [y, y + v]) ctx.fillRect(i - 3, j - 3, 6, 6);
      }
      $("scale").textContent = "1 目盛  " + display(step / scale);
    }
    new ResizeObserver(paint).observe(surface);

    function setView(b, margin = 1) {
      const [x, y] = middle(b);
      const aspect = (surface.clientWidth || 500) / (surface.clientHeight || 325);
      const w = Math.max(width(b), height(b) * aspect, pending.meta.dbu * 5) * margin;
      view = centered(x, y, w, w / aspect);
      paint();
      const serial = ++imageID;
      clearTimeout(drawTimer);
      drawTimer = setTimeout(async () => {
        try {
          const snapshot = view.slice();
          const map = await pending.call("preview", { top: top.name, box: snapshot });
          if (serial !== imageID) return;
          const { width: w, height: h, peak, values } = map;
          heat.width = w;
          heat.height = h;
          const ctx = heat.getContext("2d"),
            image = ctx.createImageData(w, h);
          for (let j = 0; j < values.length; j++) {
            const v = values[j];
            if (v <= Math.max(peak * 1e-11, 0)) continue;
            const f = Math.pow(v / peak, 0.28),
              i = j * 4;
            image.data[i] = 48 + 17 * f;
            image.data[i + 1] = 144 + 90 * f;
            image.data[i + 2] = 225;
            image.data[i + 3] = 85 + 100 * f;
          }
          ctx.putImageData(image, 0, 0);
          heatView = snapshot;
          $("legend").textContent = map.approximate ? "配置分布・概略（全層）" : "図形の外接枠（全層）";
          paint();
        } catch (e) {
          if (serial === imageID) status(e.message, true);
        }
      }, 55);
    }
    function zoom(k, anchor) {
      const next = view.map((v, i) => anchor[i % 2] + (v - anchor[i % 2]) * k);
      if (
        k > 1 &&
        width(next) >
          Math.max(width(top.box), (height(top.box) * surface.clientWidth) / surface.clientHeight) * 1.35
      )
        setView(top.box, 1.13);
      else setView(next);
    }
    const focus = () => {
      if (box) setView(box, 2.1);
    };
    surface.ondblclick = focus;
    $("fit").onclick = () => setView(top.box, 1.13);
    $("focus").onclick = focus;
    $("zoom-in").onclick = () => zoom(0.5, middle(view));
    $("zoom-out").onclick = () => zoom(2, middle(view));
    function resize(factor) {
      if (!box) return;
      const [x, y] = middle(box);
      setBox(centered(x, y, width(box) * factor, height(box) * factor));
      focus();
    }
    $("half").onclick = () => resize(0.5);
    $("double").onclick = () => resize(2);
    const scenePoint = (e) => {
      const bounds = surface.getBoundingClientRect();
      return transform().toLayout(e.clientX - bounds.left, e.clientY - bounds.top);
    };
    surface.onwheel = (e) => {
      e.preventDefault();
      zoom(e.deltaY < 0 ? 0.67 : 1.5, scenePoint(e));
    };
    surface.onpointerdown = (e) => {
      if (e.button !== 0 || grab) return;
      surface.setPointerCapture(e.pointerId);
      grab = { start: scenePoint(e), id: e.pointerId, display: [e.clientX, e.clientY], previous: box };
    };
    surface.onpointermove = (e) => {
      const [x, y] = scenePoint(e);
      $("pos").textContent = `X ${number(x / unit, 5)}　Y ${number(y / unit, 5)} ${unit === 1 ? "nm" : "µm"}`;
      if (!grab || e.pointerId !== grab.id) return;
      const [l, b] = grab.start;
      if (Math.abs(e.clientX - grab.display[0]) > 3 && Math.abs(e.clientY - grab.display[1]) > 3) {
        grab.moved = true;
        setBox([Math.min(l, x), Math.min(b, y), Math.max(l, x), Math.max(b, y)]);
      }
    };
    surface.onpointerup = (e) => {
      if (!grab || e.pointerId !== grab.id) return;
      if (!grab.moved) {
        const [x, y] = scenePoint(e),
          b = box || view;
        setBox(centered(x, y, width(b), height(b)));
      }
      grab = null;
    };
    surface.onpointercancel = () => {
      if (grab) setBox(grab.previous);
      grab = null;
    };
    surface.onkeydown = (e) => {
      if (!box) return;
      const offset = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
      if (!offset) return;
      e.preventDefault();
      const d = [width(box) * offset[0], height(box) * offset[1]];
      setBox(box.map((v, i) => v + d[i % 2]));
      focus();
    };

    function firstBox() {
      if (top.count <= GdsReader.MAX_SHAPES) return top.box.slice();
      if (pending.sample) return [0, 0, 1640, 1000];
      const b = top.box,
        s = top.seed;
      const typical = Math.sqrt((width(b) * height(b) * 48) / top.count);
      const w = Math.min(width(b), Math.max(width(s), typical));
      const h = Math.min(height(b), Math.max(height(s), typical * 0.75));
      const x = Math.min(b[2] - w, Math.max(b[0], middle(s)[0] - w / 2));
      const y = Math.min(b[3] - h, Math.max(b[1], middle(s)[1] - h / 2));
      return [x, y, x + w, y + h];
    }
    function chooseTop(b) {
      top = pending.meta.tops[+$("top").value];
      heatView = null;
      const m = pending.meta;
      $("meta").textContent = `${size(m.bytes)} · ${count(m.cells)} セル · 展開後 ${count(top.count)} 図形`;
      $("pos").textContent = "";
      setBox(b || firstBox());
      if (width(box) < 0.03 * width(top.box) || height(box) < 0.03 * height(top.box)) focus();
      else setView(top.box, 1.13);
    }
    $("top").onchange = () => chooseTop();
    $("first").onclick = () => {
      setBox(firstBox());
      focus();
    };
    $("layers").onchange = check;
    for (const key of ["all", "clear"])
      $(key).onclick = () => {
        for (const el of layerBoxes()) el.checked = key === "all";
        check();
      };
    function setup(area, topName = pending.item?.top) {
      const meta = pending.meta;
      $("file").textContent = meta.name;
      $("file").title = meta.name;
      $("top").replaceChildren(...meta.tops.map((t, i) => new Option(t.name, i)));
      $("top").value = String(
        Math.max(
          0,
          meta.tops.findIndex((t) => t.name === topName),
        ),
      );
      const entries = meta.layers.slice().sort((x, y) => x.localeCompare(y, "en", { numeric: true }));
      const selected = area?.layers ? new Set(area.layers) : null;
      $("layers").replaceChildren(
        ...entries.map((layer) => {
          const label = document.createElement("label"),
            el = document.createElement("input");
          el.type = "checkbox";
          el.value = layer;
          el.checked = !selected || selected.has(layer);
          label.append(el, layer);
          return label;
        }),
      );
      $("busy").hidden = true;
      $("ui").hidden = false;
      dialog.classList.add("ready");
      $("apply").hidden = false;
      $("replay").disabled = !meta.fingerprint;
      $("replay").title = !meta.fingerprint
        ? "この実行環境ではファイルを照合できません"
        : "同じ GDS の結果を読み込む";
      loading = false;
      chooseTop(area?.box_nm);
      dialog.scrollTop = 0;
    }
    $("replay").onclick = () => $("json").click();
    $("json").onchange = async (e) => {
      const file = e.target.files[0],
        task = pending;
      e.target.value = "";
      if (!file || !task || loading) return;
      try {
        if (file.size > 32 * 1024 * 1024) throw Error("32 MiB 以内の結果 JSON を選択してください。");
        const data = JSON.parse(await file.text());
        if (pending !== task || loading) return;
        const { gds } = data,
          m = task.meta;
        if (data.version !== "PCE-L1/2.0" || !gds?.region)
          throw Error("範囲情報を含む解析結果を指定してください。");
        if (!m.fingerprint || (gds.fingerprint !== m.fingerprint && "sha256:" + gds.sha256 !== m.fingerprint))
          throw Error("保存時と同じ GDS で読み込んでください。");
        const { box_nm: b, layers } = gds.region;
        if (
          !m.tops.some((t) => t.name === gds.top) ||
          !Array.isArray(b) ||
          b.length !== 4 ||
          !b.every((v) => Number.isFinite(v) && Math.abs(v) <= 1e13) ||
          number(width(b)) <= 0 ||
          number(height(b)) <= 0 ||
          (layers != null &&
            (!Array.isArray(layers) || !layers.length || !layers.every((k) => m.layers.includes(k))))
        )
          throw Error("保存した範囲またはレイヤーが不正です。");
        if (data.profile !== null) Analysis.validateProfile(data.profile);
        setup(gds.region, gds.top);
        replay = data;
        $("replay-note").hidden = false;
        $("parameters").checked = true;
      } catch (err) {
        if (pending === task) status(err.message, true);
      }
    };
    async function open(file, sample = false) {
      if (dialog.open) return;
      invalidate();
      pending = null;
      top = box = view = heatView = null;
      loading = true;
      $("busy").hidden = false;
      $("ui").hidden = true;
      dialog.classList.remove("ready");
      $("apply").hidden = true;
      $("progress").value = 0;
      $("pct").textContent = "0%";
      $("file").textContent = file.name;
      $("file").title = file.name;
      $("meta").textContent = size(file.size);
      status("ファイルはこの端末内で処理します。");
      dialog.showModal();
      let task;
      try {
        task = session(file, (v) => {
          if (pending !== task) return;
          $("progress").value = v;
          $("pct").textContent = Math.floor(100 * v) + "%";
        });
        pending = task;
        task.sample = sample;
        task.meta = await task.ready;
        if (task.sample && !task.meta.fingerprint) task.meta.fingerprint = "sha256:" + sampleDigest;
        if (task !== pending) return;
        setup();
      } catch (e) {
        if (task && task !== pending) return;
        task?.stop();
        pending = null;
        $("busy").hidden = true;
        status(e.message, true);
      }
    }
    function reopen(item) {
      if (dialog.open || current?.item !== item) return;
      invalidate();
      pending = current;
      view = null;
      dialog.showModal();
      setup(item.region);
    }
    $("apply").onclick = async () => {
      if (loading || $("apply").disabled) return;
      const task = pending;
      const id = ++queryID;
      loading = true;
      $("apply").disabled = true;
      $("ui").inert = true;
      status("選択した範囲を読み込んでいます…");
      try {
        const result = await task.call("extract", options());
        if (id !== queryID) return;
        const isChange = task === current;
        if (task.sample && !result.digest) result.digest = sampleDigest;
        onSelect(result, {
          sample: task.sample,
          previous: current?.item,
          isChange,
          layers: task.meta.layers,
          snapshot: $("parameters").checked ? replay : null,
        });
        if (!isChange) current?.stop();
        current = task;
        current.item = result;
        dismiss();
      } catch (e) {
        if (id === queryID) {
          status(e.message, true);
          $("apply").disabled = false;
        }
      } finally {
        loading = false;
        $("ui").inert = false;
      }
    };
    return { open, reopen, isOpen: () => dialog.open };
  }
  return { create };
})();
