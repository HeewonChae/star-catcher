"use strict";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

// The playfield is measured in logical units. It is never smaller than MIN_W x MIN_H, grows with the
// window up to MAX_W x MAX_H and sits in the middle of the view; the sky is drawn over the whole window.
const MIN_W = 360;
const MAX_W = 600;
const MIN_H = 640;
const MAX_H = 860;
let W = 480;
let H = 640;
const view = { w: W, h: H, ox: 0, oy: 0, scale: 1, k: 1 };

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const MAX_LIVES = 5;
const KEY = {
  best: "star-catcher.best",
  muted: "star-catcher.muted",
  top: "star-catcher.top",
  missions: "star-catcher.missions",
  sky: "star-catcher.sky",
  tutorial: "star-catcher.tutorial",
};
const FEVER_TIME = 8;
const DASH_TIME = 0.14;
const DASH_SPEED = 1150;
const DASH_CD = 0.9;
const DASH_TAP_DIST = 130; // a tap or click this far from the basket dashes toward it
const POINTER_SPEED = 900; // how fast the basket chases the finger or the mouse
const PERFECT_HALF = 10; // half width of the "perfect" zone in the middle of the basket
const BASKET_BOTTOM = 84; // room under the basket for a thumb and the fever gauge
const LANES = 6;
const BTN_R = 18;

// ?demo runs the autopilot without title or saving (handy for recording a cover or a trailer).
// Optional: &seed=N &t=<elapsed seconds> &fever=<0..1> &comet=<seconds until first comet>
const params = new URLSearchParams(location.search);
const CAPTURE = params.has("demo");

// Seedable RNG for gameplay so a trailer can be reproduced; cosmetics use Math.random.
function mulberry32(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(Number(params.get("seed")) || (Math.random() * 2 ** 32) >>> 0);

function clampX(x) { return Math.max(basket.w / 2, Math.min(W - basket.w / 2, x)); }
function laneX(lane) { return (lane + 0.5) * (W / LANES); }

// The canvas covers the window. The backing store follows devicePixelRatio (capped at 2) for sharp
// drawing, and everything already on the field is pulled back inside when the field shrinks.
function fitCanvas() {
  const iw = Math.max(1, window.innerWidth);
  const ih = Math.max(1, window.innerHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  view.scale = Math.min(iw / MIN_W, ih / MIN_H);
  view.w = iw / view.scale;
  view.h = ih / view.scale;
  W = Math.min(view.w, MAX_W);
  H = Math.min(view.h, MAX_H);
  view.ox = (view.w - W) / 2;
  view.oy = (view.h - H) / 2;
  view.k = view.scale * dpr;
  canvas.width = Math.round(iw * dpr);
  canvas.height = Math.round(ih * dpr);
  basket.y = H - BASKET_BOTTOM;
  basket.x = clampX(basket.x);
  if (target !== null) target = clampX(target);
  for (const it of items || []) it.x = Math.max(it.r, Math.min(W - it.r, it.x));
}
addEventListener("resize", fitCanvas);

// localStorage throws in some private-browsing modes.
function load(key) { try { return localStorage.getItem(key); } catch { return null; } }
function save(key, value) { try { localStorage.setItem(key, value); } catch { /* ignore */ } }
function loadTop() {
  try {
    const v = JSON.parse(load(KEY.top) || "[]");
    return Array.isArray(v) ? v.slice(0, 5) : [];
  } catch { return []; }
}
function loadSky() {
  try {
    const v = JSON.parse(load(KEY.sky) || "[]");
    return SKY.map((_, i) => Array.isArray(v) && v.includes(i));
  } catch { return SKY.map(() => false); }
}
function skyCount() { return collected.filter(Boolean).length; }

// ---------- audio ----------
let audio = null;
let muted = load(KEY.muted) === "1";

// iOS Safari only lets audio start inside a user-gesture handler, while sounds here play from the
// game loop. So every tap/key creates or resumes the context and plays one silent sample; resuming
// on each gesture also recovers a context the OS interrupted (call, tab switch).
function unlockAudio() {
  if (!audio) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try { audio = new Ctx(); } catch { return; }
  }
  if (audio.state !== "running") audio.resume().catch(() => {});
  const src = audio.createBufferSource();
  src.buffer = audio.createBuffer(1, 1, 22050);
  src.connect(audio.destination);
  src.start(0);
}
for (const type of ["pointerdown", "touchend", "keydown"]) {
  addEventListener(type, unlockAudio, { capture: true, passive: true });
}

// The demo behind the title is silent; `ui` lets a button answer anyway.
function beep(freq, dur, type = "sine", vol = 0.12, slideTo = 0, ui = false) {
  if (muted || (demo && !ui) || !audio) return;
  if (audio.state !== "running") return;
  const t = audio.currentTime;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  gain.gain.setValueAtTime(vol, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + dur);
}
function seq(notes, gap, type = "triangle", vol = 0.1, dur = 0.12) {
  notes.forEach((f, i) => setTimeout(() => beep(f, dur, type, vol), i * gap));
}

const sfx = {
  star: (c) => beep(520 + Math.min(c, 30) * 18, 0.09, "triangle"),
  perfect: () => beep(1760, 0.14, "sine", 0.07, 2640),
  sky: () => seq([659, 784, 988, 1319, 1568], 70, "triangle", 0.09, 0.22),
  gold: () => seq([784, 1175], 70),
  comet: () => seq([1568, 2093], 80, "sine", 0.06),
  cometCatch: () => seq([1047, 1319, 1568, 2093], 50, "triangle", 0.1),
  rock: () => beep(170, 0.3, "sawtooth", 0.16, 55),
  block: () => beep(300, 0.16, "square", 0.08, 700),
  power: () => beep(440, 0.22, "square", 0.07, 990),
  level: () => seq([523, 659, 784], 90),
  fever: () => seq([523, 659, 784, 1047, 1319], 60, "square", 0.06),
  warn: () => seq([220, 220], 180, "square", 0.07),
  mission: () => seq([880, 1320], 100, "triangle", 0.1, 0.18),
  dash: () => beep(700, 0.12, "sine", 0.06, 250),
  over: () => beep(330, 0.6, "triangle", 0.14, 90),
};

// ---------- state ----------
const basket = { x: W / 2, y: H - BASKET_BOTTOM, w: 84, h: 20, speed: 460, squash: 0, face: 1 };
const keys = {};
let target = null; // where the pointer wants the basket; null while the keyboard drives
let touchInput = window.matchMedia ? matchMedia("(pointer: coarse)").matches : false;
// Background stars live in view fractions so they cover the window at any size.
const bgStars = Array.from({ length: 110 }, () => ({
  u: Math.random(),
  v: Math.random(),
  s: Math.random() * 1.6 + 0.3,
  tw: Math.random() * Math.PI * 2,
}));

const MISSION_POOL = [
  { text: "Catch 40 stars", goal: 40, get: () => stats.stars },
  { text: "Reach a 25 combo", goal: 25, get: () => maxCombo },
  { text: "Catch 3 gold stars", goal: 3, get: () => stats.golds },
  { text: "Catch a shooting star", goal: 1, get: () => stats.comets },
  { text: "Trigger Fever twice", goal: 2, get: () => stats.fevers },
  { text: "Clear a meteor shower unhurt", goal: 1, get: () => stats.showers },
  { text: "Reach level 5", goal: 5, get: () => level },
  { text: "Score 400 points", goal: 400, get: () => score },
  { text: "Block a rock with the shield", goal: 1, get: () => stats.blocks },
  { text: "Dash 10 times", goal: 10, get: () => stats.dashes },
  { text: "Make 12 perfect catches", goal: 12, get: () => stats.perfects },
  { text: "Complete a constellation", goal: 1, get: () => stats.skies },
];
const MISSION_BONUS = 30;

// Constellations that perfect catches light up, dot by dot. Points are fractions of a box in the
// upper sky; edges join point indexes. The shapes and names are made up for this game.
const SKY = [
  { name: "The Kite", pts: [[0.5, 0.02], [0.78, 0.3], [0.5, 0.62], [0.22, 0.3], [0.58, 0.82], [0.46, 1]], edges: [[0, 1], [1, 2], [2, 3], [3, 0], [2, 4], [4, 5]] },
  { name: "The Fishhook", pts: [[0.62, 0], [0.62, 0.34], [0.62, 0.68], [0.48, 0.96], [0.3, 0.88], [0.26, 0.62]], edges: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5]] },
  { name: "The Arrow", pts: [[0.06, 0.92], [0.36, 0.63], [0.66, 0.34], [0.95, 0.06], [0.66, 0.06], [0.95, 0.36]], edges: [[0, 1], [1, 2], [2, 3], [3, 4], [3, 5]] },
  { name: "The Little Boat", pts: [[0.08, 0.62], [0.3, 0.92], [0.7, 0.92], [0.92, 0.62], [0.5, 0.62], [0.5, 0.04], [0.8, 0.46]], edges: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0], [4, 5], [5, 6], [6, 4]] },
  { name: "The Crown", pts: [[0.12, 0.92], [0.05, 0.3], [0.3, 0.56], [0.5, 0.08], [0.7, 0.56], [0.95, 0.3], [0.88, 0.92]], edges: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 0]] },
  { name: "The Lantern", pts: [[0.5, 0], [0.5, 0.18], [0.3, 0.32], [0.7, 0.32], [0.26, 0.66], [0.74, 0.66], [0.5, 0.84], [0.5, 1]], edges: [[0, 1], [1, 2], [1, 3], [2, 4], [3, 5], [4, 6], [5, 6], [6, 7]] },
  { name: "The Key", pts: [[0.2, 0.04], [0.38, 0.24], [0.2, 0.44], [0.03, 0.24], [0.62, 0.5], [0.95, 0.84], [0.8, 0.98], [0.5, 0.64]], edges: [[0, 1], [1, 2], [2, 3], [3, 0], [1, 4], [4, 5], [5, 6], [4, 7]] },
  { name: "The Sleeping Cat", pts: [[0.1, 0.3], [0.18, 0.56], [0.3, 0.32], [0.4, 0.58], [0.62, 0.42], [0.84, 0.56], [0.95, 0.82], [0.68, 0.94], [0.28, 0.88]], edges: [[0, 1], [0, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8], [8, 1]] },
];
const SKY_BONUS = 50;
const SKY_FEED = { star: 1, gold: 2, comet: 3 }; // dots lit per perfect catch
const RISE_TIME = 0.55;

let state = "title"; // title | play | paused | over
let demo = true; // the current run is played by the autopilot and never saved
let items, particles, popups, ghosts, warnings, toasts, missions, stats, dash, shower;
let risers, rings, sky, skyFlash;
let score, lives, combo, maxCombo, level, spawnTimer, cometTimer, elapsed, rainT;
let magnetT, slowT, shield, fever, feverT, missionCardT;
let shake = 0;
let flash = 0;
let banner = { text: "", sub: "", t: 0 };
let best = Number(load(KEY.best)) || 0;
let newBest = false;
let topScores = loadTop();
let lastRank = -1;
let missionTotal = Number(load(KEY.missions)) || 0;
let collected = loadSky();
let tutorial = load(KEY.tutorial) !== "1";
let hint = { stage: 0, moved: 0, t: 0 };
let overT = 0;
let demoRestartT = 0;
let bot = { x: W / 2, t: 0 };
let last = performance.now();

function pickMissions() {
  const pool = [...MISSION_POOL];
  const out = [];
  while (out.length < 3) out.push({ ...pool.splice(Math.floor(rand() * pool.length), 1)[0], done: false });
  return out;
}

function newRun(isDemo) {
  demo = isDemo;
  items = [];
  particles = [];
  popups = [];
  ghosts = [];
  warnings = [];
  toasts = [];
  risers = [];
  rings = [];
  skyFlash = null;
  score = 0;
  newBest = false;
  lastRank = -1;
  lives = 3;
  combo = 0;
  maxCombo = 0;
  level = 1;
  spawnTimer = 0.6;
  cometTimer = 10 + rand() * 8;
  elapsed = 0;
  rainT = 0;
  magnetT = 0;
  slowT = 0;
  shield = false;
  fever = 0;
  feverT = 0;
  shower = null;
  dash = { t: 0, dir: 0, cd: 0 };
  stats = { stars: 0, golds: 0, comets: 0, fevers: 0, showers: 0, blocks: 0, dashes: 0, perfects: 0, skies: 0, newSkies: 0 };
  missions = pickMissions();
  missionCardT = isDemo ? 0 : 3.5;
  shake = 0;
  flash = 0;
  target = null;
  hint = { stage: 0, moved: 0, t: 0 };
  basket.x = W / 2;
  bot = { x: W / 2, t: 0 };
  startSky(nextSky(0));
}

function startGame() {
  newRun(false);
  showBanner("LEVEL 1");
  state = "play";
}

function multiplier() { return Math.min(5, 1 + Math.floor(combo / 10)); }
function points(base) { return base * multiplier() * (feverT > 0 ? 2 : 1); }
function showBanner(text, sub = "") { banner = { text, sub, t: 1.8 }; }
function toast(text, color = "#9dff8a") { toasts.push({ text, color, t: 2.4 }); }

// ---------- input ----------
function keyName(e) { return e.key.length === 1 ? e.key.toLowerCase() : e.key; }
const lastTap = { "-1": 0, "1": 0 };

function userDash(dir) {
  if (state === "play" && !demo && startDash(dir)) stats.dashes++;
}

function toggleMute() {
  muted = !muted;
  save(KEY.muted, muted ? "1" : "0");
  beep(660, 0.08, "triangle", 0.1, 0, true);
}

addEventListener("keydown", (e) => {
  const k = keyName(e);
  keys[k] = true;
  touchInput = false;
  if ([" ", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(k)) e.preventDefault();
  if (k === "m") { toggleMute(); return; }
  if ((k === " " || k === "Enter") && (state === "title" || (state === "over" && overT > 0.6))) { startGame(); return; }
  // Esc also leaves fullscreen in the player, so P and the on-screen button do the same job.
  if (k === "p" || k === "Escape") { togglePause(); return; }
  if ((k === " " || k === "Enter") && state === "paused") { togglePause(); return; }
  if (k === "Shift") {
    const held = (keys.ArrowRight || keys.d ? 1 : 0) - (keys.ArrowLeft || keys.a ? 1 : 0);
    userDash(held || basket.face);
    return;
  }
  // Double-tap a direction to dash.
  const dir = k === "ArrowLeft" || k === "a" ? -1 : k === "ArrowRight" || k === "d" ? 1 : 0;
  if (dir && !e.repeat) {
    const now = performance.now();
    if (now - lastTap[dir] < 250) userDash(dir);
    lastTap[dir] = now;
  }
});
addEventListener("keyup", (e) => { keys[keyName(e)] = false; });

function togglePause() {
  if (state === "play" && !demo) state = "paused";
  else if (state === "paused") { state = "play"; last = performance.now(); }
}

// Auto-pause when the tab loses focus so a player never dies off-screen.
addEventListener("blur", () => { if (state === "play" && !demo) state = "paused"; });
document.addEventListener("visibilitychange", () => { if (document.hidden && state === "play" && !demo) state = "paused"; });

// Pointer position in playfield units.
function pointerPos(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) / view.scale - view.ox,
    y: (e.clientY - rect.top) / view.scale - view.oy,
  };
}
function pauseBtn() { return { x: W / 2, y: 30 }; }
function soundBtn() { return { x: W - 34, y: 34 }; }
function hitBtn(b, p) { return Math.hypot(p.x - b.x, p.y - b.y) <= BTN_R + 8; }

canvas.addEventListener("pointermove", (e) => {
  if (state === "play" && !demo) target = clampX(pointerPos(e).x);
});
canvas.addEventListener("pointerdown", (e) => {
  const p = pointerPos(e);
  touchInput = e.pointerType === "touch";
  if (state !== "play" && !CAPTURE && hitBtn(soundBtn(), p)) { toggleMute(); return; }
  if (state === "title" || (state === "over" && overT > 0.6)) startGame();
  else if (state === "paused") togglePause();
  else if (state === "play" && !demo) {
    if (hitBtn(pauseBtn(), p)) { togglePause(); return; }
    target = clampX(p.x);
    // The basket chases the pointer instead of jumping to it, so a far tap is a dash.
    if (Math.abs(p.x - basket.x) > DASH_TAP_DIST) userDash(Math.sign(p.x - basket.x));
  }
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

// ---------- spawning ----------
const RADIUS = { star: 11, gold: 13, comet: 12, rock: 14, meteor: 18, heart: 13, magnet: 13, shield: 13, slow: 13 };
const GOOD = new Set(["star", "gold", "comet"]);
const POWER = new Set(["heart", "magnet", "shield", "slow"]);
const HAZARD = new Set(["rock", "meteor"]);
const VALUE = { star: 1, gold: 5, comet: 10 };
const CALM_START = 4; // seconds without rocks at the start of a run
const RAIN_TIME = 2.2; // star rain after a meteor shower cleared unhurt
const RAIN_GAP = 0.16;

// Fall speed and spawn rate climb quickly at first and level off after about two minutes, so a long
// run stays readable; the rock share (see pickKind) and the meteor showers carry the later levels.
function fallSpeed() { return 140 + rand() * 80 + 300 * (1 - Math.exp(-elapsed / 80)); }
function spawnGap() { return Math.max(0.27, 0.85 - elapsed / 70); }

function pickKind() {
  const r = rand();
  if (rainT > 0) return r < 0.15 ? "gold" : "star";
  const rockChance = elapsed < CALM_START ? 0 : 0.2 + Math.min(elapsed / 400, 0.22);
  // During fever, rocks that would have spawned arrive as stars instead.
  if (r < rockChance) return feverT > 0 ? (rand() < 0.25 ? "gold" : "star") : "rock";
  if (r < rockChance + 0.05) {
    const pool = ["magnet", "shield", "slow"];
    if (lives < MAX_LIVES) pool.push("heart", "heart");
    return pool[Math.floor(rand() * pool.length)];
  }
  if (r < rockChance + 0.09) return "gold";
  return "star";
}

function spawnItem(kind, atX) {
  const r = RADIUS[kind];
  const base = fallSpeed();
  const it = {
    kind,
    r,
    x: atX ?? r + 6 + rand() * (W - 2 * r - 12),
    y: -r,
    vy: base,
    vx: 0,
    spin: rand() * Math.PI,
    t: 0,
  };
  if (kind === "gold") it.vy = base * 1.25;
  else if (POWER.has(kind)) it.vy = base * 0.8;
  // Rocks drift sideways from level 3 to punish camping in one spot.
  else if (kind === "rock" && level >= 3) it.vx = (rand() - 0.5) * 60;
  else if (kind === "comet") {
    it.x = rand() < 0.5 ? 40 : W - 40;
    it.vx = (it.x < W / 2 ? 1 : -1) * (210 + rand() * 60);
    it.vy = 170 + Math.min(elapsed, 150) * 1.2;
    it.trail = [];
  } else if (kind === "meteor") {
    it.vy = 720;
    it.trail = [];
  }
  items.push(it);
  return it;
}

// Telegraphed meteor waves: red lanes flash first, then a fast meteor falls down each one.
function updateShower(dt) {
  for (const w of warnings) {
    w.t -= dt;
    if (w.t <= 0) { w.done = true; spawnItem("meteor", laneX(w.lane)); }
  }
  warnings = warnings.filter((w) => !w.done);
  if (!shower) return;
  shower.next -= dt;
  if (shower.waves > 0 && shower.next <= 0) {
    shower.waves--;
    shower.next = 1.5;
    const lanes = [...Array(LANES).keys()];
    const n = level >= 6 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const lane = lanes.splice(Math.floor(rand() * lanes.length), 1)[0];
      warnings.push({ lane, t: 1.0 });
    }
    sfx.warn();
  } else if (shower.waves === 0 && !warnings.length && !items.some((i) => i.kind === "meteor")) {
    if (!shower.hit) {
      stats.showers++;
      score += 25;
      rainT = RAIN_TIME;
      spawnTimer = Math.min(spawnTimer, RAIN_GAP);
      popText("SURVIVED +25", W / 2, basket.y - 130, "#ffb347", 22);
      sfx.level();
    }
    shower = null;
  }
}

// ---------- effects ----------
function burst(x, y, color, n, speed = 1) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = (60 + Math.random() * 180) * speed;
    particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, life: 0.6 + Math.random() * 0.4, color });
  }
}
function popText(text, x, y, color, size = 16) { popups.push({ text, x, y, color, size, t: 0.9 }); }

// ---------- constellations ----------
function skyBox() {
  const w = Math.min(W * 0.6, 290);
  return { x: W / 2 - w / 2, y: 116, w, h: w * 0.74 };
}
function skyPoint(idx, i) {
  const b = skyBox();
  const p = SKY[idx].pts[i];
  return { x: b.x + p[0] * b.w, y: b.y + p[1] * b.h };
}
// The first constellation not collected yet, looking from `from`; once all are collected they cycle.
function nextSky(from) {
  for (let k = 0; k < SKY.length; k++) {
    const i = (from + k) % SKY.length;
    if (!collected[i]) return i;
  }
  return from % SKY.length;
}
function startSky(idx) {
  sky = { idx, sent: 0, fade: 0, dots: SKY[idx].pts.map(() => ({ on: false, pop: 0 })) };
}
// A star caught perfectly rises from the basket to the next unlit dot. What is left over when the
// last dot is claimed is not carried over to the next constellation.
function feedSky(n, x, y) {
  for (let k = 0; k < n && sky.sent < sky.dots.length; k++) {
    risers.push({ i: sky.sent++, x, y, t: -k * 0.12 });
  }
}
function updateSky(dt) {
  sky.fade = Math.min(1, sky.fade + dt);
  if (skyFlash && (skyFlash.t -= dt) <= 0) skyFlash = null;
  for (const d of sky.dots) d.pop = Math.max(0, d.pop - dt * 3);
  for (const r of risers) {
    r.t += dt / RISE_TIME;
    if (r.t < 1) continue;
    r.done = true;
    const d = sky.dots[r.i];
    d.on = true;
    d.pop = 1;
  }
  risers = risers.filter((r) => !r.done);
  if (sky.dots.every((d) => d.on)) completeSky();
}
function completeSky() {
  const idx = sky.idx;
  const isNew = !demo && !collected[idx];
  stats.skies++;
  score += SKY_BONUS;
  if (isNew) {
    collected[idx] = true;
    stats.newSkies++;
    save(KEY.sky, JSON.stringify(collected.flatMap((c, i) => (c ? [i] : []))));
  }
  for (let i = 0; i < sky.dots.length; i++) {
    const p = skyPoint(idx, i);
    burst(p.x, p.y, "#bfe9ff", 6, 0.6);
  }
  skyFlash = { idx, t: 2.2 };
  showBanner(SKY[idx].name.toUpperCase(), `${isNew ? "New constellation" : "Constellation complete"}  +${SKY_BONUS}`);
  sfx.sky();
  startSky(nextSky(idx + 1));
  sky.fade = -1.4; // the next one waits for the finished one to fade
}

// ---------- fever & dash ----------
function addFever(v) {
  if (feverT > 0) return;
  fever = Math.max(0, Math.min(1, fever + v));
  if (fever >= 1) startFever();
}

function startFever() {
  fever = 0;
  feverT = FEVER_TIME;
  stats.fevers++;
  showBanner("FEVER TIME!", "Double points · rocks turn into stars");
  sfx.fever();
  for (const it of items) {
    if (it.kind !== "rock") continue;
    it.kind = "star";
    it.r = RADIUS.star;
    it.vx = 0;
    burst(it.x, it.y, "#ffd84a", 6);
  }
}

function startDash(dir) {
  if (dash.cd > 0 || dash.t > 0) return false;
  dash = { t: DASH_TIME, dir, cd: DASH_CD };
  sfx.dash();
  return true;
}

// ---------- autopilot ----------
function predictX(it, t) {
  if (!it.vx) return it.x;
  const lo = it.r;
  const span = W - 2 * it.r;
  let p = (it.x - lo + it.vx * t) % (2 * span);
  if (p < 0) p += 2 * span;
  return lo + (p > span ? 2 * span - p : p);
}

function botTargetX() {
  const slow = slowT > 0 ? 0.5 : 1;
  let bestX = basket.x;
  let bestScore = -Infinity;
  for (let x = basket.w / 2; x <= W - basket.w / 2; x += 12) {
    let s = -Math.abs(x - basket.x) * 0.002;
    const travel = Math.abs(x - basket.x) / basket.speed;
    for (const it of items) {
      if (it.y > basket.y + 4) continue;
      const t = Math.max(0.01, (basket.y - it.y) / (it.vy * slow));
      if (t > 2.4) continue;
      if (Math.abs(predictX(it, t) - x) > basket.w / 2 + it.r * 0.5 - 4) continue;
      if (HAZARD.has(it.kind)) { if (!shield) s -= 60 / (t + 0.15); }
      else if (travel <= t + 0.05) s += (VALUE[it.kind] || 4) / (t + 0.3);
    }
    for (const w of warnings) if (Math.abs(laneX(w.lane) - x) < basket.w / 2 + 22) s -= 50;
    if (s > bestScore) { bestScore = s; bestX = x; }
  }
  return bestX;
}

// ---------- update ----------
function onCatch(it) {
  basket.squash = 1;
  if (GOOD.has(it.kind)) {
    // A catch in the marked middle of the basket counts double and puts a star in the sky.
    const perfect = Math.abs(it.x - basket.x) <= PERFECT_HALF;
    combo++;
    maxCombo = Math.max(maxCombo, combo);
    const pts = points(VALUE[it.kind] * (perfect ? 2 : 1));
    const charge = perfect ? 1.5 : 1;
    score += pts;
    if (perfect) {
      feedSky(SKY_FEED[it.kind], it.x, basket.y);
      stats.perfects++;
      rings.push({ x: basket.x, y: basket.y, t: 0.45 });
      sfx.perfect();
    }
    const tag = perfect ? "PERFECT " : "";
    if (it.kind === "star") {
      stats.stars++;
      addFever(0.06 * charge);
      popText(`${tag}+${pts}`, it.x, it.y - 10, perfect ? "#ffffff" : "#ffe680", perfect ? 17 : 16);
      burst(it.x, it.y, "#ffd84a", perfect ? 14 : 8);
      sfx.star(combo);
    } else if (it.kind === "gold") {
      stats.golds++;
      addFever(0.15 * charge);
      popText(`${tag}+${pts}`, it.x, it.y - 10, "#ffb703", 18);
      burst(it.x, it.y, "#ffb703", 18);
      sfx.gold();
    } else {
      stats.comets++;
      addFever(0.35 * charge);
      popText(`${tag}SHOOTING STAR +${pts}`, it.x, it.y - 14, "#bfe9ff", 20);
      burst(it.x, it.y, "#bfe9ff", 28, 1.4);
      sfx.cometCatch();
    }
    if (combo % 10 === 0 && combo <= 40) popText(`COMBO x${multiplier()}`, basket.x, basket.y - 40, "#7df9ff");
    return;
  }
  if (HAZARD.has(it.kind)) {
    if (shield) {
      shield = false;
      stats.blocks++;
      burst(it.x, it.y, "#7df9ff", 16);
      popText("BLOCK", it.x, it.y - 10, "#7df9ff");
      sfx.block();
      return;
    }
    lives--;
    if (CAPTURE) lives = Math.max(1, lives);
    combo = 0;
    fever = Math.max(0, fever - 0.25);
    if (shower) shower.hit = true;
    shake = 0.35;
    flash = 0.25;
    burst(it.x, it.y, it.kind === "meteor" ? "#ff7a3d" : "#9a8fa8", 16);
    sfx.rock();
    if (!demo && navigator.vibrate) navigator.vibrate(60);
    return;
  }
  burst(it.x, it.y, POWER_COLOR[it.kind], 12);
  sfx.power();
  switch (it.kind) {
    case "heart":
      lives = Math.min(MAX_LIVES, lives + 1);
      popText("+1 LIFE", it.x, it.y - 10, POWER_COLOR.heart);
      break;
    case "magnet":
      magnetT = 6;
      popText("MAGNET", it.x, it.y - 10, POWER_COLOR.magnet);
      break;
    case "shield":
      shield = true;
      popText("SHIELD", it.x, it.y - 10, POWER_COLOR.shield);
      break;
    case "slow":
      slowT = 5;
      popText("SLOW", it.x, it.y - 10, POWER_COLOR.slow);
      break;
  }
}

function updateBackground(dt) {
  const speed = feverT > 0 ? 3 : 1;
  for (const s of bgStars) {
    s.v += (s.s * 14 * speed * dt) / view.h;
    s.tw += dt * 2;
    if (s.v > 1) { s.v = 0; s.u = Math.random(); }
  }
}

function updateEffects(dt) {
  for (const p of particles) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 400 * dt;
    p.life -= dt;
  }
  particles = particles.filter((p) => p.life > 0);
  for (const p of popups) { p.y -= 40 * dt; p.t -= dt; }
  popups = popups.filter((p) => p.t > 0);
  for (const g of ghosts) g.t -= dt;
  ghosts = ghosts.filter((g) => g.t > 0);
  for (const r of rings) r.t -= dt;
  rings = rings.filter((r) => r.t > 0);
  for (const t of toasts) t.t -= dt;
  toasts = toasts.filter((t) => t.t > 0);
  shake = Math.max(0, shake - dt);
  flash = Math.max(0, flash - dt);
  banner.t = Math.max(0, banner.t - dt);
  missionCardT = Math.max(0, missionCardT - dt);
  basket.squash = Math.max(0, basket.squash - dt * 5);
}

function moveBasket(dt) {
  const before = basket.x;
  if (dash.t > 0) {
    basket.x += dash.dir * DASH_SPEED * Math.min(dash.t, dt);
    dash.t -= dt;
    // A dash toward the pointer stops on it instead of overshooting and coming back.
    if (!demo && target !== null && (target - basket.x) * dash.dir <= 0) { basket.x = target; dash.t = 0; }
    ghosts.push({ x: basket.x, t: 0.25, hue: null });
  } else if (demo) {
    bot.t -= dt;
    if (bot.t <= 0) { bot.x = botTargetX(); bot.t = 0.08; }
    const diff = bot.x - basket.x;
    if (Math.abs(diff) > 170) startDash(Math.sign(diff));
    basket.x += Math.sign(diff) * Math.min(Math.abs(diff), basket.speed * dt);
  } else {
    let dir = 0;
    if (keys.ArrowLeft || keys.a) dir -= 1;
    if (keys.ArrowRight || keys.d) dir += 1;
    if (dir) {
      target = null;
      basket.x += dir * basket.speed * dt;
    } else if (target !== null) {
      const diff = target - basket.x;
      basket.x += Math.sign(diff) * Math.min(Math.abs(diff), POINTER_SPEED * dt);
    }
  }
  basket.x = clampX(basket.x);
  const moved = basket.x - before;
  if (Math.abs(moved) > 0.5) basket.face = Math.sign(moved);
  if (!demo) hint.moved += Math.abs(moved);
  if (feverT > 0 && Math.abs(moved) > 1) ghosts.push({ x: basket.x, t: 0.3, hue: (elapsed * 360) % 360 });
}

// First run only: one line on how to move, then one on how to dash.
function updateHint(dt) {
  if (!tutorial) return;
  hint.t += dt;
  if (hint.stage === 0 && hint.moved > 150) hint = { stage: 1, moved: 0, t: 0 };
  else if (hint.stage === 1 && (stats.dashes > 0 || hint.t > 12)) {
    tutorial = false;
    save(KEY.tutorial, "1");
  }
}

function simulate(dt) {
  elapsed += dt;
  const newLevel = 1 + Math.floor(elapsed / 20);
  if (newLevel > level) {
    level = newLevel;
    sfx.level();
    if (level >= 3 && !shower) {
      shower = { waves: 2 + Math.min(2, Math.floor((level - 3) / 2)), next: 1.6, hit: false };
      showBanner(`LEVEL ${level}`, "METEOR SHOWER! Stay out of the red lanes");
    } else {
      showBanner(`LEVEL ${level}`);
    }
  }

  magnetT = Math.max(0, magnetT - dt);
  slowT = Math.max(0, slowT - dt);
  if (feverT > 0) {
    feverT = Math.max(0, feverT - dt);
    if (feverT === 0) popText("FEVER END", W / 2, basket.y - 130, "#ffd84a", 20);
  }
  dash.cd = Math.max(0, dash.cd - dt);
  const itemDt = slowT > 0 ? dt * 0.5 : dt;

  moveBasket(dt);

  // Normal spawns thin out during a meteor shower so the lanes stay readable.
  rainT = Math.max(0, rainT - itemDt);
  spawnTimer -= itemDt * (shower ? 0.6 : 1);
  if (spawnTimer <= 0) {
    spawnItem(pickKind());
    spawnTimer = rainT > 0 ? RAIN_GAP : spawnGap();
  }
  cometTimer -= itemDt;
  if (cometTimer <= 0) {
    spawnItem("comet");
    cometTimer = 14 + rand() * 10;
    sfx.comet();
  }
  updateShower(itemDt);

  for (const it of items) {
    it.t += itemDt;
    it.y += it.vy * itemDt;
    it.x += it.vx * itemDt;
    if (it.x < it.r || it.x > W - it.r) {
      it.vx = -it.vx;
      it.x = Math.max(it.r, Math.min(W - it.r, it.x));
    }
    it.spin += itemDt * 3;
    if (it.trail) {
      it.trail.push({ x: it.x, y: it.y });
      if (it.trail.length > 14) it.trail.shift();
    }
    if (magnetT > 0 && !HAZARD.has(it.kind) && it.y > H * 0.35) {
      it.x += (basket.x - it.x) * Math.min(1, dt * 5);
    }
    const caught =
      it.y + it.r >= basket.y && it.y - it.r <= basket.y + basket.h &&
      Math.abs(it.x - basket.x) <= basket.w / 2 + it.r * 0.5;
    if (caught) {
      it.done = true;
      onCatch(it);
    } else if (it.y - it.r > H) {
      it.done = true;
      if ((it.kind === "star" || it.kind === "gold") && combo > 0) {
        if (combo >= 10) popText("COMBO BREAK", it.x, H - 110, "#ff8a8a");
        combo = 0;
      }
    }
  }
  items = items.filter((it) => !it.done);
  updateSky(dt);

  if (demo) {
    if (lives <= 0) demoRestartT = 1.5;
    return;
  }
  updateHint(dt);
  for (const m of missions) {
    if (m.done || m.get() < m.goal) continue;
    m.done = true;
    score += MISSION_BONUS;
    toast(`Mission: ${m.text}  +${MISSION_BONUS}`);
    sfx.mission();
  }
  if (score > best) { best = score; newBest = true; }
  if (lives <= 0) gameOver();
}

function gameOver() {
  state = "over";
  overT = 0;
  save(KEY.best, String(best));
  missionTotal += missions.filter((m) => m.done).length;
  save(KEY.missions, String(missionTotal));
  if (score > 0) {
    const d = new Date();
    const entry = { s: score, lv: level, d: `${d.getMonth() + 1}/${d.getDate()}` };
    topScores.push(entry);
    topScores.sort((a, b) => b.s - a.s);
    topScores = topScores.slice(0, 5);
    lastRank = topScores.indexOf(entry);
    save(KEY.top, JSON.stringify(topScores));
  }
  sfx.over();
}

function update(dt) {
  updateBackground(dt);
  if (state !== "paused") updateEffects(dt);
  if (state === "over") { overT += dt; return; }
  if (state !== "play" && state !== "title") return;
  if (demo && lives <= 0) {
    demoRestartT -= dt;
    if (demoRestartT <= 0) newRun(true);
    return;
  }
  simulate(dt);
}

// ---------- drawing ----------
// Text that shrinks to fit `maxW`, so nothing runs off a narrow field.
function text(str, x, y, size, color, align = "center", bold = false, maxW = 0) {
  let s = size;
  ctx.font = `${bold ? "bold " : ""}${s}px ${FONT}`;
  while (maxW && s > 9 && ctx.measureText(str).width > maxW) {
    s--;
    ctx.font = `${bold ? "bold " : ""}${s}px ${FONT}`;
  }
  ctx.textAlign = align;
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}
function centerText(str, y, size, color, bold = false) { text(str, W / 2, y, size, color, "center", bold, W - 24); }

// The whole window, in playfield units.
function fillView(style) {
  ctx.fillStyle = style;
  ctx.fillRect(-view.ox, -view.oy, view.w, view.h);
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function starPath(x, y, r, spin) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = spin + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}

function sparklePath(x, y, r) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rr = i % 2 === 0 ? r : r * 0.3;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}

function heartPath(x, y, s) {
  ctx.beginPath();
  ctx.moveTo(x, y + s * 0.95);
  ctx.bezierCurveTo(x - s * 1.7, y - s * 0.1, x - s * 0.7, y - s * 1.3, x, y - s * 0.4);
  ctx.bezierCurveTo(x + s * 0.7, y - s * 1.3, x + s * 1.7, y - s * 0.1, x, y + s * 0.95);
  ctx.closePath();
}

function drawStar(it) {
  const gold = it.kind === "gold";
  ctx.save();
  ctx.shadowColor = gold ? "#ffb703" : "#ffd84a";
  ctx.shadowBlur = gold ? 18 : 10;
  starPath(it.x, it.y, it.r, it.spin);
  ctx.fillStyle = gold ? "#ffb703" : "#ffd84a";
  ctx.fill();
  if (gold) {
    starPath(it.x, it.y, it.r * 0.5, it.spin);
    ctx.fillStyle = "#fff6c8";
    ctx.fill();
  }
  ctx.restore();
}

function drawTrail(it, width, color) {
  const tr = it.trail;
  if (!tr || tr.length < 2) return;
  ctx.save();
  ctx.lineCap = "round";
  for (let i = 1; i < tr.length; i++) {
    const a = i / tr.length;
    ctx.globalAlpha = a * 0.8;
    ctx.strokeStyle = color;
    ctx.lineWidth = width * a;
    ctx.beginPath();
    ctx.moveTo(tr[i - 1].x, tr[i - 1].y);
    ctx.lineTo(tr[i].x, tr[i].y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawComet(it) {
  drawTrail(it, 10, "#9fdcff");
  ctx.save();
  ctx.shadowColor = "#bfe9ff";
  ctx.shadowBlur = 22;
  starPath(it.x, it.y, it.r + 2 + Math.sin(it.t * 20), it.spin * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  starPath(it.x, it.y, it.r * 0.55, it.spin * 2);
  ctx.fillStyle = "#9fdcff";
  ctx.fill();
  ctx.restore();
}

function rockPath(r) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const rr = r * (0.82 + ((i * 37) % 5) * 0.06);
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
}

function drawRock(it) {
  const meteor = it.kind === "meteor";
  if (meteor) drawTrail(it, 22, "#ff7a3d");
  ctx.save();
  ctx.translate(it.x, it.y);
  ctx.rotate(it.spin * 0.4);
  if (meteor) {
    ctx.shadowColor = "#ff5a1f";
    ctx.shadowBlur = 24;
  }
  rockPath(it.r);
  ctx.fillStyle = meteor ? "#8a4a3a" : "#7a6f86";
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = meteor ? "#ffb347" : "#5c536a";
  ctx.beginPath();
  ctx.arc(-it.r * 0.3, -it.r * 0.2, it.r * 0.22, 0, Math.PI * 2);
  ctx.arc(it.r * 0.35, it.r * 0.3, it.r * 0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const POWER_COLOR = { heart: "#ff6b8b", magnet: "#ff8fd8", shield: "#7df9ff", slow: "#9dff8a" };

function drawPower(it) {
  const c = POWER_COLOR[it.kind];
  const x = it.x;
  const y = it.y + Math.sin(it.t * 6) * 2;
  ctx.save();
  ctx.shadowColor = c;
  ctx.shadowBlur = 14;
  ctx.beginPath();
  ctx.arc(x, y, it.r, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(20,27,58,0.9)";
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = c;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = c;
  ctx.fillStyle = c;
  ctx.lineWidth = 2.5;
  ctx.lineCap = "round";
  if (it.kind === "heart") {
    heartPath(x, y, 5.5);
    ctx.fill();
  } else if (it.kind === "magnet") {
    ctx.beginPath();
    ctx.arc(x, y - 1, 5, Math.PI, 0, true);
    ctx.moveTo(x - 5, y - 1); ctx.lineTo(x - 5, y - 6);
    ctx.moveTo(x + 5, y - 1); ctx.lineTo(x + 5, y - 6);
    ctx.stroke();
  } else if (it.kind === "shield") {
    ctx.beginPath();
    ctx.moveTo(x, y - 7);
    ctx.lineTo(x + 6, y - 4);
    ctx.quadraticCurveTo(x + 6, y + 4, x, y + 7);
    ctx.quadraticCurveTo(x - 6, y + 4, x - 6, y - 4);
    ctx.closePath();
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    ctx.moveTo(x, y); ctx.lineTo(x, y - 4);
    ctx.moveTo(x, y); ctx.lineTo(x + 3, y + 1);
    ctx.stroke();
  }
  ctx.restore();
}

function drawItem(it) {
  if (HAZARD.has(it.kind)) drawRock(it);
  else if (it.kind === "comet") drawComet(it);
  else if (GOOD.has(it.kind)) drawStar(it);
  else drawPower(it);
}

function drawWarnings() {
  const blink = 0.5 + 0.5 * Math.sin(performance.now() / 70);
  const laneW = W / LANES;
  for (const w of warnings) {
    const cx = laneX(w.lane);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, `rgba(255,70,50,${0.28 + 0.12 * blink})`);
    g.addColorStop(1, `rgba(255,70,50,${0.06 + 0.06 * blink})`);
    ctx.fillStyle = g;
    ctx.fillRect(cx - laneW / 2 + 4, 0, laneW - 8, H);
    ctx.fillStyle = `rgba(255,120,90,${0.6 + 0.4 * blink})`;
    ctx.beginPath();
    ctx.moveTo(cx, 70);
    ctx.lineTo(cx + 16, 98);
    ctx.lineTo(cx - 16, 98);
    ctx.closePath();
    ctx.fill();
    text("!", cx, 95, 16, "#2a0d08", "center", true);
  }
}

// One constellation: joined dots light up, the rest stay as faint rings.
function drawConstellation(idx, dots, alpha, bright) {
  const c = SKY[idx];
  const pts = c.pts.map((_, i) => skyPoint(idx, i));
  ctx.save();
  ctx.lineCap = "round";
  for (const [a, b] of c.edges) {
    const lit = !dots || (dots[a].on && dots[b].on);
    ctx.globalAlpha = alpha * (lit ? (bright ? 0.9 : 0.5) : 0.1);
    ctx.strokeStyle = lit ? "#9fdcff" : "#ffffff";
    ctx.lineWidth = lit ? 1.6 : 1;
    ctx.beginPath();
    ctx.moveTo(pts[a].x, pts[a].y);
    ctx.lineTo(pts[b].x, pts[b].y);
    ctx.stroke();
  }
  pts.forEach((p, i) => {
    const d = dots ? dots[i] : { on: true, pop: 0 };
    if (d.on) {
      ctx.globalAlpha = alpha;
      ctx.shadowColor = "#9fdcff";
      ctx.shadowBlur = bright ? 16 : 8;
      sparklePath(p.x, p.y, 6 + d.pop * 7 + (bright ? 2 : 0));
      ctx.fillStyle = "#eaf7ff";
      ctx.fill();
      ctx.shadowBlur = 0;
    } else {
      ctx.globalAlpha = alpha * 0.4;
      ctx.strokeStyle = "#c7d4ff";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.stroke();
    }
  });
  ctx.restore();
}

function drawSky() {
  const b = skyBox();
  if (skyFlash) {
    const a = Math.min(1, skyFlash.t / 0.8);
    drawConstellation(skyFlash.idx, null, a, true);
    ctx.globalAlpha = a * 0.8;
    text(SKY[skyFlash.idx].name, W / 2, b.y + b.h + 24, 13, "#bfe9ff", "center", true);
    ctx.globalAlpha = 1;
  }
  const a = Math.max(0, sky.fade);
  if (a <= 0) return;
  drawConstellation(sky.idx, sky.dots, a, false);
  ctx.globalAlpha = a * 0.6;
  const lit = sky.dots.filter((d) => d.on).length;
  text(`${SKY[sky.idx].name}  ${lit}/${sky.dots.length}`, W / 2, b.y + b.h + 24, 13, "#aab6e6");
  ctx.globalAlpha = 1;
}

function drawRisers() {
  ctx.save();
  ctx.fillStyle = "#eaf7ff";
  ctx.shadowColor = "#9fdcff";
  ctx.shadowBlur = 10;
  for (const r of risers) {
    if (r.t <= 0) continue;
    const to = skyPoint(sky.idx, r.i);
    const k = 1 - Math.pow(1 - r.t, 3);
    sparklePath(r.x + (to.x - r.x) * k, r.y + (to.y - r.y) * k, 5);
    ctx.fill();
  }
  ctx.restore();
}

function basketShape(x, y, w, h) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w - 8, y + h);
  ctx.lineTo(x + 8, y + h);
  ctx.closePath();
}

function drawBasket() {
  const sq = basket.squash;
  const w = basket.w * (1 + sq * 0.12);
  const h = basket.h * (1 - sq * 0.25);
  const x = basket.x - w / 2;
  const y = basket.y + (basket.h - h);

  for (const gh of ghosts) {
    ctx.globalAlpha = (gh.t / 0.3) * 0.45;
    ctx.fillStyle = gh.hue === null ? "#7ee3ff" : `hsl(${gh.hue},90%,65%)`;
    basketShape(gh.x - basket.w / 2, basket.y, basket.w, basket.h);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (magnetT > 0) {
    ctx.save();
    ctx.globalAlpha = 0.25 + 0.15 * Math.sin(elapsed * 10);
    const g = ctx.createLinearGradient(0, H * 0.35, 0, basket.y);
    g.addColorStop(0, "rgba(255,143,216,0)");
    g.addColorStop(1, "rgba(255,143,216,0.6)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(basket.x - 120, H * 0.35);
    ctx.lineTo(basket.x + 120, H * 0.35);
    ctx.lineTo(basket.x + w / 2, basket.y);
    ctx.lineTo(basket.x - w / 2, basket.y);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  const hue = (elapsed * 360) % 360;
  ctx.shadowColor = feverT > 0 ? `hsl(${hue},90%,60%)` : "#4ad0ff";
  ctx.shadowBlur = feverT > 0 ? 22 : 12;
  basketShape(x, y, w, h);
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  if (feverT > 0) {
    g.addColorStop(0, `hsl(${hue},95%,72%)`);
    g.addColorStop(1, `hsl(${(hue + 80) % 360},85%,50%)`);
  } else {
    g.addColorStop(0, "#7ee3ff");
    g.addColorStop(1, "#2a8fd0");
  }
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  roundRect(x - 3, y - 3, w + 6, 6, 3);
  ctx.fillStyle = "#c9f3ff";
  ctx.fill();
  // The gold notch is the perfect zone.
  roundRect(basket.x - PERFECT_HALF, y - 3, PERFECT_HALF * 2, 6, 3);
  ctx.fillStyle = "#ffd84a";
  ctx.fill();

  for (const r of rings) {
    const k = 1 - r.t / 0.45;
    ctx.globalAlpha = 1 - k;
    ctx.strokeStyle = "#ffe680";
    ctx.lineWidth = 3 * (1 - k) + 1;
    ctx.beginPath();
    ctx.ellipse(r.x, r.y, 14 + k * 44, 6 + k * 18, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  if (shield) {
    ctx.save();
    ctx.strokeStyle = "rgba(125,249,255,0.8)";
    ctx.lineWidth = 3;
    ctx.shadowColor = "#7df9ff";
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.ellipse(basket.x, basket.y + 4, w / 2 + 14, 34, 0, Math.PI, 0);
    ctx.stroke();
    ctx.restore();
  }
}

function drawBackground() {
  const g = ctx.createLinearGradient(0, -view.oy, 0, view.h - view.oy);
  g.addColorStop(0, "#141b3a");
  g.addColorStop(1, "#0b1020");
  fillView(g);
  if (feverT > 0) {
    const hue = (elapsed * 90) % 360;
    const fg = ctx.createLinearGradient(-view.ox, -view.oy, view.w - view.ox, view.h - view.oy);
    fg.addColorStop(0, `hsla(${hue},90%,55%,0.18)`);
    fg.addColorStop(1, `hsla(${(hue + 120) % 360},90%,55%,0.18)`);
    fillView(fg);
  }
  ctx.fillStyle = "#fff";
  for (const s of bgStars) {
    ctx.globalAlpha = 0.35 + 0.35 * Math.sin(s.tw);
    ctx.fillRect(s.u * view.w - view.ox, s.v * view.h - view.oy, s.s, feverT > 0 ? s.s * 6 : s.s);
  }
  ctx.globalAlpha = 1;
}

// On a window wider or taller than the field, the sky outside it is dimmed and the edge is marked.
function drawFieldEdges() {
  ctx.fillStyle = "rgba(4,6,16,0.5)";
  if (view.ox > 0.5) {
    ctx.fillRect(-view.ox, -view.oy, view.ox, view.h);
    ctx.fillRect(W, -view.oy, view.ox, view.h);
  }
  if (view.oy > 0.5) {
    ctx.fillRect(0, -view.oy, W, view.oy);
    ctx.fillRect(0, H, W, view.oy);
  }
  if (view.ox > 0.5 || view.oy > 0.5) {
    ctx.strokeStyle = "rgba(126,227,255,0.22)";
    ctx.lineWidth = 1;
    ctx.strokeRect(0, 0, W, H);
  }
}

function drawButton(b, draw) {
  ctx.beginPath();
  ctx.arc(b.x, b.y, BTN_R, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(20,27,58,0.85)";
  ctx.fill();
  ctx.strokeStyle = "rgba(199,207,240,0.45)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = "#e6ebff";
  ctx.strokeStyle = "#e6ebff";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  draw(b.x, b.y);
}

function drawPauseBtn() {
  drawButton(pauseBtn(), (x, y) => {
    ctx.fillRect(x - 6, y - 7, 4, 14);
    ctx.fillRect(x + 2, y - 7, 4, 14);
  });
}

function drawSoundBtn() {
  drawButton(soundBtn(), (x, y) => {
    ctx.beginPath();
    ctx.moveTo(x - 9, y - 3);
    ctx.lineTo(x - 5, y - 3);
    ctx.lineTo(x, y - 8);
    ctx.lineTo(x, y + 8);
    ctx.lineTo(x - 5, y + 3);
    ctx.lineTo(x - 9, y + 3);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    if (muted) {
      ctx.moveTo(x + 4, y - 4); ctx.lineTo(x + 10, y + 4);
      ctx.moveTo(x + 10, y - 4); ctx.lineTo(x + 4, y + 4);
    } else {
      ctx.arc(x + 1, y, 5, -Math.PI / 3.2, Math.PI / 3.2);
      ctx.moveTo(x + 6.6, y - 6.5);
      ctx.arc(x + 1, y, 9, -Math.PI / 3.2, Math.PI / 3.2);
    }
    ctx.stroke();
  });
}

function drawHud() {
  ctx.textBaseline = "alphabetic";
  starPath(26, 27, 10, -Math.PI / 2);
  ctx.fillStyle = "#ffd84a";
  ctx.fill();
  text(`${score}`, 42, 35, 22, "#fff", "left", true);
  text(CAPTURE ? `LV ${level}` : `BEST ${best}  ·  LV ${level}`, 16, 56, 13, "#9aa6d6", "left");

  if (combo >= 2) {
    const m = multiplier();
    text(`${combo} combo${m > 1 ? `  x${m}` : ""}`, 16, 80, 16, m > 1 ? "#7df9ff" : "#c7cff0", "left", true);
  }

  for (let i = 0; i < MAX_LIVES; i++) {
    heartPath(W - 26 - i * 21, 26, 7.5);
    ctx.fillStyle = i < MAX_LIVES - lives ? "#3a3f63" : "#ff6b8b";
    ctx.fill();
  }

  let y = 50;
  const timers = [
    ["FEVER", feverT, FEVER_TIME, "#ffd84a"],
    ["MAGNET", magnetT, 6, POWER_COLOR.magnet],
    ["SLOW", slowT, 5, POWER_COLOR.slow],
  ];
  for (const [label, t, max, c] of timers) {
    if (t <= 0) continue;
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    ctx.fillRect(W - 96, y, 80, 6);
    ctx.fillStyle = c;
    ctx.fillRect(W - 96, y, 80 * (t / max), 6);
    text(label, W - 102, y + 8, 12, c, "right");
    y += 16;
  }

  // Fever gauge along the bottom edge.
  const gx = 16;
  const gw = W - 110;
  const gy = H - 20;
  roundRect(gx, gy, gw, 8, 4);
  ctx.fillStyle = "rgba(255,255,255,0.1)";
  ctx.fill();
  const fill = feverT > 0 ? feverT / FEVER_TIME : fever;
  if (fill > 0) {
    roundRect(gx, gy, Math.max(8, gw * fill), 8, 4);
    if (feverT > 0) {
      const fg = ctx.createLinearGradient(gx, 0, gx + gw, 0);
      const hue = (elapsed * 360) % 360;
      fg.addColorStop(0, `hsl(${hue},90%,60%)`);
      fg.addColorStop(1, `hsl(${(hue + 160) % 360},90%,60%)`);
      ctx.fillStyle = fg;
    } else {
      ctx.fillStyle = fever > 0.8 ? "#ffe680" : "#ffd84a";
    }
    ctx.fill();
  }
  text("FEVER", gx, gy - 6, 12, "#c7cff0", "left", true);

  // Dash readiness dot.
  const ready = dash.cd <= 0;
  const dx = W - 76;
  ctx.beginPath();
  ctx.arc(dx, gy + 4, 6, 0, Math.PI * 2);
  ctx.fillStyle = ready ? "#7df9ff" : "#3a3f63";
  ctx.fill();
  if (!ready) {
    ctx.beginPath();
    ctx.moveTo(dx, gy + 4);
    ctx.arc(dx, gy + 4, 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - dash.cd / DASH_CD));
    ctx.fillStyle = "#4a8fb0";
    ctx.fill();
  }
  text("DASH", dx + 12, gy + 9, 12, ready ? "#c7cff0" : "#5d6794", "left", true);

  if (!CAPTURE && !demo) drawPauseBtn();

  toasts.forEach((t, i) => {
    ctx.globalAlpha = Math.min(1, t.t * 2);
    const ty = 112 + i * 32;
    text(t.text, W / 2, ty, 14, t.color, "center", true, W - 60);
    const tw = ctx.measureText(t.text).width + 28;
    roundRect(W / 2 - tw / 2, ty - 18, tw, 26, 13);
    ctx.fillStyle = "rgba(10,30,20,0.9)";
    ctx.fill();
    ctx.strokeStyle = t.color;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = t.color;
    ctx.fillText(t.text, W / 2, ty);
  });
  ctx.globalAlpha = 1;

  if (missionCardT > 0 && !demo) {
    ctx.globalAlpha = Math.min(1, missionCardT * 2);
    roundRect(W / 2 - 150, 120, 300, 108, 12);
    ctx.fillStyle = "rgba(10,14,34,0.88)";
    ctx.fill();
    ctx.strokeStyle = "rgba(125,249,255,0.5)";
    ctx.lineWidth = 1;
    ctx.stroke();
    centerText("MISSIONS THIS RUN", 146, 13, "#7df9ff", true);
    missions.forEach((m, i) => text(m.text, W / 2, 172 + i * 21, 15, "#e6ebff", "center", false, 270));
    ctx.globalAlpha = 1;
  }

  if (tutorial && !demo) {
    const lines = touchInput
      ? ["Drag to move the basket", "Tap far from the basket to dash"]
      : ["Move with the mouse or the arrow keys", "Click far away or press Shift to dash"];
    const hy = basket.y - 54;
    ctx.globalAlpha = Math.min(1, hint.t * 2);
    text(lines[hint.stage], W / 2, hy, 15, "#fff", "center", true, W - 60);
    const tw = ctx.measureText(lines[hint.stage]).width + 30;
    roundRect(W / 2 - tw / 2, hy - 20, tw, 30, 15);
    ctx.fillStyle = "rgba(20,27,58,0.9)";
    ctx.fill();
    ctx.strokeStyle = "rgba(125,249,255,0.6)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.fillText(lines[hint.stage], W / 2, hy);
    ctx.globalAlpha = 1;
  }
}

function drawMissionList(y) {
  const left = W / 2 - 132;
  const right = W / 2 + 132;
  missions.forEach((m, i) => {
    const row = y + i * 23;
    ctx.beginPath();
    ctx.arc(left + 6, row - 5, 5, 0, Math.PI * 2);
    if (m.done) {
      ctx.fillStyle = "#9dff8a";
      ctx.fill();
    } else {
      ctx.strokeStyle = "#7d88b8";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    text(m.text, left + 20, row, 14, m.done ? "#9dff8a" : "#c7cff0", "left", false, 196);
    text(m.done ? `+${MISSION_BONUS}` : `${Math.min(m.get(), m.goal)}/${m.goal}`, right, row, 14, m.done ? "#9dff8a" : "#7d88b8", "right");
  });
}

function drawTitle(top) {
  fillView("rgba(5,8,20,0.74)");
  ctx.save();
  ctx.shadowColor = "#ffd84a";
  ctx.shadowBlur = 24;
  centerText("Star Catcher", top + 118, 50, "#ffd84a", true);
  ctx.restore();
  centerText("Catch the stars. Dodge the rocks.", top + 150, 15, "#9aa6d6");

  const ix = W / 2 - 136;
  const tx = ix + 26;
  const rows = [
    [(y) => drawStar({ kind: "star", x: ix, y, r: 11, spin: -Math.PI / 2 }), "Catch stars. Chains multiply up to x5"],
    [(y) => {
      roundRect(ix - 13, y - 3, 26, 6, 3);
      ctx.fillStyle = "#c9f3ff";
      ctx.fill();
      roundRect(ix - 5, y - 3, 10, 6, 3);
      ctx.fillStyle = "#ffd84a";
      ctx.fill();
    }, "Catch dead centre for double points"],
    [(y) => {
      ctx.fillStyle = "#eaf7ff";
      sparklePath(ix, y, 10);
      ctx.fill();
    }, "Perfect catches light up constellations"],
    [(y) => drawRock({ kind: "rock", x: ix, y, r: 11, spin: 0 }), "Rocks and meteors cost a life"],
    [(y) => drawPower({ kind: "heart", x: ix, y, r: 11, t: 0 }), "Power-ups: life, magnet, shield, slow"],
  ];
  rows.forEach(([icon, label], i) => {
    const y = top + 200 + i * 33;
    icon(y - 5);
    text(label, tx, y, 15, "#dbe2ff", "left", false, W - 16 - tx);
  });
  centerText("Fill the FEVER gauge for 8 seconds of double points", top + 376, 13, "#ffe680");
  centerText("From level 3, meteors fall down the red lanes", top + 396, 13, "#ffb347");
  centerText(`BEST ${best}  ·  Constellations ${skyCount()}/${SKY.length}`, top + 440, 15, "#9aa6d6", true);
  ctx.globalAlpha = 0.72 + 0.28 * Math.sin(performance.now() / 300);
  centerText(touchInput ? "Tap to start" : "Click or press Space to start", top + 492, 21, "#fff", true);
  ctx.globalAlpha = 1;
  if (touchInput) {
    centerText("Drag to move · tap the far side to dash", top + 540, 13, "#7d88b8");
  } else {
    centerText("Move: mouse, arrow keys or A/D", top + 534, 13, "#7d88b8");
    centerText("Dash: Shift, double-tap a direction, or click far away", top + 553, 13, "#7d88b8");
    centerText("P pause · M sound", top + 572, 13, "#7d88b8");
  }
}

function drawPaused(top) {
  fillView("rgba(5,8,20,0.76)");
  centerText("PAUSED", top + 200, 40, "#fff", true);
  centerText(touchInput ? "Tap to continue" : "Click, or press P or Space, to continue", top + 234, 15, "#c7cff0");
  centerText(`Score ${score}  ·  Level ${level}  ·  ${lives} ${lives === 1 ? "life" : "lives"}`, top + 276, 15, "#ffd84a", true);
  centerText("MISSIONS", top + 326, 13, "#7df9ff", true);
  drawMissionList(top + 352);
}

function drawOver(top) {
  fillView("rgba(5,8,20,0.8)");
  centerText("Game Over", top + 96, 40, "#fff", true);
  centerText(`${score}`, top + 156, 56, "#ffd84a", true);
  if (newBest) centerText("NEW BEST!", top + 186, 18, "#7df9ff", true);
  else centerText(`BEST ${best}`, top + 186, 16, "#9aa6d6");
  centerText(`Max combo ${maxCombo}  ·  Level ${level}  ·  ${stats.perfects} perfect`, top + 214, 14, "#c7cff0");
  const news = stats.newSkies ? `  (+${stats.newSkies} new)` : "";
  centerText(`Constellations ${skyCount()}/${SKY.length}${news}`, top + 236, 14, stats.newSkies ? "#bfe9ff" : "#9aa6d6", stats.newSkies > 0);
  centerText("MISSIONS", top + 276, 13, "#7df9ff", true);
  drawMissionList(top + 300);
  centerText("TOP 5", top + 386, 13, "#7df9ff", true);
  if (!topScores.length) centerText("No scores yet", top + 410, 14, "#7d88b8");
  topScores.forEach((e, i) => {
    const y = top + 410 + i * 22;
    const mine = i === lastRank;
    const c = mine ? "#ffd84a" : "#c7cff0";
    text(`${i + 1}`, W / 2 - 96, y, 14, c, "left", mine);
    text(`${e.s}`, W / 2 + 4, y, 14, c, "right", mine);
    text(`LV ${e.lv}   ${e.d}`, W / 2 + 26, y, 14, mine ? "#ffd84a" : "#7d88b8", "left", mine);
  });
  if (overT > 0.6) {
    ctx.globalAlpha = 0.72 + 0.28 * Math.sin(performance.now() / 300);
    centerText(touchInput ? "Tap to play again" : "Click or press Space to play again", top + 562, 19, "#fff", true);
    ctx.globalAlpha = 1;
  }
}

function drawOverlay() {
  // The screens are laid out for the shortest field and centred on a taller one.
  const top = (H - MIN_H) / 2;
  if (state === "title") drawTitle(top);
  else if (state === "paused") drawPaused(top);
  else if (state === "over") drawOver(top);
  else return;
  drawSoundBtn();
}

function draw() {
  ctx.setTransform(view.k, 0, 0, view.k, view.ox * view.k, view.oy * view.k);
  ctx.textBaseline = "alphabetic";
  ctx.save();
  if (shake > 0) ctx.translate((Math.random() - 0.5) * shake * 30, (Math.random() - 0.5) * shake * 30);
  drawBackground();

  if (slowT > 0) fillView(`rgba(157,255,138,${0.05 + 0.03 * Math.sin(elapsed * 6)})`);

  drawSky();
  drawWarnings();
  for (const it of items) drawItem(it);
  drawBasket();
  drawRisers();

  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
  }
  ctx.globalAlpha = 1;

  for (const p of popups) {
    ctx.globalAlpha = Math.min(1, p.t * 2);
    ctx.font = `bold ${p.size}px ${FONT}`;
    // Keep score pop-ups inside the field when something is caught at its edge.
    const half = ctx.measureText(p.text).width / 2 + 6;
    text(p.text, Math.max(half, Math.min(W - half, p.x)), p.y, p.size, p.color, "center", true);
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  if (flash > 0) fillView(`rgba(255,60,60,${flash})`);
  drawFieldEdges();
  if (state === "play") drawHud();
  if (banner.t > 0 && state === "play") {
    ctx.globalAlpha = Math.min(1, banner.t * 2);
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.6)";
    ctx.shadowBlur = 8;
    // Below the constellation, so the two never cover each other.
    const by = skyBox().y + skyBox().h + 84;
    centerText(banner.text, by, 34, feverT > 0 && banner.text.startsWith("FEVER") ? "#ffe680" : "#ffffff", true);
    if (banner.sub) centerText(banner.sub, by + 28, 15, "#ffb347", true);
    ctx.restore();
    ctx.globalAlpha = 1;
  }
  drawOverlay();
}

// ---------- boot ----------
fitCanvas();
newRun(true);
if (CAPTURE) {
  state = "play";
  elapsed = Number(params.get("t")) || 0;
  level = 1 + Math.floor(elapsed / 20);
  fever = Math.min(0.99, Number(params.get("fever")) || 0);
  if (params.has("comet")) cometTimer = Number(params.get("comet"));
}

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  update(dt);
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
