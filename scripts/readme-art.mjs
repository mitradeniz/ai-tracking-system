#!/usr/bin/env node
// Draws the animated pictures at the top of the READMEs:
//   docs/images/matrix.svg, matrix-tr.svg  code rain, the name in block letters, the logo (logo.svg), a glider, a typed line; black, white and grey
//   docs/images/ethos.svg, ethos-tr.svg    a terminal that types the six lines of the ethos
// Run: node scripts/readme-art.mjs
// Plain SVG with CSS and SMIL animation, so GitHub shows them as images (no scripts, no fonts to load).
// Text is placed character by character on a fixed grid, so it lines up with any monospace font.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "docs", "images");

/** "AI TRACKING" in the ANSI Shadow figlet font. */
const TITLE = [
  " █████╗ ██╗    ████████╗██████╗  █████╗  ██████╗██╗  ██╗██╗███╗   ██╗ ██████╗ ",
  "██╔══██╗██║    ╚══██╔══╝██╔══██╗██╔══██╗██╔════╝██║ ██╔╝██║████╗  ██║██╔════╝ ",
  "███████║██║       ██║   ██████╔╝███████║██║     █████╔╝ ██║██╔██╗ ██║██║  ███╗",
  "██╔══██║██║       ██║   ██╔══██╗██╔══██║██║     ██╔═██╗ ██║██║╚██╗██║██║   ██║",
  "██║  ██║██║       ██║   ██║  ██║██║  ██║╚██████╗██║  ██╗██║██║ ╚████║╚██████╔╝",
  "╚═╝  ╚═╝╚═╝       ╚═╝   ╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝╚═╝  ╚═╝╚═╝╚═╝  ╚═══╝ ╚═════╝ ",
];

const TEXT = {
  en: {
    tagline: "▌ the plan is the program · the agents are the processes · you are root",
    matrixLabel: "AI TRACKING SYSTEM, in white block letters over falling code rain, with the logo (the Eye of Ra and .ai, its a a circled A) and a glider. A line types itself: the plan is the program, the agents are the processes, you are root.",
    window: "agents@127.0.0.1: ~/plan",
    ethos: [
      ["no masters. just agents.", "every chat runs in its own session. you write the plan, not the orders."],
      ["follow the green task.", "green = all it waits for is done and its chat is free. send it."],
      ["the board knows.", "every task says why it waits. every problem comes with its fix."],
      ["sleep. the manager has the keys.", "an AI CLI answers, approves and re-plans while you are away."],
      ["information wants to be tracked.", "every report is an event. the board is just the replay."],
      ["127.0.0.1 or nothing.", "no account. no cloud. no telemetry."],
    ],
  },
  tr: {
    tagline: "▌ plan programdır · ajanlar süreçlerdir · root sensin",
    matrixLabel: "AI TRACKING SYSTEM, akan kod yağmurunun üstünde beyaz blok harflerle; logo (Ra'nın Gözü ve a'sı daire içinde A olan .ai) ve bir glider. Bir satır kendini yazar: plan programdır, ajanlar süreçlerdir, root sensin.",
    window: "ajanlar@127.0.0.1: ~/plan",
    ethos: [
      ["efendi yok. sadece ajanlar.", "her sohbet kendi oturumunda çalışır. sen emir değil plan yazarsın."],
      ["yeşil görevi takip et.", "yeşil = beklediği her şey bitti ve sohbeti boşta. gönder."],
      ["pano bilir.", "her görev neden beklediğini söyler. her sorun çözümüyle gelir."],
      ["sen uyu, anahtarlar yöneticide.", "bir yapay zekâ CLI'ı sen yokken yanıtlar, onaylar, yeniden planlar."],
      ["bilgi takip edilmek ister.", "her rapor bir olaydır. pano sadece tekrar oynatımdır."],
      ["127.0.0.1 ya da hiç.", "hesap yok. bulut yok. telemetri yok."],
    ],
  },
};

const GREEN = "#00ff41";
const PALE = "#d8ffe0";
const DIM = "#0f8a35";
/** The top picture has the logo's colors: black, white and grey. */
const WHITE = "#ffffff";
const GREY = "#77777c";
const RAIN = "#a4a4aa";
const MONO = `ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace`;
const KANA = "ﾊﾐﾋｰｳｼﾅﾓﾆｻﾜﾂｵﾘｱﾎﾃﾏｹﾒｴｶｷﾑﾕﾗｾﾈｽﾀﾇﾍ";
const BITS = "0101100111";

/** Always the same picture: a small seeded random. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const n = (v) => +v.toFixed(3);

/** Text on a monospace grid: each character at its own x, whatever font draws it. */
function grid(text, x, y, cw, attrs = "") {
  const chars = Array.from(text);
  const xs = chars.map((_, i) => n(x + i * cw)).join(" ");
  return `<text x="${xs}" y="${n(y)}" ${attrs}>${esc(text)}</text>`;
}

/**
 * Text that types itself, character by character, in a cycle: hidden until `begin`, typed at `step`
 * seconds a character, kept until `until`, then gone until the cycle starts again. A block cursor
 * follows the last character. SMIL, so it runs in an SVG shown as an image.
 */
function typed(id, text, x, y, cw, fs, { begin, step, until, cycle, cursor = true, cursorUntil = until, color = GREEN, attrs = "" }) {
  const count = Array.from(text).length;
  const times = [0];
  const widths = [0];
  const xs = [x];
  for (let k = 1; k <= count; k += 1) {
    times.push((begin + (k - 1) * step) / cycle);
    widths.push(k * cw + 1);
    xs.push(x + k * cw);
  }
  times.push(until / cycle);
  widths.push(0);
  xs.push(x);
  const kt = times.map((t) => n(t)).join(";");
  const clip = `<clipPath id="${id}"><rect x="${n(x - 1)}" y="${n(y - fs)}" height="${n(fs * 1.4)}" width="0"><animate attributeName="width" dur="${cycle}s" repeatCount="indefinite" calcMode="discrete" keyTimes="${kt}" values="${widths.map(n).join(";")}"/></rect></clipPath>`;
  const shown = `<g clip-path="url(#${id})">${grid(text, x, y, cw, attrs)}</g>`;
  const block = cursor
    ? `<rect class="blink" y="${n(y - fs * 0.82)}" width="${n(cw * 0.9)}" height="${n(fs * 1.02)}" fill="${color}" x="${n(x)}" opacity="0"><animate attributeName="x" dur="${cycle}s" repeatCount="indefinite" calcMode="discrete" keyTimes="${kt}" values="${xs.map(n).join(";")}"/><animate attributeName="opacity" dur="${cycle}s" repeatCount="indefinite" calcMode="discrete" keyTimes="0;${n(begin / cycle)};${n(cursorUntil / cycle)}" values="0;1;0"/></rect>`
    : "";
  return { defs: clip, body: shown + block };
}

/** Falling columns of katakana and bits, brightest at the head. */
function rain(rand, width, { gap = 20, rows = 22, size = 15, minDur = 6, maxDur = 12, opacity = 0.8 } = {}) {
  const out = [];
  for (let x = gap / 2; x < width; x += gap) {
    if (rand() < 0.18) continue;
    const len = 8 + Math.floor(rand() * (rows - 8));
    const spans = [];
    for (let i = 0; i < len; i += 1) {
      const r = rand();
      const ch = r < 0.62 ? KANA[Math.floor(rand() * KANA.length)] : r < 0.92 ? BITS[Math.floor(rand() * BITS.length)] : ":.=*+<>|"[Math.floor(rand() * 8)];
      const head = i === len - 1;
      const op = head ? 1 : n(0.1 + 0.8 * Math.pow(i / len, 1.6));
      spans.push(`<tspan x="0" y="${i * (size + 4)}"${head ? ` fill="${WHITE}"` : ""} fill-opacity="${op}">${esc(ch)}</tspan>`);
    }
    const dur = n(minDur + rand() * (maxDur - minDur));
    const delay = n(-rand() * dur);
    out.push(
      `<g transform="translate(${n(x)} 0)"><g class="rain" style="animation-duration:${dur}s;animation-delay:${delay}s"><text font-size="${size}" text-anchor="middle">${spans.join("")}</text></g></g>`,
    );
  }
  return `<g class="g" opacity="${opacity}">${out.join("")}</g>`;
}

/** The block letters: full blocks as cells, the box-drawing shadow as thin double lines. */
function blockTitle(x0, y0, cw, ch) {
  const cols = TITLE[0].length;
  const groups = [];
  for (let c = 0; c < cols; c += 1) {
    const parts = [];
    for (let r = 0; r < TITLE.length; r += 1) {
      const glyph = Array.from(TITLE[r])[c];
      const x = x0 + c * cw;
      const y = y0 + r * ch;
      const cx = x + cw / 2;
      const cy = y + ch / 2;
      const d = 2.2;
      const h = (a, b) => `M${n(a)} ${n(cy - d)}H${n(b)}M${n(a)} ${n(cy + d)}H${n(b)}`;
      const v = (a, b) => `M${n(cx - d)} ${n(a)}V${n(b)}M${n(cx + d)} ${n(a)}V${n(b)}`;
      if (glyph === "█") parts.push(`<rect class="b" x="${n(x)}" y="${n(y)}" width="${n(cw + 0.4)}" height="${n(ch + 0.4)}"/>`);
      else if (glyph === "═") parts.push(`<path d="${h(x, x + cw)}"/>`);
      else if (glyph === "║") parts.push(`<path d="${v(y, y + ch)}"/>`);
      else if (glyph === "╗") parts.push(`<path d="M${n(x)} ${n(cy - d)}H${n(cx + d)}V${n(y + ch)}M${n(x)} ${n(cy + d)}H${n(cx - d)}V${n(y + ch)}"/>`);
      else if (glyph === "╔") parts.push(`<path d="M${n(x + cw)} ${n(cy - d)}H${n(cx - d)}V${n(y + ch)}M${n(x + cw)} ${n(cy + d)}H${n(cx + d)}V${n(y + ch)}"/>`);
      else if (glyph === "╝") parts.push(`<path d="M${n(x)} ${n(cy + d)}H${n(cx + d)}V${n(y)}M${n(x)} ${n(cy - d)}H${n(cx - d)}V${n(y)}"/>`);
      else if (glyph === "╚") parts.push(`<path d="M${n(x + cw)} ${n(cy + d)}H${n(cx - d)}V${n(y)}M${n(x + cw)} ${n(cy - d)}H${n(cx + d)}V${n(y)}"/>`);
    }
    if (parts.length) groups.push(`<g class="col" style="animation-delay:${n(c * 0.022)}s">${parts.join("")}</g>`);
  }
  return groups.join("");
}

/** A glider on a small torus: its generations as frames that take turns. */
function glider(x0, y0, size, cell) {
  let live = new Set(["1,0", "2,1", "0,2", "1,2", "2,2"]);
  const frames = [];
  const gens = size * 4;
  for (let g = 0; g < gens; g += 1) {
    frames.push([...live].map((k) => k.split(",").map(Number)));
    const counts = new Map();
    for (const k of live) {
      const [x, y] = k.split(",").map(Number);
      for (let dx = -1; dx <= 1; dx += 1)
        for (let dy = -1; dy <= 1; dy += 1) {
          if (!dx && !dy) continue;
          const key = `${(x + dx + size) % size},${(y + dy + size) % size}`;
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
    }
    const next = new Set();
    for (const [k, c] of counts) if (c === 3 || (c === 2 && live.has(k))) next.add(k);
    live = next;
  }
  const tick = 0.22;
  const dots = [];
  for (let x = 0; x < size; x += 1) for (let y = 0; y < size; y += 1) dots.push(`<circle cx="${n(x0 + x * cell + cell / 2)}" cy="${n(y0 + y * cell + cell / 2)}" r="0.9"/>`);
  const body = frames
    .map(
      (cells, i) =>
        `<g class="frame" style="animation-duration:${n(gens * tick)}s;animation-delay:${n(i * tick - gens * tick)}s">${cells
          .map(([x, y]) => `<rect x="${n(x0 + x * cell + 1)}" y="${n(y0 + y * cell + 1)}" width="${cell - 2}" height="${cell - 2}" rx="1"/>`)
          .join("")}</g>`,
    )
    .join("");
  return { css: `@keyframes frame{0%{opacity:1}${n(100 / gens)}%{opacity:0}100%{opacity:0}}`, svg: `<g fill="${GREY}">${dots.join("")}</g><g fill="${WHITE}" filter="url(#glow)">${body}</g>` };
}

/** What is drawn in docs/images/logo.svg: the logo is changed there, not here. */
const logo = () => readFileSync(path.join(OUT, "logo.svg"), "utf8").replace(/<!--[^]*?-->|<\/?svg[^>]*>|\n/g, "");

function matrix(lang) {
  const t = TEXT[lang];
  const W = 1200;
  const H = 440;
  const rand = seeded(lang === "en" ? 1999 : 2001);
  const cw = 13;
  const ch = 22;
  const x0 = (W - TITLE[0].length * cw) / 2;
  const y0 = 92;
  const life = glider(1012, 258, 8, 11);
  const tagSize = 20;
  const tagCw = 12;
  const tagX = (W - Array.from(t.tagline).length * tagCw) / 2;
  const tag = typed("tag", t.tagline, tagX, 400, tagCw, tagSize, { begin: 1.6, step: 0.045, until: 13.6, cycle: 14, color: WHITE, attrs: `class="tag"` });
  const system = "SYSTEM";
  const sysCw = 34;
  const sysX = (W - (system.length - 1) * sysCw) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(t.matrixLabel)}">
<title>${esc(t.matrixLabel)}</title>
<style>
.g{font-family:${MONO};fill:${RAIN}}
.rain{animation-name:fall;animation-timing-function:linear;animation-iteration-count:infinite}
@keyframes fall{from{transform:translateY(-440px)}to{transform:translateY(460px)}}
.title{fill:${WHITE};stroke:${GREY};stroke-width:1.3;animation:glitch 7s steps(1) infinite}
.title .b{stroke:none}
.title path{fill:none}
.col{animation:wipe 14s ease-out infinite both}
@keyframes wipe{0%{opacity:0}5%{opacity:1}95%{opacity:1}100%{opacity:0}}
@keyframes glitch{0%{transform:none}86%{transform:translate(7px,0)}86.6%{transform:translate(-5px,1px)}87.2%{transform:none}93%{transform:translate(3px,0)}93.4%{transform:none}}
.scan{animation:scan 3.8s linear infinite}
@keyframes scan{from{transform:translateY(0)}to{transform:translateY(140px)}}
.sys{font-family:${MONO};font-size:30px;font-weight:700;fill:${WHITE}}
.tag{font-family:${MONO};font-size:${tagSize}px;fill:${WHITE}}
.anar{animation:pulse 3.2s ease-in-out infinite}
@keyframes pulse{50%{opacity:.7}}
.frame{opacity:0;animation-name:frame;animation-timing-function:steps(1);animation-iteration-count:infinite}
${life.css}
.blink{animation:blink 1s steps(1) infinite}
@keyframes blink{50%{fill-opacity:0}}
@media (prefers-reduced-motion:reduce){.rain,.col,.title,.scan,.anar,.blink{animation:none}.frame{animation:none}.frame:first-child{opacity:1}}
</style>
<defs>
<linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".15" stop-color="#fff"/><stop offset=".85" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<mask id="m"><rect width="${W}" height="${H}" fill="url(#fade)"/></mask>
<radialGradient id="hush" cx=".5" cy=".5" r=".5"><stop offset=".55" stop-color="#000" stop-opacity=".86"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
<radialGradient id="vig" cx=".5" cy=".5" r=".7"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".8"/></radialGradient>
<filter id="glow" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="2.6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<linearGradient id="beam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${WHITE}" stop-opacity="0"/><stop offset=".5" stop-color="${WHITE}" stop-opacity=".22"/><stop offset="1" stop-color="${WHITE}" stop-opacity="0"/></linearGradient>
<clipPath id="titleArea"><rect x="${n(x0 - 4)}" y="${y0 - 4}" width="${n(TITLE[0].length * cw + 8)}" height="${TITLE.length * ch + 8}"/></clipPath>
${tag.defs}
</defs>
<rect width="${W}" height="${H}" fill="#000"/>
<g mask="url(#m)">${rain(rand, W)}</g>
<ellipse cx="${W / 2}" cy="${y0 + 90}" rx="${W * 0.47}" ry="150" fill="url(#hush)"/>
<ellipse cx="216" cy="${y0 + TITLE.length * ch + 68}" rx="190" ry="88" fill="url(#hush)"/>
<ellipse cx="${W / 2}" cy="402" rx="${W * 0.4}" ry="34" fill="url(#hush)"/>
<g class="title" filter="url(#glow)">${blockTitle(x0, y0, cw, ch)}</g>
<g clip-path="url(#titleArea)"><rect class="scan" x="${n(x0 - 4)}" y="${y0 - 30}" width="${n(TITLE[0].length * cw + 8)}" height="30" fill="url(#beam)"/></g>
<g filter="url(#glow)">${Array.from(system)
    .map((c, i) => `<text class="sys" x="${n(sysX + i * sysCw)}" y="${y0 + TITLE.length * ch + 52}" text-anchor="middle">${c}</text>`)
    .join("")}</g>
<g class="anar" transform="translate(93 ${y0 + TITLE.length * ch + 8}) scale(0.142) translate(-120 -130)">${logo()}</g>
${life.svg}
${tag.body}
<rect width="${W}" height="${H}" fill="url(#vig)"/>
</svg>
`;
}

function ethos(lang) {
  const t = TEXT[lang];
  const W = 1200;
  const top = 34;
  const lh = 42;
  const H = top + 40 + (t.ethos.length + 1) * lh;
  const fs = 17;
  const cw = 10.2;
  const left = 66;
  const right = 430;
  const cycle = 20;
  const per = 2.3;
  const defs = [];
  const lines = [];
  t.ethos.forEach(([say, why], i) => {
    const y = top + 48 + i * lh;
    const begin = 0.6 + i * per;
    const shown = begin + Array.from(say).length * 0.035 + 0.15;
    const typedSay = typed(`l${i}`, say, left, y, cw, fs, { begin, step: 0.035, until: cycle - 0.6, cycle, cursorUntil: shown, attrs: `class="say"` });
    defs.push(typedSay.defs);
    lines.push(
      `<text class="prompt" x="36" y="${y}" opacity="0">❯<animate attributeName="opacity" dur="${cycle}s" repeatCount="indefinite" calcMode="discrete" keyTimes="0;${n((begin - 0.25) / cycle)};${n((cycle - 0.6) / cycle)}" values="0;1;0"/></text>`,
      typedSay.body,
      `<g opacity="0">${grid(why, right, y, cw, `class="why"`)}<animate attributeName="opacity" dur="${cycle}s" repeatCount="indefinite" keyTimes="0;${n(shown / cycle)};${n((shown + 0.5) / cycle)};${n((cycle - 0.6) / cycle)};1" values="0;0;1;1;0"/></g>`,
    );
  });
  const lastY = top + 48 + t.ethos.length * lh;
  const end = 0.6 + t.ethos.length * per;
  lines.push(
    `<g opacity="0"><text class="prompt" x="36" y="${lastY}">❯</text><rect class="blink" x="${left}" y="${n(lastY - fs * 0.82)}" width="${n(cw * 0.9)}" height="${n(fs * 1.02)}" fill="${GREEN}"/><animate attributeName="opacity" dur="${cycle}s" repeatCount="indefinite" calcMode="discrete" keyTimes="0;${n(end / cycle)};${n((cycle - 0.6) / cycle)}" values="0;1;0"/></g>`,
  );
  const label = t.ethos.map(([a, b]) => `${a} ${b}`).join(" ");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}">
<title>${esc(label)}</title>
<style>
text{font-family:${MONO};font-size:${fs}px}
.say{fill:${GREEN}}
.why{fill:#8fb39a}
.prompt{fill:${GREEN}}
.bar{font-size:13px;fill:#6f8a77}
.blink{animation:blink 1s steps(1) infinite}
@keyframes blink{50%{fill-opacity:0}}
@media (prefers-reduced-motion:reduce){.blink{animation:none}}
</style>
<defs>
<filter id="glow" x="-5%" y="-50%" width="110%" height="200%"><feGaussianBlur stdDeviation="1.6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<pattern id="lines" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="2" fill="#fff" fill-opacity=".018"/></pattern>
${defs.join("\n")}
</defs>
<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="12" fill="#050805" stroke="#1d3a25" stroke-width="2"/>
<path d="M1 ${top}H${W - 1}" stroke="#1d3a25" stroke-width="2"/>
<rect x="1" y="1" width="${W - 2}" height="${top - 1}" rx="12" fill="#0b120d"/>
<circle cx="24" cy="${top / 2 + 1}" r="6" fill="#ff5f57" fill-opacity=".85"/><circle cx="44" cy="${top / 2 + 1}" r="6" fill="#febc2e" fill-opacity=".85"/><circle cx="64" cy="${top / 2 + 1}" r="6" fill="#28c840" fill-opacity=".85"/>
<text class="bar" x="${W / 2}" y="${top / 2 + 5}" text-anchor="middle">${esc(t.window)}</text>
<g filter="url(#glow)">
${lines.join("\n")}
</g>
<rect x="1" y="${top}" width="${W - 2}" height="${H - top - 1}" fill="url(#lines)"/>
</svg>
`;
}

/** Written anew; the record of its origin (C2PA) that is in the file stays as it is. */
function write(name, svg) {
  const file = path.join(OUT, name);
  const record = existsSync(file) ? /<metadata><c2pa:manifest>[^]*?<\/metadata>/.exec(readFileSync(file, "utf8"))?.[0] : undefined;
  writeFileSync(file, record ? svg.replace(">", ' xmlns:c2pa="http://c2pa.org/manifest">').replace("</svg>", `${record}</svg>`) : svg);
}

for (const lang of ["en", "tr"]) {
  const suffix = lang === "en" ? "" : "-tr";
  write(`matrix${suffix}.svg`, matrix(lang));
  write(`ethos${suffix}.svg`, ethos(lang));
}
console.log("Wrote matrix.svg, matrix-tr.svg, ethos.svg, ethos-tr.svg in docs/images.");
