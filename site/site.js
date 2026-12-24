// What moves and answers on the page. It asks no server, stores nothing, and everything on the page reads without it.
// It all stands still for someone whose system asks for less motion, and after "stop" in the terminal.
"use strict";
{
  /** The Eye of Ra, from the logo: build.mjs puts it here. */
  const EYE = { eye: "", pupil: "" };
  const root = document.documentElement;
  const $ = (q, at = document) => at.querySelector(q);
  const $$ = (q, at = document) => [...at.querySelectorAll(q)];
  const make = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? "", className: cls ?? "" });
  root.classList.add("js");

  // --- stop everything ---------------------------------------------------------------------------
  let stopped = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const halls = [];
  const setStopped = (to) => {
    stopped = to;
    root.classList.toggle("stopped", to);
    for (const s of $$(".rolled")) s.classList.remove("rolled");
    night.wake();
    for (const wake of halls) wake();
  };

  // --- the night: a wall of signs, the eye that opens in it, and the candles ------------------------
  // Dark at first, with a few lights that wander over the wall. The wall shakes, the eye opens, the lights fly to the
  // candles and light them, and the wind comes in. After that the eye goes to the top of the page and stays there.
  const SIGNS = [
    "M5 5V10M2.4 6.4H7.6M5 5C2.6 3.4 3 .4 5 .4S7.4 3.4 5 5", // life
    "M1 5a4 4 0 1 0 8 0a4 4 0 1 0-8 0M4.6 5h.8", // the sun
    "M.4 5Q5 .6 9.6 5Q5 9 .4 5M5 4V6", // eye
    "M0 4L2 2L4 4L6 2L8 4L10 2M0 8L2 6L4 8L6 6L8 8L10 6", // water
    "M4 10V2.4Q5.4 0 7 2.4V6.4H4", // reed
    "M1 7.4Q5 0 9 7.4Z", // bread
    "M1 9V1.6H9V9H6.4V5.4", // house
    "M5 1L9.6 9H.4Z", // pyramid
    "M3 10H7M5 10V3M2.4 3H7.6M2.4 5H7.6M3 1H7", // djed
    "M.6 3.6H9.4Q8.6 9 5 9T.6 3.6", // basket
    ..."01{}<>/#$@&%=+*;?A",
  ];
  /** So many of them are strewn over the wall; the letters after them stand in one place only, for who comes by with a light. */
  const STREWN = SIGNS.length;
  SIGNS.push(..."ECHOM");
  /** Pigments as they are left on a wall after some thousand years; the last one is the eye's. */
  const PIGMENTS = ["#c9a36a", "#b0644a", "#6f9a83", "#6a8ba6", "#d6c39a", "#f6e6bd"];
  const LEVELS = 8;
  const FIRE = ["#6e2a16", "#a34a1e", "#d07a2e", "#efb353", "#ffe3a0", "#fff6da"];
  const [WAKES, SHAKES, OPENS, SPEAKS, BURNS, STILL, OVER] = [0.2, 2.5, 4, 4.9, 5.1, 5.5, 8];

  const night = (() => {
    const hero = $(".hero");
    const [wall, sky, perch] = [$(".wall"), $(".gaze"), $(".perch")];
    const [g, e] = [wall.getContext("2d"), sky.getContext("2d")];
    const [eye, pupil] = [new Path2D(EYE.eye), new Path2D(EYE.pupil)];
    const rtl = document.dir === "rtl";
    const EDGE = 16; // the wall is larger than the window by this much on each side, as it shakes
    const CELL = 15;
    const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
    const ease = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
    const chance = (a, b) => a + Math.random() * (b - a);

    let stone, lamp, blocks, shards, kept, altar, melts, W, H, high, ratio, cols, rows, sheet, px, sign, tone, worn, candles, from, dock, count, lines;
    let start = null; // when the night began, in seconds
    let t = 0;
    let gaze = [0, 0];
    let mouse = null;
    let push = 0;
    let blink = 0;
    let ring = null;
    let sand = [];
    let thud = 0; // a block has been struck
    const gold = new Set(); // signs in the hollows behind the blocks
    let going = false;
    let last = 0;
    let shown = "";
    const wander = [[0.16, 0.3], [0.72, 0.24], [0.42, 0.62], [0.88, 0.66], [0.1, 0.82], [0.52, 0.16], [0.68, 0.86]];

    /** Nothing to wait for: the reader came from another page of the site, came back to a place in it, or wants no motion. */
    const ready = () => stopped || scrollY > 40 || location.hash.length > 1 || (document.referrer && new URL(document.referrer).origin === location.origin);
    /** Until the wall stands still again nobody gets past it: the page does not scroll, and nothing on it can be reached. */
    const hold = (on) => {
      root.classList.toggle("held", on);
      for (const part of $$("header, main, footer")) part.inert = on;
    };
    const finish = () => {
      if (t < OVER) start = performance.now() / 1000 - OVER;
      root.classList.remove("night");
      hold(false);
    };
    /** The reader's own wish to go on. */
    const skip = () => t > STILL && t < OVER && finish();

    const size = () => {
      [W, H] = [root.clientWidth, innerHeight];
      high = wall.clientHeight - 2 * EDGE;
      ratio = Math.min(2, devicePixelRatio || 1);
      for (const [c, w, h] of [[wall, W + 2 * EDGE, high + 2 * EDGE], [sky, W, H]]) [c.width, c.height] = [Math.round(w * ratio), Math.round(h * ratio)];
      const wide = W > 960;
      const box = hero.getBoundingClientRect();
      const [top, bottom] = [box.top + scrollY, box.bottom + scrollY];
      const words = $("div", hero).getBoundingClientRect();
      // The eye has the room the words leave: beside them on a wide page, above them on a narrow one.
      const w = wide ? Math.min(W * 0.46, (bottom - top - 190) * 1.09) : Math.min(W * 0.82, (words.top + scrollY - top - 70) * 1.09, 520);
      from = { w, x: wide ? W * 0.68 : W * 0.47, y: wide ? top + 30 + w * 0.455 : top + 14 + w * 0.455 };
      const p = perch.getBoundingClientRect();
      dock = { w: p.width, x: p.left + p.width / 2, y: p.top + p.height / 2 };
      count = wide ? 78 : 54;
      lines = Math.ceil((count * 720) / 790);

      // Candles: some stand below the eye and go with it, some are fixed to the side of the page and stay.
      const ground = wide ? bottom - 46 : words.top + scrollY - 30;
      altar = wide ? { x: W * 0.53, y: ground } : null;
      candles = wide
        ? [[0.565, 58, 1.1], [0.635, 112, 1.4], [0.7, 40, 1], [0.79, 74, 1.25], [0.86, 124, 1.45]].map(([x, wax, s]) => ({ x: W * x, y: ground, wax, s, goes: true }))
        : [[W - 30, 74, 0.8], [W - 64, 34, 0.7], [28, 48, 0.7]].map(([x, wax, s]) => ({ x, y: ground, wax, s, goes: true }));
      if (wide) for (const [y, wax] of [[0.4, 84], [0.69, 104], [0.955, 128]]) candles.push({ x: W - 54, y: H * y, wax, s: 1.2 });
      else for (const y of [0.3, 0.75]) candles.push({ x: W + 14, y: H * y, wax: 0, s: 0.9, bare: true });
      for (const c of candles) if (rtl) c.x = W - c.x;
      if (rtl) from.x = W - from.x;

      cols = Math.ceil((W + 2 * EDGE) / CELL);
      rows = Math.ceil((high + 2 * EDGE) / CELL);
      px = Math.round(CELL * ratio);
      sheet = Object.assign(document.createElement("canvas"), { width: SIGNS.length * px, height: LEVELS * PIGMENTS.length * px });
      const s = sheet.getContext("2d");
      s.font = '700 8.6px "JetBrains Mono", monospace';
      [s.textAlign, s.textBaseline] = ["center", "middle"];
      PIGMENTS.forEach((colour, c) => {
        for (let l = 0; l < LEVELS; l++)
          SIGNS.forEach((p, i) => {
            s.setTransform((px * 0.8) / 10, 0, 0, (px * 0.8) / 10, (i + 0.1) * px, (c * LEVELS + l + 0.1) * px);
            s.globalAlpha = ((l + 1) / LEVELS) ** 1.3;
            s.strokeStyle = s.fillStyle = colour;
            s.lineWidth = 1.15;
            if (p.length > 1) s.stroke(new Path2D(p));
            else s.fillText(p, 5, 5.4);
          });
      });
      const n = cols * rows;
      sign = Uint8Array.from({ length: n }, () => Math.random() * STREWN);
      // Written in columns, with a bare one between; most of it in ochre, some in the other colours.
      const column = Array.from({ length: cols }, () => (Math.random() < 0.55 ? 0 : 1 + Math.floor(Math.random() * 4)));
      tone = Uint8Array.from({ length: n }, (_, i) => (Math.random() < 0.8 ? column[i % cols] : Math.random() * 5));
      worn = Float32Array.from({ length: n }, (_, i) => (i % cols % 5 === 4 || Math.random() < 0.12 ? 0 : chance(0.45, 1)));
      kept = new Set([..."ECCE HOMO"].map((c, i) => {
        const at = (Math.floor((H * 0.2 + EDGE) / CELL) + i) * cols + Math.floor(((rtl ? 0.84 : 0.16) * W) / CELL);
        sign[at] = Math.max(0, SIGNS.indexOf(c));
        [tone[at], worn[at]] = [0, c === " " ? 0 : 0.95];
        return at;
      }));
      gold.clear();
      build();
      shown = "";
    };

    // --- the wall itself: blocks of stone, as in a pyramid, that crack and break where they are struck ---
    const build = () => {
      const make = (w, h) => Object.assign(document.createElement("canvas"), { width: Math.ceil(w), height: Math.ceil(h) });
      [stone, lamp] = [make((W + 2 * EDGE) * ratio, (high + 2 * EDGE) * ratio), make((W + 2 * EDGE) / 10, (high + 2 * EDGE) / 10)];
      const s = stone.getContext("2d");
      s.setTransform(ratio, 0, 0, ratio, EDGE * ratio, EDGE * ratio);
      s.fillStyle = "#2a1f14";
      s.fillRect(-EDGE, -EDGE, W + 2 * EDGE, high + 2 * EDGE);
      blocks = [];
      const tall = W > 960 ? 98 : 74;
      for (let y = -EDGE - 20, row = 0; y < high + EDGE; row++) {
        const h = tall * chance(0.86, 1.14);
        for (let x = -EDGE - chance(10, 120); x < W + EDGE; ) {
          const w = tall * chance(1.35, 2.5);
          blocks.push({ x: x + 1.5, y: y + 1.5, w: w - 3, h: h - 3, hits: 0 });
          x += w;
        }
        y += h;
      }
      for (const b of blocks) {
        // The edges have been worn by the years: no side is quite straight.
        const p = new Path2D();
        const side = (x0, y0, x1, y1) => {
          const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / 17));
          for (let i = 0; i < n; i++) p.lineTo(x0 + ((x1 - x0) * i) / n + chance(-1.4, 1.4) + (i ? 0 : Math.sign(b.x + b.w / 2 - x0) * chance(0, 5)), y0 + ((y1 - y0) * i) / n + chance(-1.4, 1.4) + (i ? 0 : Math.sign(b.y + b.h / 2 - y0) * chance(0, 5)));
        };
        side(b.x, b.y, b.x + b.w, b.y);
        side(b.x + b.w, b.y, b.x + b.w, b.y + b.h);
        side(b.x + b.w, b.y + b.h, b.x, b.y + b.h);
        side(b.x, b.y + b.h, b.x, b.y);
        p.closePath();
        b.shape = p;
        s.save();
        s.fillStyle = ["#a98a5e", "#b3946a", "#9c7e54", "#ad8b58", "#a08561", "#b99b6e"][Math.floor(Math.random() * 6)];
        s.fill(p);
        s.clip(p);
        // Layers of the rock, holes and stains.
        for (let i = 0; i < 5; i++) {
          s.globalAlpha = chance(0.05, 0.16);
          s.fillStyle = Math.random() < 0.5 ? "#5f4526" : "#dcc394";
          const [yy, a] = [b.y + chance(0, b.h), chance(-5, 5)];
          s.beginPath();
          s.moveTo(b.x, yy);
          s.bezierCurveTo(b.x + b.w * 0.3, yy + a, b.x + b.w * 0.7, yy - a, b.x + b.w, yy + a);
          s.lineTo(b.x + b.w, yy + chance(3, 12));
          s.lineTo(b.x, yy + chance(3, 12));
          s.fill();
        }
        for (let i = 0; i < (b.w * b.h) / 420; i++) {
          s.globalAlpha = chance(0.15, 0.5);
          s.fillStyle = Math.random() < 0.7 ? "#4b3519" : "#e6cf9f";
          s.fillRect(b.x + chance(0, b.w), b.y + chance(0, b.h), chance(0.6, 3), chance(0.6, 2));
        }
        // Light from above, shadow below.
        s.lineWidth = 5;
        s.globalAlpha = 0.4;
        s.strokeStyle = "#f0d9a6";
        s.translate(1.5, 2);
        s.stroke(p);
        s.strokeStyle = "#1c1208";
        s.globalAlpha = 0.6;
        s.translate(-3.5, -4.5);
        s.stroke(p);
        s.restore();
      }
      // Grain over all of it.
      const grain = make(192, 192);
      const n = grain.getContext("2d");
      const d = n.createImageData(192, 192);
      for (let i = 0; i < d.data.length; i += 4) {
        d.data[i] = d.data[i + 1] = d.data[i + 2] = Math.random() * 255;
        d.data[i + 3] = 46;
      }
      n.putImageData(d, 0, 0);
      s.globalCompositeOperation = "overlay";
      s.fillStyle = s.createPattern(grain, "repeat");
      s.fillRect(-EDGE, -EDGE, W + 2 * EDGE, high + 2 * EDGE);
      s.globalCompositeOperation = "source-over";
      shards = [];
    };
    /** The stone in the light there is now: dark where no flame comes. */
    const drawStone = (all, at, open, read, o) => {
      const l = lamp.getContext("2d");
      l.setTransform(1, 0, 0, 1, 0, 0);
      l.globalCompositeOperation = "source-over";
      l.fillStyle = "#000";
      l.fillRect(0, 0, lamp.width, lamp.height);
      l.globalAlpha = 0.1 * ease((t - BURNS) / 1.5);
      l.fillStyle = "#ffc890";
      l.fillRect(0, 0, lamp.width, lamp.height);
      l.globalAlpha = 1;
      l.setTransform(0.1, 0, 0, 0.1, EDGE / 10, EDGE / 10);
      l.globalCompositeOperation = "lighter";
      const shine = (x, y, r, p) => {
        const f = l.createRadialGradient(x, y, 0, x, y, r);
        for (const [k, a] of [[0, 1], [0.25, 0.55], [0.55, 0.2], [1, 0]]) f.addColorStop(k, `#ffb47a${Math.round(clamp(a * p) * 255).toString(16).padStart(2, "0")}`);
        l.fillStyle = f;
        l.fillRect(x - r, y - r, 2 * r, 2 * r);
      };
      for (const x of all) shine(x.x, x.y, x.r * 1.5, (x.spark ? 0.6 : 0.3) * x.p);
      if (at.big > 0) shine(at.x, at.y, at.w * 0.7, 0.16 * open * at.big);
      // Behind the words of the page it stays dark.
      if (read > 0) {
        l.globalCompositeOperation = "source-over";
        const f = l.createLinearGradient(rtl ? W : 0, 0, rtl ? 0 : W, 0);
        const a = Math.round(read * 0.5 * 255).toString(16).padStart(2, "0");
        f.addColorStop(0, `#000000${a}`);
        f.addColorStop(0.86, `#000000${a}`);
        f.addColorStop(0.95, "#00000000");
        l.fillStyle = f;
        l.fillRect(-EDGE, -EDGE, W + 2 * EDGE, high + 2 * EDGE);
      }
      g.setTransform(1, 0, 0, 1, o[0] - EDGE * ratio, o[1] - EDGE * ratio);
      g.globalCompositeOperation = "source-over";
      g.drawImage(stone, 0, 0);
      g.globalCompositeOperation = "multiply";
      g.drawImage(lamp, 0, 0, stone.width, stone.height);
      g.setTransform(ratio, 0, 0, ratio, ...o);
    };
    const crack = (x, y, b, n) => {
      const s = stone.getContext("2d");
      s.save();
      s.clip(b.shape);
      const turn = chance(0, 6.3);
      for (let i = 0; i < n; i++) {
        let [px, py, a] = [x, y, turn + (i / n) * 6.283 + chance(-0.4, 0.4)];
        const path = new Path2D();
        path.moveTo(px, py);
        const long = chance(0.4, 1.1) * b.w * (0.4 + 0.3 * b.hits);
        for (let d = 0; d < long; ) {
          const step = chance(6, 17);
          a += chance(-0.6, 0.6);
          path.lineTo((px += Math.cos(a) * step), (py += Math.sin(a) * step));
          if (Math.random() < 0.25) {
            const c = a + chance(0.5, 1.1) * (Math.random() < 0.5 ? 1 : -1);
            path.lineTo(px + Math.cos(c) * step * 1.6, py + Math.sin(c) * step * 1.6);
            path.moveTo(px, py);
          }
          d += step;
        }
        s.lineJoin = "round";
        s.translate(1.3, 1.5);
        [s.strokeStyle, s.lineWidth] = ["#e8cf9c80", 1.4];
        s.stroke(path);
        s.translate(-1.3, -1.5);
        [s.strokeStyle, s.lineWidth] = ["#150c05", chance(1.6, 2.8)];
        s.stroke(path);
      }
      // A chip is gone where it was struck.
      s.fillStyle = "#3a2814";
      s.beginPath();
      for (let k = 0; k < 7; k++) s.lineTo(x + Math.cos(k * 0.9) * chance(3, 9), y + Math.sin(k * 0.9) * chance(3, 8));
      s.fill();
      s.restore();
    };
    const burst = (x, y, b) => {
      // Its pieces, out of its own picture, from where it was struck to its edges.
      const pic = Object.assign(document.createElement("canvas"), { width: Math.ceil(b.w * ratio), height: Math.ceil(b.h * ratio) });
      pic.getContext("2d").drawImage(stone, -(b.x + EDGE) * ratio, -(b.y + EDGE) * ratio);
      if (!stopped) {
        const rim = [];
        for (const [x0, y0, x1, y1] of [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0]]) for (const k of [0, chance(0.25, 0.45), chance(0.6, 0.8)]) rim.push([(x0 + (x1 - x0) * k) * b.w, (y0 + (y1 - y0) * k) * b.h]);
        const mid = [x - b.x, y - b.y];
        rim.forEach((p, i) => {
          const q = rim[(i + 1) % rim.length];
          const half = (v, k) => [mid[0] + (v[0] - mid[0]) * k, mid[1] + (v[1] - mid[1]) * k];
          const k = chance(0.4, 0.62);
          for (const pts of [[mid, half(p, k), half(q, k)], [half(p, k), p, q, half(q, k)]]) {
            const c = [0, 1].map((j) => pts.reduce((sum, v) => sum + v[j], 0) / pts.length);
            const shape = new Path2D();
            for (const v of pts) shape.lineTo(v[0] - c[0], v[1] - c[1]);
            shape.closePath();
            shards.push({ pic, shape, c, w: b.w, h: b.h, x: b.x + c[0], y: b.y + c[1], vx: (c[0] - mid[0]) * chance(1, 2.6), vy: (c[1] - mid[1]) * 1.6 - chance(20, 160), a: 0, va: chance(-3.5, 3.5) });
          }
        });
      }
      // What was behind it: a hollow, with old gold in it.
      const s = stone.getContext("2d");
      s.save();
      s.clip(b.shape);
      s.fillStyle = "#0a0603";
      s.fillRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
      s.lineWidth = 15;
      s.strokeStyle = "#7d6038";
      s.translate(-6, -7);
      s.stroke(b.shape);
      s.translate(6, 7);
      s.lineWidth = 5;
      s.strokeStyle = "#1b1108";
      s.stroke(b.shape);
      s.restore();
      b.gone = true;
      for (let i = 0, r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++, i++) {
          const [cx, cy] = [(c + 0.5) * CELL - EDGE, (r + 0.5) * CELL - EDGE];
          if (cx < b.x || cx > b.x + b.w || cy < b.y || cy > b.y + b.h || kept.has(i)) continue;
          const inner = cx > b.x + 18 && cx < b.x + b.w - 14 && cy > b.y + 16 && cy < b.y + b.h - 14;
          [worn[i], tone[i]] = [inner && Math.random() < 0.8 ? 1 : 0, 5];
          if (inner) gold.add(i);
        }
    };
    /** Struck once and twice it cracks, the third time it falls out of the wall. */
    const strike = (x, y) => {
      const b = blocks.find((k) => !k.gone && x >= k.x && x <= k.x + k.w && y >= k.y && y <= k.y + k.h);
      if (!b) return;
      b.hits++;
      if (b.hits < 3) crack(x, y, b, 3 + b.hits * 2);
      else burst(x, y, b);
      if (stopped) return draw();
      thud = b.hits < 3 ? 0.35 : 1;
      for (let i = 0; i < (b.hits < 3 ? 9 : 26); i++) sand.push({ age: 0, life: chance(0.5, 1.3), c: ".,:'`*"[Math.floor(Math.random() * 6)], x: x + chance(-12, 12), y: y + chance(-8, 8), vx: chance(-120, 120), vy: chance(-90, 220) });
    };
    const drawShards = (all) => {
      g.globalCompositeOperation = "source-over";
      for (const s of shards) {
        g.setTransform(ratio, 0, 0, ratio, EDGE * ratio, EDGE * ratio);
        g.translate(s.x, s.y);
        g.rotate(s.a);
        g.save();
        g.clip(s.shape);
        g.drawImage(s.pic, -s.c[0], -s.c[1], s.w, s.h);
        g.restore();
        const lit = all.reduce((sum, l) => sum + l.p * clamp(1 - Math.hypot(l.x - s.x, l.y - s.y) / (l.r * 1.5)) ** 1.6, 0.12);
        g.globalAlpha = 1 - clamp(lit, 0.12, 0.85);
        g.fillStyle = "#0b0603";
        g.fill(s.shape);
        g.globalAlpha = 1;
      }
    };

    // --- the weather ---
    const gust = () => {
      const since = (t - BURNS - 1.2) % 8.5;
      return t < BURNS + 1.2 ? 0 : Math.exp(-((since - 0.8) ** 2) / 0.35) + 0.5 * Math.exp(-((since - 2.1) ** 2) / 0.2);
    };
    const wind = (y) => (rtl ? 1 : -1) * (gust() * 1.5 + 0.16 + 0.2 * Math.sin(t * 1.3 + y / 90) + 0.1 * Math.sin(t * 3.7 + y / 40)) + push;
    const shaking = () => (t < SHAKES || t > BURNS + 0.4 ? 0 : ease((t - SHAKES) / 1.5) * (1 - ease((t - OPENS - 0.6) / 0.9)));

    const blow = (dt) => {
      const [shake, g1] = [shaking(), gust()];
      const add = (o) => sand.length < 110 && sand.push({ age: 0, c: ".,:'`*"[Math.floor(Math.random() * 6)], ...o });
      if (Math.random() < shake * 0.9) for (let i = 0; i < 3; i++) add({ x: chance(0, W), y: -10, vx: chance(-15, 15), vy: chance(120, 330), life: 3 });
      if (Math.random() < g1 * 0.8) for (let i = 0; i < 2; i++) add({ x: rtl ? -10 : W + 10, y: chance(0, H), vx: (rtl ? 1 : -1) * chance(260, 620), vy: chance(-40, 60), life: chance(1, 2.6) });
      for (const s of sand) {
        s.age += dt;
        s.x += (s.vx + push * 60) * dt;
        s.y += (s.vy + Math.sin(t * 5 + s.x / 60) * 40) * dt;
      }
      sand = sand.filter((s) => s.age < s.life && s.y < H + 20);
      for (const s of shards) {
        s.vy += 1500 * dt;
        [s.x, s.y, s.a] = [s.x + s.vx * dt, s.y + s.vy * dt, s.a + s.va * dt];
      }
      shards = shards.filter((s) => s.y < H + 160);
      thud *= 1 - Math.min(1, dt * 7);
    };

    /** Everything that gives light now: where, how far, how strong. */
    const lights = () => {
      const all = [];
      // The candles burn down as the reader goes on: those of the altar within the first screen, those at the side with the whole page.
      melts = clamp(scrollY / (H * 0.75));
      const read = clamp(scrollY / Math.max(1, root.scrollHeight - H));
      for (const c of candles) c.now = c.wax * (1 - (c.goes ? 0.62 * melts : 0.75 * read));
      candles.forEach((c, i) => {
        const y = c.y - (c.goes ? scrollY : 0) - c.now - 26 * c.s;
        const lit = ease((t - BURNS - i * 0.16) / 0.5);
        const flick = 0.86 + 0.09 * Math.sin(t * 9 + i * 2) + 0.05 * Math.sin(t * 23 + i * 5);
        c.left = (c.left ?? 1) + ((c.out ? 0 : 1) - (c.left ?? 1)) * (stopped ? 1 : 0.16);
        c.burns = lit * flick * c.left * (1 - 0.42 * clamp(gust()));
        // Before it burns, its light is still on its way over the wall.
        if (lit < 1 && i < wander.length) {
          const [a, b] = wander[i];
          const on = ease((t - WAKES - i * 0.28) / 0.6) * (1 - lit);
          const go = ease((t - BURNS + 0.55 - i * 0.16) / 0.7);
          const x0 = W * (a + 0.07 * Math.sin(t * 0.9 + i * 2));
          const y0 = H * (b + 0.08 * Math.sin(t * 0.7 + i * 3));
          all.push({ x: x0 + (c.x - x0) * go, y: y0 + (y - y0) * go, r: Math.min(190, W * 0.3), p: on * (flick + 0.1), spark: on });
        }
        if (c.burns > 0.01 && y > -400 && y < H + 400) all.push({ x: c.x, y, r: (c.goes ? 300 : 250) * c.s, p: c.burns });
      });
      if (mouse && t > SPEAKS) all.push({ x: mouse[0], y: mouse[1], r: 150, p: 0.75 });
      return all;
    };

    const drawWall = () => {
      const shake = shaking() * 7 + (thud > 0.03 ? thud * 4 : 0);
      const [sx, sy] = [chance(-shake, shake), chance(-shake, shake)];
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, wall.width, wall.height);
      const o = [(EDGE + sx) * ratio, (EDGE + sy) * ratio];
      g.setTransform(ratio, 0, 0, ratio, ...o);
      const all = lights();
      const at = place();
      const open = ease((t - OPENS) / 0.9);
      // Behind the words of the page the signs stay faint; at the side of the candles they are clear.
      const read = clamp(scrollY / (H * 0.6));

      drawStone(all, at, open, read, o);
      g.globalCompositeOperation = "lighter";
      const glow = (x, y, r, colour, a) => {
        const f = g.createRadialGradient(x, y, 0, x, y, r);
        const hex = (v) => Math.round(clamp(v) * 255).toString(16).padStart(2, "0");
        f.addColorStop(0, colour + hex(a));
        f.addColorStop(0.35, colour + hex(a * 0.42));
        f.addColorStop(1, `${colour}00`);
        g.fillStyle = f;
        g.fillRect(x - r, y - r, 2 * r, 2 * r);
      };
      for (const l of all) glow(l.x, l.y, l.r * 1.5, "#c4702c", 0.1 * l.p);
      if (at.big > 0) glow(at.x, at.y, at.w * 0.8, "#b98a4a", 0.1 * open * at.big);

      g.setTransform(1, 0, 0, 1, ...o.map((v) => Math.round(v - EDGE * ratio)));
      for (let y = 0, i = 0; y < rows; y++)
        for (let x = 0; x < cols; x++, i++) {
          if (!worn[i]) continue;
          const [cx, cy] = [(x + 0.5) * CELL - EDGE, (y + 0.5) * CELL - EDGE];
          let b = 0;
          for (const l of all) {
            const [dx, dy] = [cx - l.x, cy - l.y];
            const d = dx * dx + dy * dy;
            if (d < l.r * l.r) b += l.p * (1 - Math.sqrt(d) / l.r) ** 1.5;
          }
          if (ring) {
            const d = Math.abs(Math.hypot(cx - ring[0], cy - ring[1]) - ring[2]);
            if (d < 34) b += (1 - d / 34) * Math.max(0, 1 - ring[2] / 900);
          }
          if (gold.has(i)) b += 0.22 + 0.1 * Math.sin(t * 2 + i);
          if (b < 0.04) continue;
          const side = rtl ? 1 - cx / W : cx / W;
          b = Math.min(1, b) * worn[i] * (1 - read * 0.78 * (1 - clamp((side - 0.9) / 0.06)));
          if (t > SPEAKS && read < 1 && at.big > 0 && Math.hypot((cx - at.x) / 0.56, (cy - at.y) / 0.5) < at.w) b *= 1 - 0.65 * open * at.big;
          const l = Math.min(LEVELS - 1, Math.floor(b * LEVELS));
          if (b > 0.07) g.drawImage(sheet, sign[i] * px, (tone[i] * LEVELS + l) * px, px, px, x * px, y * px, px, px);
        }
      g.setTransform(ratio, 0, 0, ratio, ...o);
      [g.textAlign, g.textBaseline] = ["center", "middle"];
      if (altar) stand();
      candles.forEach((c, i) => c.bare || (altar && c.goes) || shelf(c));
      candles.forEach((c, i) => c.bare || candle(c, i));
      candles.forEach((c, i) => c.bare || drips(c, i));
      if (shards.length) drawShards(all);
      g.setTransform(ratio, 0, 0, ratio, ...o);
      g.globalCompositeOperation = "lighter";
      for (const l of all) if (l.spark) glow(l.x, l.y, 26, "#ffd98a", 0.9 * l.spark);
      g.font = '700 13px "JetBrains Mono", monospace';
      g.fillStyle = "#c9a36a";
      for (const s of sand) {
        g.globalAlpha = 0.75 * Math.max(0, Math.sin((Math.PI * s.age) / s.life));
        g.fillText(s.c, s.x, s.y);
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = "source-over";
    };

    /** From here to there on the page, for a page that runs to the left too. */
    const slab = (x, y, h, colours) => {
      const f = g.createLinearGradient(0, y, 0, y + h);
      colours.forEach((c, i) => f.addColorStop(i / (colours.length - 1), c));
      g.fillStyle = f;
      g.fillRect(rtl ? -EDGE : x, y, W - x + EDGE, h);
    };
    /** The altar that the first candles stand on: two steps, with signs that light up one row after the other as the page goes down. */
    const stand = () => {
      const y = altar.y - scrollY;
      if (y < -420 || y > H + 20) return;
      const lit = candles.filter((c) => c.goes).reduce((sum, c) => sum + c.burns, 0) / 5;
      g.globalCompositeOperation = "source-over";
      for (const [k, dy, h] of [[0, 0, 158], [1, 158, 230]]) {
        const x = altar.x - k * 40;
        slab(x + 14, y + dy + 16, h - 16, k ? ["#24180e", "#150e08", "#0b080600"] : ["#1a1109", "#3a2716", "#2b1c10"]);
        slab(x, y + dy, 17, ["#6a4a2b", "#3b2817"]);
        g.globalAlpha = 0.15 + 0.7 * clamp(lit);
        slab(x, y + dy, 2, ["#f0c07a", "#c98d4a"]);
        g.globalAlpha = 1;
        const size = 24;
        for (let row = 0; row < 3; row++) {
          const on = clamp(melts * 7 - (k * 3 + row));
          const b = (0.2 + 0.75 * on) * (k ? 1 - row * 0.3 : 1) * (0.35 + 0.65 * clamp(lit * 1.3));
          const l = Math.min(LEVELS - 1, Math.floor(b * LEVELS));
          for (let c = 0, at = x + 34; at < W + EDGE; c++, at += 36) {
            const n = c * 7 + row * 13 + k * 5;
            g.drawImage(sheet, (n % 10) * px, ((n % 5) * LEVELS + l) * px, px, px, rtl ? W - at - size : at, y + dy + 30 + row * 39, size, size);
          }
        }
      }
    };
    /** A stone in the wall under a candle that stands there alone. */
    const shelf = (c) => {
      const y = c.y - (c.goes ? scrollY : 0);
      if (y < -40 || y > H + 20) return;
      const half = 25 * c.s;
      g.globalCompositeOperation = "source-over";
      g.fillStyle = "#1f150c";
      g.beginPath();
      for (const [dx, dy] of [[-half * 0.8, 9], [half * 0.8, 9], [half * 0.34, 27], [-half * 0.34, 27]]) g.lineTo(c.x + dx, y + dy);
      g.fill();
      g.fillStyle = "#573c23";
      g.fillRect(c.x - half, y, 2 * half, 10);
      g.globalAlpha = 0.2 + 0.7 * clamp(c.burns);
      g.fillStyle = "#f0c07a";
      g.fillRect(c.x - half, y, 2 * half, 2);
      g.globalAlpha = 1;
    };
    /** What has melted: a pool at the foot, and runs that go down the stone. */
    const drips = (c, i) => {
      const y = c.y - (c.goes ? scrollY : 0);
      const gone = 1 - c.now / c.wax;
      if (gone < 0.01 || y < -330 || y > H + 20) return;
      const u = 5.4 * c.s;
      const far = altar && c.goes ? 250 : 30;
      g.globalCompositeOperation = "source-over";
      g.font = `700 ${u * 1.7}px "JetBrains Mono", monospace`;
      g.fillStyle = "#ecd2a0";
      const pool = 3 + Math.round(gone * 5);
      for (let k = -pool; k <= pool; k++) {
        g.globalAlpha = (0.3 + 0.6 * c.burns) * (1 - Math.abs(k) / (pool + 2));
        g.fillText(Math.abs(k) === pool ? "." : "=", c.x + k * u * 0.8, y - 1);
      }
      [-1.9, 0.4, 2.3].forEach((dx, k) => {
        const long = far * clamp(gone * 1.6 - k * 0.17) * [0.75, 1, 0.55][(k + i) % 3];
        if (long < 4) return;
        for (let d = 4; d < long; d += u * 1.35) {
          g.globalAlpha = (0.25 + 0.6 * c.burns) * (1 - (d / far) * 0.75);
          g.fillText(d + u * 1.35 >= long ? "o" : "|", c.x + dx * u + Math.sin(d / 26 + k + i) * 2, y + d);
        }
      });
      g.globalAlpha = 1;
    };

    /** One candle, in letters: the wax, and a flame that leans with the wind. */
    const candle = (c, i) => {
      const base = c.y - (c.goes ? scrollY : 0);
      if (base < -330 || base - c.now > H + 120) return;
      const u = 5.4 * c.s;
      const top = base - c.now;
      g.globalCompositeOperation = "source-over";
      g.font = `700 ${u * 1.75}px "JetBrains Mono", monospace`;
      const light = 0.1 + 0.9 * c.burns;
      const wax = g.createLinearGradient(0, top, 0, top + 150);
      wax.addColorStop(0, c.burns > 0.3 ? "#9a6a36" : "#1a1009");
      wax.addColorStop(0.35, c.burns > 0.3 ? "#4a2f18" : "#1a1009");
      wax.addColorStop(1, "#1a1009");
      g.fillStyle = wax;
      g.fillRect(c.x - 2.6 * u, top, 5.2 * u, c.now);
      for (let y = top + u, r = 0; y < base; y += u * 1.5, r++)
        [..."|#%#|"].forEach((ch, k) => {
          g.globalAlpha = light * clamp(1 - (r * u * 1.5) / 190, 0.25) * [0.55, 0.75, 1, 0.8, 0.5][k];
          g.fillStyle = r < 2 ? "#ffe9bd" : "#d9b985";
          // A run of wax here and there.
          if (r === 0 && (k === 0 || k === 4) && i % 2) return;
          g.fillText(ch, c.x + (k - 2) * u, y);
        });
      g.globalAlpha = 0.25 + 0.75 * light;
      g.fillStyle = "#7a5a38";
      g.fillText("'", c.x, top - u * 0.4);
      if (c.burns < 0.02) return void (g.globalAlpha = 1);
      g.globalCompositeOperation = "lighter";
      const tall = 13;
      const lean = clamp(wind(top + i * 37), -2, 2);
      for (let v = 0; v < tall; v++) {
        const h = v / tall;
        const half = 3.7 * Math.sin(Math.PI * (h * 0.8 + 0.17)) * (1.1 - h * 0.55) * Math.min(1, c.burns * 1.3);
        const mid = lean * h ** 1.5 * 4.2 + Math.sin(t * 11 - v * 0.8 + i * 3) * h * 0.7;
        for (let k = -3; k <= 3; k++) {
          const d = Math.abs(k) / half;
          if (d > 1.1) continue;
          const heat = clamp((1.12 - d) * (1.12 - h * 0.8) * (0.85 + 0.25 * Math.sin(t * 17 + v * 2 + k * 3 + i)));
          const n = Math.min(5, Math.floor(heat * 6));
          g.globalAlpha = 0.45 + 0.55 * heat;
          g.fillStyle = FIRE[n];
          g.fillText(".:+*%@"[n], c.x + (k + mid) * u, top - u * 1.2 - v * u * 1.12 * (0.82 + 0.18 * c.burns) + Math.abs(lean) * h * u * 1.6);
        }
      }
      g.globalAlpha = 1;
    };

    // --- the eye ---
    /** Where the eye is: in its place at the top of the page, then smaller and smaller, up to the bar. */
    const place = () => {
      const p = ease(scrollY / (hero.offsetHeight * 0.8));
      const mix = (a, b) => a + (b - a) * p;
      return { x: mix(from.x, dock.x), y: mix(from.y, dock.y), w: from.w * (dock.w / from.w) ** p, big: 1 - clamp(p * 1.4) };
    };
    /** How much of each of its letters a shape covers, the shape moved and squeezed as said. */
    const cover = (shape, dx, dy, open) => {
      const c = Object.assign(document.createElement("canvas"), { width: count, height: lines });
      const m = c.getContext("2d", { willReadFrequently: true });
      const s = count / 790;
      m.setTransform(s, 0, 0, s * open, (dx - 125) * s, (dy * open - 195 + 520 * (1 - open)) * s);
      m.fill(shape);
      return m.getImageData(0, 0, count, lines).data;
    };
    const LIDS = [1, 0.42, 0.12, 0.5];

    const drawEye = () => {
      const at = place();
      const x = clamp((t - OPENS) / 0.85);
      // It opens a little, waits, and then wide.
      let open = t < OPENS ? 0 : x < 0.4 ? 0.16 * ease(x / 0.4) : 0.16 + 0.84 * ease((x - 0.4) / 0.6);
      open *= LIDS[blink];
      const key = [at.x, at.y, at.w, gaze[0], gaze[1], open * 40].map((v) => v.toFixed(1)).join();
      const small = at.w < from.w * 0.3;
      if (small && key === shown) return;
      shown = key;
      e.setTransform(1, 0, 0, 1, 0, 0);
      e.clearRect(0, 0, sky.width, sky.height);
      if (open <= 0) return;
      const shake = shaking() * 5;
      const [left, top] = [at.x - at.w / 2 + chance(-shake, shake), at.y - at.w * 0.456 + chance(-shake, shake)];
      const solid = clamp((0.5 - at.w / from.w) / 0.22);
      if (solid < 1) {
        const [lid, ball] = [cover(eye, 0, 0, open), cover(pupil, ...gaze, open)];
        const c = (at.w / count) * ratio;
        e.globalAlpha = 1 - solid;
        for (let r = 0, i = 0; r < lines; r++)
          for (let k = 0; k < count; k++, i++) {
            const b = Math.max(lid[i * 4 + 3], ball[i * 4 + 3]) / 255;
            if (b < 0.3) continue;
            // Lit from the side of the candles, and never quite still.
            const lit = 0.86 + 0.24 * (rtl ? 1 - k / count : k / count) + 0.1 * Math.sin(t * 6 + r * 0.4 + k * 0.2);
            const l = Math.min(LEVELS - 1, Math.floor(b * lit * LEVELS));
            e.drawImage(sheet, sign[(i * 7) % sign.length] * px, (5 * LEVELS + l) * px, px, px, left * ratio + k * c, top * ratio + r * c, c * 1.12, c * 1.12);
          }
      }
      if (solid > 0) {
        const s = (at.w / 790) * ratio;
        e.globalAlpha = solid;
        e.fillStyle = "#f0dcab";
        e.setTransform(s, 0, 0, s * open, left * ratio - 125 * s, top * ratio + (520 * (1 - open) - 195) * s);
        e.fill(eye);
        e.translate(...gaze);
        e.fill(pupil);
      }
      e.globalAlpha = 1;
    };

    const draw = () => (drawWall(), drawEye());
    let scrolled = 0;
    const frame = (now) => {
      if (stopped || document.hidden) return void (going = false);
      requestAnimationFrame(frame);
      const moved = scrollY !== scrolled;
      // Going down the page moves the air too.
      push = clamp(push + (scrollY - scrolled) * 0.0016, -1.6, 1.6);
      if (!moved && now - last < 32) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      scrolled = scrollY;
      start ??= now / 1000 - (ready() ? OVER : 0);
      t = now / 1000 - start;
      if (t > SPEAKS || scrollY > 40) root.classList.remove("night");
      if (t > STILL && root.classList.contains("held")) hold(false);
      if (t < OVER && scrollY > 40) finish();
      // It looks at the pointer, also from the top of the page; with none, around.
      const at = place();
      let to = [Math.sin(t * 0.6) * 46, Math.sin(t) * 8];
      if (mouse) {
        const [dx, dy] = [mouse[0] - at.x, mouse[1] - at.y];
        const d = Math.hypot(dx, dy) || 1;
        const far = Math.min(1, d / 200);
        to = [(dx / d) * 66 * far, (dy / d) * 18 * far];
      }
      gaze = gaze.map((v, i) => v + (to[i] - v) * Math.min(1, dt * 7));
      if (blink || (t > OVER && Math.random() < dt / 5)) blink = (blink + 1) % LIDS.length;
      push *= 1 - Math.min(1, dt * 3.2);
      if (ring && (ring[2] += dt * 720) > 900) ring = null;
      for (let i = 0; i < 6 + gust() * 60; i++) {
        const at = Math.floor(Math.random() * sign.length);
        if (!kept.has(at)) sign[at] = Math.random() * STREWN;
      }
      blow(dt);
      draw();
    };
    const wake = () => {
      // Standing still, the eye is open and the air is calm.
      if (stopped) return void (finish(), (t = OVER), (blink = push = 0), (ring = null), (sand = []), (shards = []), (thud = 0), draw());
      if (going) return;
      going = true;
      last = performance.now();
      requestAnimationFrame(frame);
    };
    const wink = (x, y) => {
      const at = place();
      ring = [x ?? at.x, y ?? at.y, 0];
      blink = 1;
    };

    /** The candle at this place of the window. */
    const candleAt = (x, y) => candles.find((c) => {
      const base = c.y - (c.goes ? scrollY : 0);
      return !c.bare && Math.abs(x - c.x) < 24 && y < base && y > base - c.now - 85;
    });
    const IDLE = "a, button, input, textarea, summary, .hall canvas";
    const touch = (ev) => {
      const c = t > OVER && !ev.target.closest?.(IDLE) && candleAt(ev.clientX, ev.clientY);
      if (!c) return false;
      c.out = !c.out;
      const y = c.y - (c.goes ? scrollY : 0) - c.now - 14;
      if (c.out) for (let i = 0; i < 12; i++) sand.push({ age: -i * 0.07, life: 1.6, c: "~", x: c.x + chance(-4, 4), y, vx: chance(-12, 12), vy: chance(-110, -50) });
      if (stopped) draw();
      return true;
    };
    const looks = (ev) => {
      if (mouse && ev.pointerType === "mouse") push = clamp(push + (ev.clientX - mouse[0]) * 0.006, -1.6, 1.6);
      mouse = [ev.clientX, ev.clientY];
      root.classList.toggle("wick", t > OVER && !ev.target.closest?.(IDLE) && Boolean(candleAt(...mouse)));
    };
    addEventListener("pointermove", looks);
    // A finger that scrolls does not strike: it has to come up where it went down.
    const WORDS = "header, footer, p, h1, h2, h3, li, pre, figure, article, .shelves, .paper:not(.lapis, .ochre)";
    let down = null;
    addEventListener("pointerdown", (ev) => (looks(ev), (down = touch(ev) || ev.button > 0 ? null : [ev.clientX, ev.clientY])));
    addEventListener("pointerup", (ev) => {
      const [x, y] = [ev.clientX, ev.clientY];
      if (!down || t < OVER || Math.hypot(x - down[0], y - down[1]) > 8 || ev.target.closest?.(`${IDLE}, ${WORDS}`)) return;
      const at = place();
      if (at.big > 0 && Math.hypot(x - at.x, (y - at.y) * 1.6) < at.w * 0.36) return wink(x, y);
      const side = rtl ? 1 - x / W : x / W;
      if (!ev.target.closest?.(".paper") || side > 0.9) strike(x, y);
    });
    addEventListener("pointercancel", () => (down = null));
    document.addEventListener("pointerleave", () => (mouse = null));
    hero.addEventListener("pointerdown", (ev) => ev.target.closest("a") || skip());
    addEventListener("keydown", skip);
    addEventListener("scroll", () => stopped && draw(), { passive: true });
    document.addEventListener("visibilitychange", () => document.hidden || wake());
    let later;
    addEventListener("resize", () => {
      // A phone's address bar comes and goes: only another width counts there.
      if (root.clientWidth === W && Math.abs(innerHeight - H) < 120) return;
      clearTimeout(later);
      later = setTimeout(() => (size(), stopped && draw()), 120);
    });
    if (!ready()) {
      root.classList.add("night");
      hold(true);
      // Whatever happens to the pictures, the page is not kept from anybody.
      setTimeout(() => {
        if (!root.classList.contains("held") || document.hidden) return;
        finish();
        going = false;
        wake();
      }, 9000);
    }
    size();
    document.fonts?.ready.then(() => (size(), stopped && draw()));
    return { wake, wink };
  })();
  if (stopped) setStopped(true);
  else night.wake();

  // --- the standing stones: they rise out of the sand, with the project's own code cut into them -----
  // Who comes near with the light can read them; the one that is touched burns on. When all of them do, the eye sees it.
  for (const canvas of $$(".hall canvas")) {
    const g = canvas.getContext("2d");
    const all = JSON.parse(canvas.dataset.code);
    const TALL = [0.7, 0.87, 0.98, 0.8, 0.9];
    let w, h, ground, ratio, stones, dunes;
    let light = null;
    let near = false;
    let going = false;
    let told = false;
    const ease = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

    const size = () => {
      [w, h] = [canvas.clientWidth, canvas.clientHeight];
      ratio = Math.min(2, devicePixelRatio || 1);
      [canvas.width, canvas.height] = [Math.round(w * ratio), Math.round(h * ratio)];
      ground = h - 34;
      const n = w < 620 ? 3 : all.length;
      const wide = Math.min(158, (w / n) * 0.72);
      stones = all.slice(0, n).map(([name, code], i) => ({ name, code, x: (w * (i + 0.5)) / n, tall: (ground - 26) * TALL[i % TALL.length], wide: wide * (0.86 + 0.14 * TALL[i % TALL.length]), up: 0, lit: stones?.[i]?.lit ?? 0, on: stones?.[i]?.on ?? false }));
      dunes = Array.from({ length: Math.floor(w / 5) }, (_, i) => [i * 5 + Math.random() * 4, Math.random() * 26, ".,:'`~"[Math.floor(Math.random() * 6)], 0.2 + Math.random() * 0.6]);
    };

    const shape = (points, fill) => {
      g.beginPath();
      points.forEach(([x, y]) => g.lineTo(x, y));
      g.closePath();
      g.fillStyle = fill;
      g.fill();
    };

    const stone = (s, t) => {
      const cap = s.wide * 0.62;
      const top = ground - s.tall + (1 - s.up) * (s.tall + 20);
      const half = (y) => (s.wide / 2) * (0.7 + 0.3 * ((y - top - cap) / (s.tall - cap)));
      const foot = top + s.tall;
      const [a, b] = [half(top + cap), half(foot)];
      // Two sides are seen: the narrow one is in the dark.
      const edge = (hw) => s.x - hw + hw * 0.4;
      const face = g.createLinearGradient(s.x - b, 0, s.x + b, 0);
      [["#2a1e14", 0.2], ["#46331f", 0.6], ["#7d5a35", 1]].forEach(([c, at]) => face.addColorStop(at, c));
      shape([[s.x - a, top + cap], [edge(a), top + cap], [edge(b), foot], [s.x - b, foot]], "#150e08");
      shape([[edge(a), top + cap], [s.x + a, top + cap], [s.x + b, foot], [edge(b), foot]], face);
      const peak = s.x + a * 0.12;
      shape([[s.x - a, top + cap], [peak, top], [edge(a), top + cap]], s.lit > 0.95 ? "#6b4a22" : "#22170e");
      shape([[edge(a), top + cap], [peak, top], [s.x + a, top + cap]], s.lit > 0.95 ? "#c08f4c" : "#6e5030");
      if (s.lit > 0) {
        const r = s.wide * 1.5;
        const f = g.createRadialGradient(peak, top + cap / 2, 0, peak, top + cap / 2, r);
        const k = Math.round(90 * s.lit * (0.85 + 0.15 * Math.sin(t * 7 + s.x))).toString(16).padStart(2, "0");
        f.addColorStop(0, `#e09a4a${k}`);
        f.addColorStop(1, "#e09a4a00");
        g.globalCompositeOperation = "lighter";
        g.fillStyle = f;
        g.fillRect(peak - r, top + cap / 2 - r, 2 * r, 2 * r);
        g.globalCompositeOperation = "source-over";
      }
      // The code, cut from the top down, in columns.
      const step = 14.5;
      const many = Math.max(3, Math.floor((s.wide * 0.6) / 17));
      const rows = Math.floor((s.tall - cap - 44) / step);
      for (let r = 0; r < rows; r++) {
        const y = top + cap + 16 + r * step;
        if (y > ground) break;
        const hw = half(y);
        const [left, right] = [edge(hw) + 5, s.x + hw - 5];
        const height = 1 - r / rows;
        for (let c = 0; c < many; c++) {
          const x = left + ((right - left) * (c + 0.5)) / many;
          let glow = 0.5;
          if (light) glow = Math.max(glow, 1.15 - Math.hypot(x - light[0], y - light[1]) / 135);
          if (height < s.lit * 1.05) glow = Math.max(glow, 0.74 + 0.26 * Math.sin(t * 3 + r * 0.45 + c * 1.3));
          const ch = s.code[(c * rows + r) % s.code.length];
          g.globalAlpha = 0.8;
          g.fillStyle = "#0e0805";
          g.fillText(ch, x - 1, y - 1);
          g.globalAlpha = Math.min(1, glow);
          g.fillStyle = glow > 0.95 ? "#fff0c4" : glow > 0.55 ? "#f2c578" : "#c9a36a";
          g.fillText(ch, x, y);
        }
      }
      g.globalAlpha = 1;
      shape([[s.x - b * 1.16, foot - 24], [s.x + b * 1.16, foot - 24], [s.x + b * 1.22, foot + 2], [s.x - b * 1.22, foot + 2]], "#2b1e13");
      g.fillStyle = s.lit > 0.5 ? "#f2c578" : "#a58a60";
      g.fillText(s.name, s.x, foot - 11);
    };

    const draw = (t) => {
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, w, h);
      [g.textAlign, g.textBaseline] = ["center", "middle"];
      g.font = '700 12px "JetBrains Mono", monospace';
      g.save();
      g.beginPath();
      g.rect(0, 0, w, ground);
      g.clip();
      for (const s of stones) stone(s, t);
      g.restore();
      g.fillStyle = "#c9a36a";
      for (const [x, y, c, a] of dunes) {
        // Where a stone comes up, the sand does too.
        const s = stones.find((o) => Math.abs(o.x - x) < o.wide * 0.8);
        const moves = s && s.up > 0.02 && s.up < 0.98 ? Math.random() * 34 : 0;
        g.globalAlpha = a;
        g.fillText(c, x, ground + y - 4 - moves);
      }
      g.globalAlpha = 1;
    };

    let last = 0;
    const frame = (now) => {
      if (stopped || !near || document.hidden) return void (going = false);
      requestAnimationFrame(frame);
      if (now - last < 32) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const p = 1 - canvas.getBoundingClientRect().top / innerHeight;
      stones.forEach((s, i) => {
        s.up = ease((p - 0.2 - ((i * 2) % stones.length) * 0.06) / 0.42);
        if (light && s.up > 0.9 && Math.abs(light[0] - s.x) < s.wide * 0.55 && light[1] > ground - s.tall) s.on = true;
        s.lit = Math.min(1, s.lit + (s.on ? dt / 1.1 : 0));
      });
      if (!told && stones.every((s) => s.lit === 1)) {
        told = true;
        night.wink();
      }
      draw(now / 1000);
    };
    const wake = () => {
      if (stopped) {
        for (const s of stones) s.up = 1;
        return draw(0);
      }
      if (going || !near) return;
      going = true;
      requestAnimationFrame(frame);
    };
    const comes = (e) => {
      const r = canvas.getBoundingClientRect();
      light = [e.clientX - r.left, e.clientY - r.top];
    };
    canvas.addEventListener("pointermove", comes);
    canvas.addEventListener("pointerdown", comes);
    canvas.addEventListener("pointerleave", () => (light = null));
    new IntersectionObserver(([e]) => {
      near = e.isIntersecting;
      wake();
    }).observe(canvas);
    document.addEventListener("visibilitychange", wake);
    new ResizeObserver(() => canvas.clientWidth !== w && (size(), wake())).observe(canvas);
    size();
    wake();
    halls.push(wake);
  }

  // --- the papyrus unrolls when it comes into sight ------------------------------------------------
  {
    const seen = new IntersectionObserver((list) => {
      for (const e of list) if (e.isIntersecting) (e.target.classList.remove("rolled"), seen.unobserve(e.target));
    }, { rootMargin: "0px 0px -18% 0px" });
    for (const s of $$(".sheet")) if (!stopped && s.getBoundingClientRect().top > innerHeight) (s.classList.add("rolled"), seen.observe(s));
  }

  // --- the menu of languages: it closes as menus do ------------------------------------------------
  const langs = $(".langs");
  document.addEventListener("click", (e) => langs.contains(e.target) || (langs.open = false));
  langs.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !langs.open) return;
    langs.open = false;
    $("summary", langs).focus();
  });

  // --- the board ---------------------------------------------------------------------------------
  {
    const box = $("#play");
    const w = JSON.parse(box.dataset.words);
    const lanes = $$(".lane", box);
    const [asks, answers, log, ra] = [$(".asks", box), $(".answers", box), $(".log", box), $("[data-do=ra]", box)];
    const card = Object.fromEntries($$(".task", box).map((b) => [b.dataset.id, b]));
    let tasks, clock, mine, shown, raFrom, sentAt;

    const done = (id) => tasks.find((t) => t.id === id).is === "done";
    const busy = (lane) => tasks.some((t) => t.lane === lane && (t.is === "run" || t.is === "ask"));
    const open = (t) => t.is === "wait" && t.waits.every(done);
    const helps = () => ra.getAttribute("aria-checked") === "true";
    const say = (...text) => {
      log.append(make("span", `> ${text.join(" ")}`));
      while (log.childElementCount > 3) log.firstChild.remove();
    };
    const send = (t) => {
      if (!open(t) || busy(t.lane)) return;
      Object.assign(t, { is: "run", step: 0, from: clock });
      sentAt = clock;
      say(t.id, w.sent, w.lanes[t.lane]);
      paint();
    };
    const answer = (t, choice, by) => {
      // The person may look first: it is asked once more, and nothing goes out.
      if (t.yours && choice === 2 && !t.looked) {
        t.looked = true;
        mine++;
        shown = null;
        return paint();
      }
      if (by === "you") mine++;
      say(by === "you" ? w.answered : w.raAnswered, t.ask[choice]);
      Object.assign(t, { is: "run", step: 2, from: clock });
      paint();
    };

    const paint = () => {
      for (const t of tasks) {
        const b = card[t.id];
        const ready = open(t);
        b.dataset.is = ready ? (busy(t.lane) ? "queued" : "ready") : t.is;
        b.disabled = b.dataset.is !== "ready";
        $(".now", b).textContent =
          t.is === "done" ? w.states.done : t.is === "ask" ? w.states.ask : t.is === "run" ? t.steps[t.step] : ready ? w.states[busy(t.lane) ? "lane" : "ready"] : `${w.states.wait} ${t.waits.filter((id) => !done(id)).join(", ")}`;
      }
      lanes.forEach((l, i) => ($("small", l).textContent = w.states[busy(i) ? "busy" : "idle"]));
      const t = tasks.find((x) => x.is === "ask");
      const key = t ? `${t.id}${t.looked}${helps()}` : "";
      if (key === shown) return;
      shown = key;
      box.classList.toggle("asking", Boolean(t));
      const over = tasks.every((x) => x.is === "done");
      asks.textContent = !t ? (over ? `${w.end} ${mine}.` : w.calm) : t.looked ? w.looked : t.ask[0];
      answers.replaceChildren();
      if (!t) return;
      if (helps()) answers.append(make("p", t.yours ? w.yours : w.raSees));
      for (const c of t.looked ? [1] : [1, 2]) {
        const b = Object.assign(make("button", t.ask[c], c === 1 ? "first" : ""), { type: "button" });
        b.addEventListener("click", () => answer(t, c, "you"));
        answers.append(b);
      }
    };

    const again = () => {
      tasks = w.tasks.map((t) => ({ ...t, is: "wait", step: 0, from: 0 }));
      [clock, mine, shown, raFrom, sentAt] = [0, 0, null, 0, -99];
      log.replaceChildren();
      paint();
    };
    setInterval(() => {
      if (stopped) return;
      clock++;
      let changed = false;
      for (const t of tasks) {
        if (t.is === "run" && clock - t.from >= 13) {
          Object.assign(t, { step: t.step + 1, from: clock });
          if (t.step === 2 && t.ask) t.is = "ask";
          else if (t.step > 2) {
            t.is = "done";
            shown = null;
            say(w.finished, t.id);
          }
          changed = true;
        } else if (t.is === "ask" && helps() && !t.yours && clock - Math.max(t.from, raFrom) > 18) return answer(t, 1, "ra");
      }
      if (helps() && clock - Math.max(sentAt, raFrom) > 5) {
        const next = tasks.find((t) => open(t) && !busy(t.lane));
        if (next) return send(next);
      }
      if (changed) paint();
    }, 100);
    for (const t of w.tasks) card[t.id].addEventListener("click", () => send(tasks.find((x) => x.id === t.id)));
    ra.addEventListener("click", () => {
      ra.setAttribute("aria-checked", String(!helps()));
      raFrom = clock;
      paint();
    });
    $("[data-do=again]", box).addEventListener("click", again);
    again();
  }

  // --- the shelf: a book that is touched comes down and opens, and its pages turn -------------------
  {
    const box = $("#library");
    const [spines, books, table] = [$$(".book", box), $$(".tome", box), $(".table", box)];
    const [back, next, count] = [".back", ".next", "output"].map((q) => $(q, $(".turns", box)));
    const rtl = document.dir === "rtl";
    const narrow = matchMedia("(max-width: 60rem)");
    let [now, page] = [-1, 0];
    let turning = null;
    const spreads = () => $$(".spread", books[Math.max(0, now)]);
    /** Which picture and which words are open. */
    const lay = (left, right) => spreads().forEach((s, k) => {
      s.children[0].classList.toggle("on", k === left);
      s.children[1].classList.toggle("on", k === right);
    });
    const tell = () => {
      const all = spreads().length;
      count.textContent = `${page + 1} / ${all}`;
      [back.disabled, next.disabled] = [page === 0, page === all - 1];
    };
    const settle = () => {
      turning?.remove();
      turning = null;
      lay(page, page);
    };
    const open = (i) => {
      settle();
      [now, page] = [i, 0];
      spines.forEach((b, k) => b.setAttribute("aria-pressed", String(k === i)));
      books.forEach((b, k) => {
        b.hidden = k !== i;
        b.classList.remove("shut", "opens");
      });
      settle();
      tell();
      void table.offsetWidth;
      books[i].classList.add("opens");
    };
    const turn = (by) => {
      if (now < 0) return open(0);
      const all = spreads();
      const to = page + by;
      if (!all[to]) return;
      settle();
      const from = page;
      page = to;
      tell();
      books[now].classList.remove("opens");
      if (stopped) return settle();
      // The leaf between the two spreads: the words of the first are on its front, the picture of the second on its back.
      const [low, high] = [Math.min(from, to), Math.max(from, to)];
      const leaf = make("div", "", by > 0 ? "turning" : "turning back");
      leaf.setAttribute("aria-hidden", "true");
      if (narrow.matches) {
        leaf.append(all[low].cloneNode(true));
        lay(high, high);
      } else {
        leaf.append(all[low].children[1].cloneNode(true), all[high].children[0].cloneNode(true));
        lay(low, high);
      }
      turning = leaf;
      leaf.addEventListener("animationend", (e) => e.target === leaf && turning === leaf && settle());
      books[now].append(leaf);
      // Should the end of the turning not be told, the leaf does not stay behind.
      setTimeout(() => turning === leaf && settle(), 1500);
    };
    // Loose pages that turn with the cover.
    for (const b of books) for (let i = 0; i < 4; i++) b.append(make("i", "", `flip f${i}`));
    spines.forEach((b, i) => b.addEventListener("click", () => {
      open(i);
      const r = table.getBoundingClientRect();
      if (r.top > innerHeight * 0.45 || r.top < 0) table.scrollIntoView({ behavior: stopped ? "auto" : "smooth", block: "start" });
    }));
    back.addEventListener("click", () => turn(-1));
    next.addEventListener("click", () => turn(1));
    let touched = null;
    table.addEventListener("pointerdown", (e) => (touched = [e.clientX, e.clientY]));
    table.addEventListener("click", (e) => {
      // Who marks words to copy them does not turn the page.
      if (String(getSelection()) || (touched && Math.hypot(e.clientX - touched[0], e.clientY - touched[1]) > 8)) return;
      const r = table.getBoundingClientRect();
      const first = e.clientX < r.left + r.width / (narrow.matches ? 3 : 2);
      turn(now < 0 || first === rtl ? 1 : -1);
    });
    // A finger that draws the page to the side.
    table.addEventListener("touchend", (e) => {
      if (!touched) return;
      const [dx, dy] = [e.changedTouches[0].clientX - touched[0], e.changedTouches[0].clientY - touched[1]];
      if (Math.abs(dx) > 45 && Math.abs(dx) > 2 * Math.abs(dy)) turn(dx < 0 === rtl ? -1 : 1);
    });
    $(".turns", box).addEventListener("keydown", (e) => {
      const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (by) turn(rtl ? -by : by);
    });
    books.forEach((b, i) => (b.hidden = i > 0));
    lay(0, 0);
    tell();
    // The first one lies on the table, shut, and opens when somebody comes.
    books[0].classList.add("shut");
    new IntersectionObserver(([e], me) => {
      if (!e.isIntersecting) return;
      me.disconnect();
      if (now < 0) open(0);
    }, { threshold: 0.4 }).observe(table);
  }

  // --- the hub in the middle ---------------------------------------------------------------------
  {
    const box = $("#hub");
    const [text, sealed, read] = [$("textarea", box), $(".hub .says", box), $("li:last-child .says", box)];
    // Only a page from https or from this computer may encrypt; elsewhere the picture stays as it is.
    if (crypto.subtle) {
      const key = crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      let turn = 0;
      const seal = async () => {
        const mine = ++turn;
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const k = await key;
        const shut = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, new TextEncoder().encode(text.value));
        const plain = new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, k, shut));
        if (mine !== turn) return;
        sealed.textContent = btoa(String.fromCharCode(...iv, ...new Uint8Array(shut))).replace(/=+$/, "");
        read.textContent = plain || " ";
      };
      text.addEventListener("input", seal);
      seal();
    }
  }

  // --- the terminal ------------------------------------------------------------------------------
  {
    const box = $("#terminal");
    const w = JSON.parse(box.dataset.words);
    const [out, input] = [$(".out", box), $("input", box)];
    const print = (text, cls) => out.append(Object.assign(make("p", text, cls), { dir: "auto" }));
    const go = (id) => $(id).scrollIntoView({ behavior: stopped ? "auto" : "smooth" });
    const does = {
      manifesto: () => w.creed.forEach(([a, b]) => print(`${a} ${b}`)),
      needs: () => w.needs.forEach(([a, , c]) => print(`${a}: ${c}`)),
      ra: () => (box.classList.remove("wink"), void box.offsetWidth, box.classList.add("wink")),
      stop: () => setStopped(!stopped),
      play: () => go("#play"),
      hub: () => go("#hub"),
      guide: () => go("#setup"),
      clear: () => out.replaceChildren(),
    };
    const run = (line) => {
      const said = line.trim().toLocaleLowerCase("en");
      if (!said) return;
      print(`$ ${line.trim()}`, "typed");
      const [name, more] = said.split(/\s+/);
      const page = name === "lang" && $$("a", langs).find((a) => a.dataset.key === more);
      if (page) return page.click();
      const known = Object.hasOwn(does, name);
      if (known) does[name]();
      const reply = name === "stop" && !stopped ? w.replies.go : Object.hasOwn(w.replies, name) ? w.replies[name] : known ? "" : w.unknown;
      if (reply) print(name === "lang" ? `${reply} ${$$("a", langs).map((a) => a.dataset.key).join(" ")}` : reply);
      out.scrollTop = out.scrollHeight;
    };
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      run(input.value);
      input.value = "";
    });
    for (const b of $$(".chips button", box)) b.addEventListener("click", () => run(b.textContent));
    print(w.hello);
  }
}
