// What moves and answers on the page. It asks no server, stores nothing, and everything on the page reads without it.
// "Stop everything" stops all of it, as the button of the same name does in the app.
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
  const halt = $(".halt");
  const { stop } = JSON.parse(document.body.dataset.words);
  const setStopped = (to) => {
    stopped = to;
    root.classList.toggle("stopped", to);
    $("span", halt).textContent = stop[to ? 1 : 0];
    if (!to) rain.wake();
  };
  halt.addEventListener("click", () => setStopped(!stopped));

  // --- the rain, and the eye that comes out of it -------------------------------------------------
  // Signs of the Two Lands beside those of the machine, drawn on a square of ten.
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
    "M1 5a4 4 0 1 0 8 0a4 4 0 1 0-8 0M2.4 8.8L5 1L7.6 8.8M3 6.2H7", // circled a
    "M3 1H7V9H3ZM5 4.6V5.4",
    "M3.4 2.6L5.4 1V9M3 9H7.6",
    "M6.6 .6Q4.4 .6 4.6 3T3 5Q4.8 5 4.6 7T6.6 9.4",
    "M3.4 .6Q5.6 .6 5.4 3T7 5Q5.2 5 5.4 7T3.4 9.4",
    "M7 1.4L2.6 5L7 8.6",
    "M3 1.4L7.4 5L3 8.6",
    "M2 3.6H8M2 6.4H8",
    "M7 1L3 9",
    "M7.4 2.4Q2.6 .6 2.8 3.4T7.2 6.4T2.6 7.8M5 .2V9.8",
  ].map((d) => new Path2D(d));
  const LEVELS = 9;

  const rain = (() => {
    const hero = $(".hero");
    const canvas = $("canvas", hero);
    const ctx = canvas.getContext("2d");
    const [eye, pupil] = [new Path2D(EYE.eye), new Path2D(EYE.pupil)];
    let cell, cols, rows, sheet, px, sign, glow, lid, ball, comes, drops, at, scale;
    let gaze = [0, 0];
    let aim = null;
    let sun = null;
    let ring = null;
    let blink = 0;
    let seen = true;
    let tick = 0;
    let last = 0;
    let going = false;

    /** How much of each cell a shape covers, the shape moved and squeezed as said. */
    const cover = (shape, dx = 0, dy = 0, open = 1) => {
      const c = Object.assign(document.createElement("canvas"), { width: cols, height: rows });
      const g = c.getContext("2d", { willReadFrequently: true });
      g.translate(at[0], at[1] + 520 * scale * (1 - open));
      g.scale(scale, scale * open);
      g.translate(dx, dy);
      g.fill(shape);
      const d = g.getImageData(0, 0, cols, rows).data;
      return Float32Array.from({ length: cols * rows }, (_, i) => d[i * 4 + 3] / 255);
    };

    const size = () => {
      const { width, height } = hero.getBoundingClientRect();
      const text = $("div", hero).getBoundingClientRect().height;
      const wide = width > 1100;
      // The eye has the room the words leave: beside them on a wide page, above them on a narrow one.
      const box = wide ? { x: width * 0.45, y: height * 0.05, w: width * 0.53, h: height * 0.88 } : { x: width * 0.03, y: 8, w: width * 0.94, h: Math.max(170, height - text - 56) };
      if (document.dir === "rtl") box.x = width - box.x - box.w;
      const s = Math.min(box.w / 790, box.h / 720);
      cell = Math.max(6, Math.min(13, (790 * s) / (wide ? 74 : 56)));
      const ratio = Math.min(2, devicePixelRatio || 1);
      px = Math.round(cell * ratio);
      cell = px / ratio;
      cols = Math.ceil(width / cell);
      rows = Math.ceil(height / cell);
      canvas.width = cols * px;
      canvas.height = rows * px;
      canvas.style.width = `${cols * cell}px`;
      canvas.style.height = `${rows * cell}px`;
      scale = s / cell;
      at = [(box.x + (box.w - 790 * s) / 2) / cell - 125 * scale, (box.y + (box.h - 720 * s) / 2) / cell - 195 * scale];

      sheet = Object.assign(document.createElement("canvas"), { width: SIGNS.length * px, height: LEVELS * px });
      const g = sheet.getContext("2d");
      for (let l = 0; l < LEVELS; l++)
        SIGNS.forEach((p, i) => {
          g.setTransform((px * 0.8) / 10, 0, 0, (px * 0.8) / 10, (i + 0.1) * px, (l + 0.1) * px);
          g.globalAlpha = ((l + 1) / LEVELS) ** 1.25;
          g.strokeStyle = "#fff";
          g.lineWidth = 1.1 + (l / LEVELS) * 0.9;
          g.stroke(p);
        });

      const n = cols * rows;
      sign = Uint8Array.from({ length: n }, () => Math.random() * SIGNS.length);
      glow = new Float32Array(n);
      comes = comes?.length === n ? comes : Float32Array.from({ length: n }, () => 6 + Math.random() * 34);
      drops = Array.from({ length: cols }, () => ({ y: Math.random() * rows * 1.6 - rows * 0.6, v: 0.35 + Math.random() * 0.75 }));
      // Rain that has fallen for a while already.
      for (let i = 0; i < 60; i++) fall();
      lid = cover(eye);
      ball = cover(pupil, ...gaze);
      draw();
    };

    const fall = () => {
      for (let i = 0; i < glow.length; i++) glow[i] *= 0.93;
      drops.forEach((d, x) => {
        d.y += d.v;
        const y = Math.floor(d.y);
        if (y >= 0 && y < rows) {
          glow[y * cols + x] = 1;
          sign[y * cols + x] = Math.random() * SIGNS.length;
        }
        if (d.y > rows + 20) Object.assign(d, { y: -Math.random() * rows * 0.7, v: 0.35 + Math.random() * 0.75 });
      });
      for (let i = 0; i < 40; i++) sign[Math.floor(Math.random() * sign.length)] = Math.random() * SIGNS.length;
    };

    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const near = 13;
      for (let y = 0, i = 0; y < rows; y++)
        for (let x = 0; x < cols; x++, i++) {
          let b = glow[i] * 0.34;
          const shape = Math.max(lid[i], ball[i]);
          if (shape > 0.3 && (stopped || tick > comes[i])) b = Math.max(b, shape * (0.72 + 0.28 * glow[i]) + 0.1);
          if (sun) {
            const d = Math.hypot(x - sun[0], y - sun[1]);
            if (d < near) b += (1 - d / near) * (shape > 0.3 ? 0.4 : 0.42);
          }
          if (ring) {
            const d = Math.abs(Math.hypot(x - ring[0], y - ring[1]) - ring[2]);
            if (d < 2.2) b += 0.75 * (1 - d / 2.2) * Math.max(0, 1 - ring[2] / 70);
          }
          if (b < 0.05) continue;
          const l = Math.min(LEVELS - 1, Math.floor(b * LEVELS));
          ctx.drawImage(sheet, sign[i] * px, l * px, px, px, x * px, y * px, px, px);
        }
    };

    const frame = (now) => {
      if (stopped || !seen || document.hidden) return void (going = false);
      requestAnimationFrame(frame);
      if (now - last < 48) return;
      last = now;
      tick++;
      fall();
      // It looks at the pointer; with none, around.
      const to = aim ?? [Math.sin(tick / 34) * 46, Math.sin(tick / 21) * 7];
      gaze = gaze.map((g, i) => g + (to[i] - g) * 0.22);
      ball = cover(pupil, ...gaze, blink ? [0.12, 0.05, 0.4][blink - 1] : 1);
      if (blink || tick % 97 === 0) {
        blink = blink === 3 ? 0 : blink + 1;
        lid = cover(eye, 0, 0, blink ? [0.45, 0.3, 0.7][blink - 1] : 1);
      }
      if (ring && (ring[2] += 2.6) > 70) ring = null;
      draw();
    };
    const wake = () => {
      if (going || stopped) return;
      going = true;
      requestAnimationFrame(frame);
    };

    addEventListener("pointermove", (e) => {
      const r = canvas.getBoundingClientRect();
      const [x, y] = [(e.clientX - r.left) / cell, (e.clientY - r.top) / cell];
      sun = y < rows ? [x, y] : null;
      const [dx, dy] = [x - (at[0] + 487 * scale), y - (at[1] + 501 * scale)];
      const far = Math.max(1, Math.hypot(dx, dy) / 18);
      aim = [(dx / far) * 3.6, (dy / far) * 0.9];
    });
    document.addEventListener("pointerleave", () => (sun = aim = null));
    const wink = (x, y) => {
      ring = [x ?? at[0] + 487 * scale, y ?? at[1] + 501 * scale, 0];
      blink = 1;
      wake();
    };
    hero.addEventListener("pointerdown", (e) => {
      const r = canvas.getBoundingClientRect();
      if (!e.target.closest("a")) wink((e.clientX - r.left) / cell, (e.clientY - r.top) / cell);
    });
    new IntersectionObserver(([e]) => {
      seen = e.isIntersecting;
      wake();
    }).observe(hero);
    document.addEventListener("visibilitychange", wake);
    let later;
    let was = 0;
    new ResizeObserver(() => {
      // A phone's address bar comes and goes: only another width counts.
      if (Math.abs(hero.clientWidth - was) < 2) return;
      was = hero.clientWidth;
      clearTimeout(later);
      later = setTimeout(() => (size(), wake()), cols ? 150 : 0);
    }).observe(hero);
    document.fonts?.ready.then(() => cols && size());
    return { wake, wink };
  })();
  if (stopped) setStopped(true);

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
