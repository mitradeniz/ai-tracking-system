// The pictures in the books, drawn as on the wall of a tomb: flat colours, everybody from the side, a band above and below.
// The one with the head of a falcon and the sun on it is the manager; the others are the chats, and the person is in white.
const C = { ink: "#2b1a0e", skin: "#9a5334", linen: "#efe3c4", gold: "#c9913f", red: "#a4482f", green: "#5f8a6c", blue: "#47708a", sand: "#cdaf78", night: "#26303f", stone: "#b99a68" };
const p = (d, fill, more = "") => `<path d="${d}" fill="${fill}"${more}/>`;
const line = (d, c = C.ink, w = 2) => p(d, "none", ` stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`);
const at = (x, y, what, s = 1, flip = false) => `<g transform="translate(${x} ${y}) scale(${flip ? -s : s} ${s})">${what}</g>`;
const disc = (x, y, r, fill, more = "") => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"${more}/>`;

const HEAD = p("M-6-123H7L12-112L8-108V-100H-5Z", C.skin) + p("M-10-124Q0-132 9-124L8-118L0-117V-101H-13Q-14-116-10-124Z", C.ink) + line("M3-114.500h5", C.ink, 1.8);
const FALCON = p("M-10-100V-117Q-8-129 3-128Q12-126 13-118L20-113L12-110Q10-104 8-100Z", C.blue) + p("M-10-100V-114L-2-110V-100Z", C.gold) + line("M4-118h5M5-117l-3 6", C.ink, 2) + disc(1, -139, 11, C.red) + line("M-10-139a11 11 0 0 1 22 0", C.gold, 2.5);
const LEGS = p("M-10-50L-16-3H-4L3-46Z", "#7d4128") + p("M-17-4H0V0H-17Z", "#7d4128") + p("M0-50L10-3H22L12-50Z", C.skin) + p("M10-4H28V0H10Z", C.skin);
const TORSO = p("M-17-97H17L11-64H-11Z", C.skin) + p("M-15-97H15L9-88H-9Z", C.gold);
/** Somebody who stands: where, how large, which way, with which arms. */
const man = (x, y, { s = 1, flip = false, arms = "M14-92L30-78L46-84", head = HEAD, kilt = C.linen, holds = "" } = {}) =>
  at(x, y, LEGS + p("M-13-67H13L19-36H-17Z", kilt) + line("M2-66L6-37", C.sand, 1.5) + TORSO + head + holds + line(arms, C.skin, 6.5), s, flip);
const boss = (x, y, o = {}) => man(x, y, { head: FALCON, kilt: C.gold, arms: "M14-92L32-88L44-100", holds: line("M44-122V0", C.ink, 3) + line("M38-122h12l4 6", C.ink, 3), ...o });
/** Somebody who sits on the ground and writes. */
const scribe = (x, y, { s = 1, flip = false, kilt = C.linen } = {}) =>
  at(x, y, p("M-28 0Q-26-17-8-20H14Q34-16 36 0Z", kilt) + `<g transform="translate(0 46)">${TORSO}${HEAD}</g>` + p("M2-24H44L48-16H6Z", "#f6edd2", ` stroke="${C.ink}" stroke-width="1.5"`) + line("M14-46L30-36L26-25M-12-46L-4-28L14-24", C.skin, 6) + line("M26-25l8-14", C.ink, 2), s, flip);

const pyramid = (x, y, w, h, fill = C.stone) => {
  const rows = Math.round(h / 16);
  let d = "";
  for (let r = 1; r < rows; r++) {
    const [yy, half] = [y - (h * r) / rows, (w / 2) * (1 - r / rows)];
    d += `M${(x - half).toFixed(1)} ${yy.toFixed(1)}H${(x + half).toFixed(1)}`;
    const low = (w / 2) * (1 - (r - 1) / rows);
    for (let k = -low + (r % 2 ? 14 : 26); k < low - 8; k += 26) d += `M${(x + k).toFixed(1)} ${(yy + h / rows).toFixed(1)}V${yy.toFixed(1)}`;
  }
  return p(`M${x - w / 2} ${y}L${x} ${y - h}L${x + w / 2} ${y}Z`, fill) + p(`M${x} ${y - h}L${x + w / 2} ${y}H${x + w * 0.16}Z`, "#8d7048") + `<clipPath id="c${x}${y}${w}"><path d="M${x - w / 2} ${y}L${x} ${y - h}L${x + w / 2} ${y}Z"/></clipPath><g clip-path="url(#c${x}${y}${w})">${line(d, "#6e5433", 1.2)}</g>`;
};
const block = (x, y, w = 40, h = 26) => p(`M${x} ${y}h${w}v${-h}h${-w}Z`, C.sand, ` stroke="${C.ink}" stroke-width="1.6"`);
const palm = (x, y, s = 1) => at(x, y, line("M0 0Q6-40 0-86", "#7a5630", 7) + ["M0-86Q-24-110-46-88", "M0-86Q-34-92-44-62", "M0-86Q24-110 46-88", "M0-86Q34-92 44-62", "M0-86Q-6-114 4-126"].map((d) => line(d, C.green, 7)).join(""), s);
const star = (x, y, s = 1) => line(`M${x - 5 * s} ${y}h${10 * s}M${x - 3 * s} ${y - 4 * s}l${6 * s} ${8 * s}M${x + 3 * s} ${y - 4 * s}l${-6 * s} ${8 * s}`, "#f1dfae", 1.6);
const jar = (x, y, fill = C.red, s = 1) => at(x, y, p("M-8 0Q-20-20-9-38V-46H9V-38Q20-20 8 0Z", fill, ` stroke="${C.ink}" stroke-width="1.6"`) + line("M-15-24H15M-14-19H14", C.gold, 2), s);
/** Signs as they are carved: enough to be writing, too little to be read. */
const SIGNS = ["M4 0V8M1 3h6M4 3a2 2.500 0 1 1 .1 0", "M0 4Q4 0 8 4Q4 8 0 4M4 4h.1", "M0 3l2-2 2 2 2-2 2 2M0 7l2-2 2 2 2-2 2 2", "M4 0L8 8H0Z", "M1 8V1H7V5", "M0 6Q4 0 8 6Z", "M4 4m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0", "M1 1h6M1 4h6M1 7h6"];
const signs = (x, y, cols, rows, c = C.ink, step = 14, from = 0) => {
  let out = "";
  for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) out += `<path transform="translate(${x + k * step} ${y + r * step})" d="${SIGNS[(r * 3 + k * 5 + from) % SIGNS.length]}"/>`;
  return `<g fill="none" stroke="${c}" stroke-width="1.5" stroke-linecap="round">${out}</g>`;
};
const stela = (x, y, w, h, cols, rows, from = 0) => p(`M${x} ${y}V${y - h + w / 2}A${w / 2} ${w / 2} 0 0 1 ${x + w} ${y - h + w / 2}V${y}Z`, "#d9c08c", ` stroke="${C.ink}" stroke-width="2.5"`) + signs(x + (w - cols * 14) / 2 + 3, y - rows * 14 - 10, cols, rows, C.ink, 14, from);
const temple = (x, y, fill = C.sand) => p(`M${x} ${y}V${y - 96}h12V${y - 6}h22V${y - 96}h12V${y - 6}h22V${y - 96}h12V${y}Z`, fill, ` stroke="${C.ink}" stroke-width="1.8"`) + p(`M${x - 8} ${y - 96}h96v-14h-96Z`, C.red, ` stroke="${C.ink}" stroke-width="1.8"`) + p(`M${x - 13} ${y - 110}h106v-8h-106Z`, C.gold, ` stroke="${C.ink}" stroke-width="1.8"`);
const water = (y, w = 480) => p(`M0 ${y}H${w}V318H0Z`, C.blue) + [10, 24, 38].filter((d) => y + d < 316).map((d) => line(`M0 ${y + d}${"q10-7 20 0t20 0".repeat(Math.ceil(w / 40))}`, "#9fc0c4", 1.8)).join("");

const band = (y) => {
  const c = [C.red, C.linen, C.blue, C.linen, C.green, C.linen, C.gold, C.linen];
  return Array.from({ length: 48 }, (_, i) => p(`M${i * 10} ${y}h10v12h-10Z`, c[i % 8])).join("") + line(`M0 ${y}H480M0 ${y + 12}H480`, C.ink, 1.6);
};
const ground = (y = 318, c = C.sand) => p(`M0 ${y - 26}H480V318H0Z`, c) + line(`M0 ${y - 26}H480`, C.ink, 1.6);
const sun = (x, y, r = 26) => disc(x, y, r, C.red, ` stroke="${C.gold}" stroke-width="4"`);
const scene = (what, sky = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 344"><g>${sky ? p("M0 14H480V330H0Z", sky) : ""}${what}${band(6)}${band(320)}</g></svg>`;

export const pictures = {
  launch: scene(sun(392, 74) + water(262) + p("M60 232Q80 286 150 286H330Q410 284 432 214Q400 246 330 246H150Q96 248 60 232Z", "#7a5630", ` stroke="${C.ink}" stroke-width="2"`) + line("M240 246V58", C.ink, 5) + p("M246 66Q330 120 318 214H246Z", C.linen, ` stroke="${C.ink}" stroke-width="2"`) + p("M246 96Q300 110 316 140V160Q290 140 246 134Z", C.red) + man(130, 247, { s: 0.92, arms: "M14-92L34-96L52-108" }) + man(190, 247, { s: 0.92, arms: "M14-92L34-100L52-118" }) + boss(362, 246, { s: 0.92, flip: true })),
  app: scene(ground() + stela(178, 296, 124, 226, 7, 11) + man(112, 312, { s: 1.25, arms: "M14-92L36-96L54-104", holds: line("M50-112L62-100", C.ink, 4) }) + man(368, 312, { s: 1.25, flip: true, arms: "M14-92L36-80L54-76", holds: line("M50-84L62-70", C.ink, 4) }) + jar(36, 312, C.blue) + jar(442, 312, C.red)),
  night: scene([[40, 50], [92, 92], [150, 44], [214, 78], [266, 40], [330, 96], [446, 52], [430, 118], [30, 134], [180, 120]].map(([x, y]) => star(x, y, 1.2)).join("") + p("M388 42A30 30 0 1 0 412 96A34 34 0 0 1 388 42Z", "#f1dfae") + ground(318, "#7e6747") + p("M36 282h150v8h-150ZM42 290v18h8v-18ZM172 290v18h8v-18ZM36 282q-8-20 4-28l10 28Z", C.gold, ` stroke="${C.ink}" stroke-width="1.6"`) + p("M66 282Q70 256 110 258H178V282Z", C.linen, ` stroke="${C.ink}" stroke-width="1.6"`) + disc(58, 268, 12, C.skin) + p("M46 266A13 13 0 0 1 66 257L58 270Z", C.ink) + boss(236, 312, { s: 1.2 }) + scribe(340, 312, { s: 1.05 }) + scribe(424, 312, { s: 1.05 }), C.night),
  old: scene(sun(66, 70, 22) + ground() + pyramid(250, 294, 300, 214) + line("M262 100l-10 30l14 22l-16 28l10 20", C.ink, 3) + p("M300 178l36 0l14 22l-30 6Z", "#e9dcb8") + line("M352 292L396 172M372 292L412 180M358 276h20M366 254h20M374 232h20M382 210h20M390 190h18", "#6b4726", 4) + man(396, 196, { s: 0.7, flip: true, arms: "M14-92L34-98L50-96", holds: "" }) + block(40, 312) + block(84, 312) + block(62, 286) + man(140, 312, { s: 0.95, arms: "M14-92L30-86L42-90", holds: block(36, -78, 32, 22) })),
  two: scene(sun(240, 72) + ground() + p("M196 292Q226 304 214 318H280Q262 302 288 292Z", C.blue) + temple(30, 294) + temple(370, 294, "#bfa06a") + line("M110 200Q240 128 374 200", C.gold, 4) + man(160, 312, { arms: "M14-92L34-92L54-98", holds: p("M50-108h22v14h-22Z", "#f6edd2", ` stroke="${C.ink}" stroke-width="1.5"`) }) + man(322, 312, { flip: true, arms: "M14-92L34-92L54-98" })),
  guard: scene(ground() + p("M160 294V92H320V294Z", C.sand, ` stroke="${C.ink}" stroke-width="2.5"`) + p("M186 294V122H294V294Z", C.ink) + p("M192 294V128H238V294ZM242 294V128H288V294Z", "#7a5630") + line("M196 212H284", C.gold, 7) + p("M150 92H330V74H150Z", C.red, ` stroke="${C.ink}" stroke-width="2"`) + line("M204 83Q240 60 276 83Q240 104 204 83M240 83h.1", C.linen, 4) + man(110, 312, { s: 1.2, arms: "M14-92L30-80L40-90", holds: line("M40-140V0", C.ink, 3) + p("M34-138L40-156L46-138Z", C.gold) }) + man(370, 312, { s: 1.2, flip: true, arms: "M14-92L30-80L40-90", holds: line("M40-140V0", C.ink, 3) + p("M34-138L40-156L46-138Z", C.gold) }) + line("M426 314q-12-8 0-14t0-14t2-14q8-10 14 0", C.green, 7)),
  game: scene(ground() + p("M170 262H310V274H170ZM182 274V312H192V274ZM288 274V312H298V274Z", "#7a5630", ` stroke="${C.ink}" stroke-width="1.8"`) + Array.from({ length: 10 }, (_, i) => p(`M${175 + i * 13} 250h13v12h-13Z`, i % 2 ? C.linen : C.blue, ` stroke="${C.ink}" stroke-width="1"`)).join("") + [182, 221, 260, 286].map((x, i) => p(`M${x - 5} 250L${x} 230L${x + 5} 250Z`, i % 2 ? C.red : C.gold, ` stroke="${C.ink}" stroke-width="1.4"`)).join("") + man(120, 312, { s: 1.15, arms: "M14-92L36-74L52-68" }) + man(360, 312, { s: 1.15, flip: true, arms: "M14-92L36-80L46-68" }) + palm(44, 296, 1.2) + palm(440, 296, 1.2) + sun(240, 80, 30)),
  words: scene(ground() + stela(150, 296, 180, 244, 11, 5) + signs(168, 140, 11, 3, C.red, 14, 3) + signs(168, 190, 11, 1, C.blue, 14, 6) + line("M160 183H320M160 207H320", C.gold, 2.5) + scribe(84, 312, { s: 1.25 }) + scribe(400, 312, { s: 1.25, flip: true })),
  data: scene(ground() + p("M282 294V178Q330 96 378 178V294Z", C.sand, ` stroke="${C.ink}" stroke-width="2.2"`) + p("M382 294V196Q420 128 458 196V294Z", "#bfa06a", ` stroke="${C.ink}" stroke-width="2.2"`) + p("M316 294V236H344V294Z", C.ink) + line("M250 294L306 168M266 294L318 176M256 280h16M264 262h16M272 244h16M280 226h16M288 208h16M296 190h16", "#6b4726", 3.5) + jar(36, 312, C.red, 1.1) + jar(74, 312, C.blue, 1.1) + jar(112, 312, C.green, 1.1) + man(214, 312, { s: 1.1, arms: "M14-92L22-118L10-130", holds: at(4, -128, p("M-8 0Q-20-20-9-38V-46H9V-38Q20-20 8 0Z", C.red, ` stroke="${C.ink}" stroke-width="1.6"`), 0.8) }) + man(156, 312, { s: 1.1, arms: "M14-92L22-118L10-130", holds: at(4, -128, p("M-8 0Q-20-20-9-38V-46H9V-38Q20-20 8 0Z", C.blue, ` stroke="${C.ink}" stroke-width="1.6"`), 0.8) }) + sun(84, 76)),
  docs: scene(ground() + p("M96 70H400V232H96Z", "#f3e7c6", ` stroke="${C.ink}" stroke-width="2"`) + p("M82 62h18v178h-18ZM396 62h18v178h-18Z", C.gold, ` stroke="${C.ink}" stroke-width="2"`) + signs(116, 88, 19, 4) + signs(116, 150, 9, 5, C.red, 14, 2) + pyramid(330, 218, 104, 66) + scribe(166, 312, { s: 1.15 }) + scribe(250, 312, { s: 1.15 }) + man(350, 312, { s: 0.66, flip: true, arms: "M14-92L34-104L46-122" }) + palm(38, 296, 1.1)),
  hunt: scene(sun(410, 72, 24) + ground() + at(306, 244, p("M-62 30Q-70-44 0-52Q70-44 62 30Q34 58 0 58Q-34 58-62 30Z", C.blue, ` stroke="${C.ink}" stroke-width="3"`) + line("M0-50V56M-58-10Q0-30 58-10", C.ink, 3) + p("M-30-46Q0-86 30-46Q0-58-30-46Z", C.ink) + line("M-62 0l-24-12l-8 14M-62 26l-26 8l-2 18M62 0l24-12l8 14M62 26l26 8l2 18M-20-62l-14-18M20-62l14-18", C.ink, 5) + disc(-24, 18, 7, C.gold) + disc(24, 18, 7, C.gold)) + man(120, 312, { s: 1.3, arms: "M14-92L30-100L44-92", holds: line("M-20-128L86-70", C.ink, 4) + p("M82-78L102-62L78-64Z", C.gold) }) + man(48, 312, { s: 1.05, arms: "M14-92L30-84L42-96", holds: line("M42-96q16 6 14 22", C.ink, 3) })),
  many: scene(sun(240, 60, 22) + ground() + pyramid(92, 294, 150, 112) + pyramid(388, 294, 150, 112, "#c4a470") + pyramid(240, 294, 176, 150, "#a98a5a") + boss(240, 312, { s: 0.95 }) + man(66, 312, { s: 0.72, holds: block(40, -76, 26, 18) }) + man(130, 312, { s: 0.72 }) + man(350, 312, { s: 0.72, flip: true, holds: block(40, -76, 26, 18) }) + man(420, 312, { s: 0.72, flip: true })),
};

// --- the pages after the first: one picture for each step of the setting up ---------------------------
/** The person whose project it is: the one with the striped headcloth. */
const NEMES = p("M-6-123H7L12-112L8-108V-100H-5Z", C.skin) + p("M-12-96L-13-120Q-8-133 6-129L9-121L0-118V-108L-3-96Z", C.gold) + line("M-12-117L-1-114M-12-110L-2-108M-12-103L-3-102M-9-124L4-122", C.blue, 2.6) + line("M3-114.500h5", C.ink, 1.8);
const you = (x, y, o = {}) => man(x, y, { head: NEMES, kilt: "#f7eed4", ...o });
const scroll = (x, y, w, h, cols, rows, from = 0, c = C.ink) => p(`M${x} ${y}h${w}v${h}h${-w}Z`, "#f3e7c6", ` stroke="${C.ink}" stroke-width="1.8"`) + p(`M${x - 5} ${y - 5}h${w + 10}v9h${-w - 10}ZM${x - 5} ${y + h - 4}h${w + 10}v9h${-w - 10}Z`, C.gold, ` stroke="${C.ink}" stroke-width="1.8"`) + signs(x + (w - cols * 14) / 2 + 3, y + 14, cols, rows, c, 14, from);
const roll = (x, y, c = "#f3e7c6") => p(`M${x} ${y}h34v10h-34Z`, c, ` stroke="${C.ink}" stroke-width="1.6"`) + line(`M${x + 17} ${y}v10`, C.red, 3);
const chest = (x, y) => p(`M${x} ${y}h92v-46h-92Z`, "#8a5f34", ` stroke="${C.ink}" stroke-width="2"`) + line(`M${x} ${y - 32}h92M${x + 30} ${y}v-46M${x + 62} ${y}v-46`, C.gold, 3);
const lamp = (x, y) => disc(x, y - 14, 26, "#f0c46a", ' opacity=".35"') + p(`M${x} ${y - 28}q9 10 0 18q-9-8 0-18Z`, C.red) + p(`M${x - 11} ${y - 10}h22q-3 11-11 11t-11-11Z`, C.gold, ` stroke="${C.ink}" stroke-width="1.5"`);
const eye = (x, y, s = 1) => at(x, y, line("M-34 0Q0-26 34 0Q0 22-34 0M-36-14Q0-42 38-12M-6 14v20M10 12q6 20 24 16", C.ink, 5) + disc(0, -2, 9, C.blue), s);
const beetle = (x, y, s = 1) => at(x, y, p("M-62 30Q-70-44 0-52Q70-44 62 30Q34 58 0 58Q-34 58-62 30Z", C.blue, ` stroke="${C.ink}" stroke-width="3"`) + line("M0-50V56M-58-10Q0-30 58-10", C.ink, 3) + p("M-30-46Q0-86 30-46Q0-58-30-46Z", C.ink) + line("M-62 0l-24-12l-8 14M-62 26l-26 8l-2 18M62 0l24-12l8 14M62 26l26 8l2 18M-20-62l-14-18M20-62l14-18", C.ink, 5), s);
const steps = (list) => list.map(([x, y], i) => `<ellipse cx="${x}" cy="${y + (i % 2 ? 5 : -5)}" rx="6" ry="3" fill="#6b4726"/>`).join("");
const snake = (x, y, c = C.green) => line(`M${x} ${y}q-12-8 0-14t0-14t2-14q8-10 14 0`, c, 7);
const scales = (x, y) => line(`M${x} ${y}V${y - 150}M${x - 62} ${y - 138}H${x + 62}M${x - 62} ${y - 138}l-20 58h40ZM${x + 62} ${y - 138}l-20 58h40Z`, "#6b4726", 4) + p(`M${x - 86} ${y - 80}h48q-6 16-24 16t-24-16ZM${x + 38} ${y - 80}h48q-6 16-24 16t-24-16Z`, C.gold, ` stroke="${C.ink}" stroke-width="1.8"`) + p(`M${x - 24} ${y}h48v-8h-48Z`, "#6b4726");
const boat = (x, y, s = 1) => at(x, y, p("M-150-30Q-130 22-60 22H110Q172 20 190-44Q164-14 110-14H-60Q-116-12-150-30Z", "#7a5630", ` stroke="${C.ink}" stroke-width="2"`), s);
const sail = (x, y, s = 1) => at(x, y, line("M0 0V-176", C.ink, 5) + p("M6-168Q84-118 74-28H6Z", C.linen, ` stroke="${C.ink}" stroke-width="2"`) + p("M6-138Q58-122 72-92V-72Q48-92 6-100Z", C.red), s);
const harp = (x, y) => line(`M${x} ${y}Q${x + 46} ${y - 10} ${x + 40} ${y - 104}`, "#6b4726", 7) + line([18, 34, 50, 66, 82].map((d) => `M${x + 41} ${y - 100 + d * 0.8}L${x + 2 + d * 0.1} ${y - 100 + d}`).join(""), C.gold, 2) + line(`M${x} ${y}V${y - 100}`, "#6b4726", 5);
const night = [[40, 50], [92, 92], [150, 44], [214, 78], [266, 40], [330, 96], [446, 52], [180, 120], [390, 110]].map(([x, y]) => star(x, y, 1.2)).join("") + p("M388 34A28 28 0 1 0 410 84A32 32 0 0 1 388 34Z", "#f1dfae");
const field = (x, y, c) => p(`M${x} ${y}h104v44h-104Z`, c, ` stroke="${C.ink}" stroke-width="1.8"`) + line([14, 30, 46, 62, 78, 92].map((d) => `M${x + d} ${y + 38}v-12m-4 4l4-5l4 5`).join(""), "#2f5a40", 2);
const holdsBlock = block(36, -78, 32, 22);
const holdsJar = (c) => at(4, -128, p("M-8 0Q-20-20-9-38V-46H9V-38Q20-20 8 0Z", c, ` stroke="${C.ink}" stroke-width="1.6"`), 0.8);
const carries = (x, c, s = 1, flip = false) => man(x, 312, { s, flip, arms: "M14-92L22-118L10-130", holds: holdsJar(c) });
const points = "M14-92L34-100L56-108";
const reads = (x, y, o = {}) => man(x, y, { arms: "M14-92L30-84L40-92", holds: p("M34-112h22v30h-22Z", "#f6edd2", ` stroke="${C.ink}" stroke-width="1.6"`) + line("M38-105h14M38-99h14M38-93h10", C.red, 1.6), ...o });

/** The work as a pyramid that rises: a little more of it at every station, until it stands. */
const rising = (n) => {
  const w = 440 / n;
  return scene(sun(430, 66, 20) + ground() + Array.from({ length: n }, (_, i) => {
    const [x, full, high] = [20 + w * (i + 0.5), w * 0.94, w * 1.02];
    const rows = Math.max(1, Math.round((6 * (i + 1)) / n));
    let out = "";
    for (let r = 0; r < rows; r++) {
      const half = (full / 2) * (1 - r / 6);
      const k = Math.max(1, 6 - r);
      for (let b = 0; b < k; b++) out += p(`M${(x - half + (2 * half * b) / k).toFixed(1)} ${(294 - (high * r) / 6).toFixed(1)}h${((2 * half) / k).toFixed(1)}v${(-high / 6).toFixed(1)}h${((-2 * half) / k).toFixed(1)}Z`, r % 2 ? "#c4a470" : C.stone, ` stroke="${C.ink}" stroke-width="1.3"`);
    }
    const top = 294 - (high * rows) / 6;
    if (i === n - 1) out += p(`M${x - 13} ${top}h26l-13-20Z`, C.gold, ` stroke="${C.ink}" stroke-width="1.5"`);
    return out + (i < n - 1 ? man(x + (i % 2 ? 8 : -6), top, { s: 0.5, flip: i % 2 === 1, holds: block(36, -78, 32, 22) }) : "");
  }).join("") + (n > 0 ? you(20 + w * (n - 0.98), 314, { s: 0.62, arms: "M14-92L30-112L34-132" }) : ""));
};

const S = {
  launch: [
    scene(sun(240, 68, 24) + ground() + stela(204, 294, 72, 118, 4, 5) + man(118, 312, { s: 1.2, arms: "M14-92L40-90L70-84" }) + man(362, 312, { s: 1.2, flip: true, arms: "M14-92L40-90L70-84" }) + jar(38, 312, C.green) + jar(440, 312, C.blue)),
    scene(ground() + p("M20 294V96h150v198ZM310 294V96h150v198Z", "#d9c08c", ` stroke="${C.ink}" stroke-width="2"`) + p("M12 96h166v-14h-166ZM302 96h166v-14h-166Z", C.red, ` stroke="${C.ink}" stroke-width="2"`) + signs(36, 116, 8, 3, C.blue) + man(80, 312, { s: 1.05, arms: points, holds: line("M52-108l14-12", C.ink, 4) }) + jar(140, 312, C.red) + stela(216, 294, 48, 84, 2, 3) + line("M170 240Q194 262 216 240M264 240Q288 262 310 240", C.gold, 4) + block(330, 312, 34, 24) + block(364, 312, 34, 24) + block(347, 288, 34, 24) + man(430, 312, { s: 1.05, flip: true, arms: "M14-92L30-80L44-76" })),
    scene(sun(66, 66, 22) + p("M0 268H210V318H0Z", C.sand) + line("M0 268H210V318", C.ink, 1.6) + p("M210 280H480V318H210Z", C.blue) + line(`M212 294${"q10-7 20 0t20 0".repeat(7)}`, "#9fc0c4", 1.8) + boat(338, 272, 0.78) + sail(330, 262, 1) + man(268, 262, { s: 0.75 }) + man(424, 262, { s: 0.75, flip: true }) + you(110, 290, { s: 1.35, arms: "M14-92L38-112L48-136" })),
  ],
  app: [
    scene(sun(240, 64, 20) + ground(318, "#c9aa70") + [[14, C.sand], [130, "#a9b07a"], [246, C.sand], [362, "#a9b07a"]].map(([x, c]) => field(x, 262, c)).join("") + [66, 182, 298, 414].map((x) => man(x, 264, { s: 1, holds: line("M44-122V-20M36-20h16", C.ink, 3), arms: "M14-92L30-84L44-90" })).join("")),
    scene(ground() + line("M120 294V120H360V294", "#b79b6a", 2) + block(170, 312, 70, 34) + block(240, 312, 70, 34) + block(205, 278, 70, 34) + man(130, 312, { s: 1.15, arms: "M14-92L34-74L54-66" }) + scribe(390, 312, { s: 0.95, flip: true }) + scribe(446, 312, { s: 0.95, flip: true }) + scroll(280, 84, 92, 62, 5, 3, 2, C.blue) + sun(60, 70, 20)),
    scene(ground() + scroll(176, 74, 128, 168, 8, 10) + scribe(110, 312, { s: 1.2 }) + man(376, 312, { s: 1.3, flip: true, arms: "M14-92L34-100L50-112", holds: line("M50-140V-40", C.red, 4) + line("M46-130h8M46-110h8M46-90h8M46-70h8", C.ink, 2) }) + jar(448, 312, C.green)),
  ],
  night: [
    scene(p("M0 14H480V330H0Z", "#c98a55") + sun(92, 250, 40) + ground(318, "#a07a4c") + [210, 252, 294, 336, 378].map((x, i) => jar(x, 312, [C.red, C.blue, C.green, C.gold, C.blue][i], 1.05)).join("") + you(152, 312, { s: 1.2, arms: "M14-92L36-84L54-74" }) + man(436, 312, { s: 1.1, flip: true, holds: at(44, -76, p("M-8 0Q-20-20-9-38V-46H9V-38Q20-20 8 0Z", C.red), 0.8) })),
    scene(night + ground(318, "#7e6747") + boss(92, 312, { s: 1.35, arms: points }) + [218, 316, 414].map((x) => scribe(x, 312, { s: 1.05 }) + lamp(x + 26, 252)).join(""), C.night),
    scene(p("M0 14H480V200H0Z", "#e3b98a") + sun(240, 206, 46) + ground(318) + p("M0 200h480v92h-480Z", C.sand) + scroll(186, 104, 108, 154, 6, 9) + boss(134, 312, { s: 1.25 }) + you(352, 312, { s: 1.25, flip: true, arms: "M14-92L30-84L40-92" })),
  ],
  old: [
    scene(ground() + p("M196 294V60h210v234Z", "#c4a470", ` stroke="${C.ink}" stroke-width="2.5"`) + signs(214, 80, 13, 12) + line("M300 60l-12 44l20 30l-24 44l14 40l-10 76", C.ink, 4) + man(120, 312, { s: 1.35, arms: "M14-92L34-92L50-100" }) + lamp(196, 172)),
    scene(ground() + temple(196, 294) + line("M170 294V150M300 294V150M160 220h150M160 170h150M170 294L300 220M300 294L170 220", "#6b4726", 5) + man(104, 312, { s: 1.15, arms: points, holds: line("M56-108V-30", C.ink, 1.6) + p("M50-30h12l-6 14Z", C.red) }) + scribe(384, 312, { s: 1.2, flip: true }) + sun(60, 66, 20)),
    scene(ground() + pyramid(400, 294, 150, 128) + man(60, 312, { s: 1, holds: holdsBlock }) + man(150, 312, { s: 1, holds: holdsBlock }) + man(240, 312, { s: 1, holds: "" }) + p("M268 312l14-20l12 8l-4 12ZM298 312l6-16l16 6l4 10Z", C.sand, ` stroke="${C.ink}" stroke-width="1.6"`) + sun(130, 72, 24)),
  ],
  two: [
    scene(ground() + temple(22, 294) + temple(376, 294, "#bfa06a") + p("M222 294L228 112L240 92L252 112L258 294Z", C.gold, ` stroke="${C.ink}" stroke-width="2"`) + signs(235, 130, 1, 10) + line("M110 178Q170 140 228 156M252 156Q314 140 368 178", C.red, 3.5) + disc(168, 152, 7, C.linen, ` stroke="${C.ink}" stroke-width="1.6"`) + disc(312, 152, 7, C.linen, ` stroke="${C.ink}" stroke-width="1.6"`) + man(160, 312, { s: 0.9, arms: points }) + man(322, 312, { s: 0.9, flip: true, arms: points })),
    scene(sun(60, 66, 20) + ground() + temple(372, 294) + p("M150 306h150l18-12h-186Z", "#7a5630", ` stroke="${C.ink}" stroke-width="2"`) + block(168, 294, 116, 92) + signs(196, 222, 4, 3) + line("M310 298L344 246M150 298", "#6b4726", 3) + man(330, 312, { s: 1, arms: "M-12-92L-20-74L-8-66" }) + man(110, 312, { s: 1.05, arms: "M14-92L36-90L52-84" }) + man(56, 312, { s: 1.05, arms: "M14-92L36-90L48-88" })),
    scene(ground() + temple(16, 294) + temple(382, 294, "#bfa06a") + p("M206 312v-58h68v58Z", "#8a5f34", ` stroke="${C.ink}" stroke-width="2"`) + you(236, 282, { s: 1.15, arms: "M14-92L36-92L52-100M-14-92L-34-92L-50-100" }) + man(144, 312, { s: 0.85, arms: points, holds: p("M50-122h20v14h-20Z", "#f6edd2", ` stroke="${C.ink}" stroke-width="1.5"`) }) + man(338, 312, { s: 0.85, flip: true, arms: points, holds: p("M50-122h20v14h-20Z", "#f6edd2", ` stroke="${C.ink}" stroke-width="1.5"`) }) + sun(240, 70, 22)),
  ],
  guard: [
    scene(ground() + eye(300, 96, 1.5) + p("M208 294V166h190v128Z", "#c4a470", ` stroke="${C.ink}" stroke-width="2.2"`) + signs(224, 182, 12, 7) + man(130, 312, { s: 1.3, arms: "M-12-92L-22-74L-10-64" }) + lamp(178, 312)),
    scene(ground() + p("M186 306q-14-70 0-74h108q14 4 0 74Z", "#a87a44", ` stroke="${C.ink}" stroke-width="2.2"`) + line("M184 252h112M182 276h116", "#6b4726", 3) + snake(214, 232) + snake(246, 230, C.red) + snake(276, 232, C.blue) + man(126, 312, { s: 1.1, holds: at(48, -70, snake(0, 0), 0.7) }) + man(40, 312, { s: 1.1, holds: at(48, -70, snake(0, 0, C.red), 0.7) }) + you(388, 312, { s: 1.25, flip: true, arms: points }) + sun(240, 74, 22)),
    scene(ground() + scales(250, 294) + p("M178 214q10-18 20 0Z", C.linen, ` stroke="${C.ink}" stroke-width="1.6"`) + line("M312 214q-4-26 8-34", C.green, 5) + man(110, 312, { s: 1.25, holds: holdsBlock }) + man(396, 312, { s: 1.25, flip: true, arms: points }) + eye(250, 72, 0.8)),
  ],
  game: [
    scene(p("M70 232L150 104H410L330 232Z", "#8a5f34", ` stroke="${C.ink}" stroke-width="3"`) + Array.from({ length: 24 }, (_, i) => { const [r, c] = [Math.floor(i / 8), i % 8]; const q = (u, v) => `${(82 + u * 252 / 8 + (1 - v / 3) * 72).toFixed(0)} ${(114 + v * 36).toFixed(0)}`; return p(`M${q(c, r)}L${q(c + 1, r)}L${q(c + 1, r + 1)}L${q(c, r + 1)}Z`, (r + c) % 2 ? C.linen : C.blue, ` stroke="${C.ink}" stroke-width="1.4"`); }).join("") + p("M70 232H330V262H70ZM330 232L410 104V134L330 262Z", "#6b4726", ` stroke="${C.ink}" stroke-width="3"`) + [[170, 190, C.red], [232, 150, C.gold], [300, 196, C.red], [336, 146, C.gold]].map(([x, y, c]) => p(`M${x - 13} ${y}L${x} ${y - 46}L${x + 13} ${y}Z`, c, ` stroke="${C.ink}" stroke-width="2"`)).join("")),
    scene(ground() + scribe(70, 312, { s: 1.15 }) + scroll(178, 92, 96, 126, 3, 1) + pyramid(226, 206, 72, 58) + man(160, 312, { s: 1.15, arms: points, holds: line("M54-108l14-14", C.red, 4) }) + harp(340, 306) + scribe(424, 312, { s: 1.2, flip: true }) + sun(410, 70, 20)),
    scene(ground() + p("M170 262H310V274H170ZM182 274V312H192V274ZM288 274V312H298V274Z", "#7a5630", ` stroke="${C.ink}" stroke-width="1.8"`) + Array.from({ length: 10 }, (_, i) => p(`M${175 + i * 13} 250h13v12h-13Z`, i % 2 ? C.linen : C.blue, ` stroke="${C.ink}" stroke-width="1"`)).join("") + p("M196 250l6-20l6 20ZM250 250l6-20l6 20Z", C.red, ` stroke="${C.ink}" stroke-width="1.4"`) + you(126, 312, { s: 1.25, arms: "M14-92L36-74L56-72" }) + boss(362, 312, { s: 1.2, flip: true }) + man(436, 312, { s: 1 , flip: true }) + sun(240, 80, 26)),
  ],
  words: [
    scene(ground() + chest(196, 306) + roll(206, 246) + roll(240, 240, "#e2c58c") + roll(222, 230) + man(96, 312, { s: 1.15, holds: roll(34, -88), arms: "M14-92L36-80L52-78" }) + man(34, 312, { s: 1.15, holds: roll(34, -88, "#e2c58c"), arms: "M14-92L36-80L52-78" }) + man(384, 312, { s: 1.15, flip: true, holds: roll(34, -88), arms: "M14-92L36-80L52-78" }) + sun(300, 74, 22)),
    scene(ground() + stela(168, 294, 144, 232, 0, 0) + signs(192, 118, 2, 11, C.red) + signs(262, 118, 2, 11, C.blue, 14, 4) + line("M240 110V284", C.gold, 3) + line(Array.from({ length: 11 }, (_, i) => `M226 ${122 + i * 14}h26`).join(""), "#a98a5a", 1.4) + scribe(56, 312, { s: 1.05 }) + scribe(126, 312, { s: 1.05 }) + scribe(362, 312, { s: 1.05, flip: true }) + scribe(432, 312, { s: 1.05, flip: true })),
    scene(ground() + reads(140, 312, { s: 1.35 }) + reads(340, 312, { s: 1.35, flip: true }) + line("M196 96Q240 56 284 96M274 86l10 10l-14 2M284 250Q240 290 196 250M206 260l-10-10l14-2", C.red, 4) + jar(40, 312, C.blue) + jar(440, 312, C.green)),
  ],
  data: [
    scene(ground() + p("M196 190h270v8h-270ZM196 296h270v8h-270Z", "#7a5630") + [0, 1, 2, 3, 4].map((i) => jar(226 + i * 52, 190, [C.red, C.blue, C.green, C.gold, C.red][i], 1) + (i === 3 ? line(`M${226 + i * 52 - 14} 294v-44h28v44`, "#a98a5a", 2) : jar(226 + i * 52, 296, [C.blue, C.gold, C.red, C.green, C.blue][i], 1))).join("") + reads(100, 312, { s: 1.35 })),
    scene(ground() + p("M200 294V170Q240 100 280 170V294Z", C.sand, ` stroke="${C.ink}" stroke-width="2.2"`) + p("M226 294v-52h28v52Z", C.ink) + signs(222, 184, 3, 3) + carries(56, C.red) + carries(134, C.blue) + carries(342, C.green, 1, true) + carries(424, C.gold, 1, true) + sun(400, 66, 18)),
    scene(ground() + p("M264 294V110Q340 40 416 110V294Z", C.sand, ` stroke="${C.ink}" stroke-width="2.5"`) + p("M302 294V178h76v116Z", "#7a5630", ` stroke="${C.ink}" stroke-width="2.5"`) + line("M340 178v116M322 232h36", C.gold, 6) + you(196, 312, { s: 1.4, arms: "M14-92L38-88L62-82", holds: line("M58-82h26M80-82v8M74-82v8", C.gold, 5) }) + carries(98, C.blue) + carries(40, C.red)),
  ],
  docs: [
    scene(ground() + scroll(212, 64, 220, 196, 14, 12) + [0, 4, 8].map((r) => signs(228, 78 + r * 14, 14, 1, C.red, 14, r)).join("") + reads(118, 312, { s: 1.4 }) + palm(36, 296, 1)),
    scene(ground() + scroll(34, 76, 100, 120, 6, 7, 0) + scroll(190, 76, 100, 120, 6, 7, 3, C.blue) + scroll(346, 76, 100, 120, 6, 7, 5, C.red) + [76, 232, 388].map((x) => scribe(x, 312, { s: 1.15 })).join("")),
    scene(sun(66, 64, 20) + ground() + pyramid(378, 294, 170, 150) + steps([[60, 304], [88, 308], [116, 304], [144, 308]]) + reads(196, 312, { s: 1.15 }) + steps([[240, 304], [266, 308], [292, 304]]) + palm(120, 294, 0.9)),
  ],
  hunt: [
    scene(ground() + steps([[250, 304], [276, 308], [302, 304], [328, 308], [354, 304], [380, 308], [406, 304], [432, 308]]) + scribe(180, 312, { s: 1.4 }) + man(84, 312, { s: 1.2, arms: "M14-92L36-78L56-66" }) + lamp(242, 302) + palm(420, 294, 1.2) + sun(300, 70, 22)),
    scene(p("M0 268h480v50h-480Z", C.sand) + line("M0 268H480", C.ink, 1.6) + line("M240 318Q220 200 86 128M240 318V120M240 318Q260 200 394 128", "#e9d3a0", 20) + [[86, 128, true], [240, 116, false], [394, 128, false]].map(([x, y, f], i) => man(x, y + 98, { s: 0.95, flip: f, holds: line("M44-130V0", C.ink, 3) + p("M38-128L44-146L50-128Z", C.gold), arms: "M14-92L30-84L44-90", kilt: [C.linen, "#d8b0a0", "#b9c9d0"][i] })).join("") + beetle(240, 50, 0.32)),
    scene(ground() + beetle(300, 236, 0.9) + line("M214 294V150H386V294M248 294V150M282 294V150M317 294V150M352 294V150M206 150H394", "#6b4726", 6) + reads(156, 312, { s: 1.25 }) + man(64, 312, { s: 1.25, holds: line("M44-140V0", C.ink, 3.5) + p("M38-138L44-158L50-138Z", C.gold), arms: "M14-92L30-84L44-90" }) + sun(430, 64, 18)),
  ],
  many: [
    scene(ground() + [[84, "#b99a68"], [240, "#c4a470"], [396, "#a98a5a"]].map(([x, c], i) => pyramid(x, 240, 130, 110, c) + stela(x - 26, 312, 52, 82, 3, 3, i * 3)).join("") + p("M0 240h480v2h-480Z", C.ink) + sun(162, 66, 16)),
    scene(ground() + pyramid(96, 294, 130, 100) + pyramid(384, 294, 176, 164, "#c4a470") + you(212, 312, { s: 1.3, arms: "M14-92L36-92L52-100M-14-92L-34-92L-50-100" }) + man(66, 312, { s: 0.75, flip: true, holds: holdsBlock }) + man(318, 312, { s: 0.75, holds: holdsBlock }) + man(376, 312, { s: 0.75, holds: holdsBlock }) + man(434, 312, { s: 0.75, holds: holdsBlock })),
    scene(ground() + [[84, C.gold, C.red], [240, C.blue, C.gold], [396, C.green, C.blue]].map(([x, k, c], i) => pyramid(x, 294, 144, 120, ["#b99a68", "#c4a470", "#a98a5a"][i]) + p(`M${x - 34} 60h68v34l-34-10l-34 10Z`, c, ` stroke="${C.ink}" stroke-width="1.8"`) + signs(x - 18, 66, 3, 1, C.linen, 14, i) + boss(x, 312, { s: 1.15, kilt: k })).join("")),
  ],
};
for (const [id, list] of Object.entries(S)) list.forEach((svg, i) => (pictures[`${id}-${i + 1}`] = svg));
for (const n of [4, 5]) pictures[`rising-${n}`] = rising(n);
