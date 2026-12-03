"use strict";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const W = 480;
const H = 640;
const MAX_LIVES = 5;
const KEY = {
  best: "star-catcher.best",
  muted: "star-catcher.muted",
  top: "star-catcher.top",
  missions: "star-catcher.missions",
};
const FEVER_TIME = 8;
const DASH_TIME = 0.14;
const DASH_SPEED = 1150;
const DASH_CD = 0.9;
const LANES = 6;
const LANE_W = W / LANES;

// ?demo runs the autopilot without title or saving (used to record trailers).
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

// Logical resolution stays 480x640; the backing store follows devicePixelRatio for sharp rendering.
function fitCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
fitCanvas();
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

function beep(freq, dur, type = "sine", vol = 0.12, slideTo = 0) {
  if (muted || demo || !audio) return;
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
const basket = { x: W / 2, y: H - 56, w: 84, h: 20, speed: 420, squash: 0, face: 1 };
const keys = {};
const bgStars = Array.from({ length: 70 }, () => ({
  x: Math.random() * W,
  y: Math.random() * H,
  s: Math.random() * 1.6 + 0.3,
  tw: Math.random() * Math.PI * 2,
}));

const MISSION_POOL = [
  { text: "별 40개 받기", goal: 40, get: () => stats.stars },
  { text: "25 콤보 달성", goal: 25, get: () => maxCombo },
  { text: "황금별 3개 받기", goal: 3, get: () => stats.golds },
  { text: "별똥별 받기", goal: 1, get: () => stats.comets },
  { text: "피버 2번 발동", goal: 2, get: () => stats.fevers },
  { text: "유성우 무피해 통과", goal: 1, get: () => stats.showers },
  { text: "레벨 5 도달", goal: 5, get: () => level },
  { text: "300점 달성", goal: 300, get: () => score },
  { text: "방패로 돌 막기", goal: 1, get: () => stats.blocks },
  { text: "대시 10번", goal: 10, get: () => stats.dashes },
];
const MISSION_BONUS = 30;

let state = "title"; // title | play | paused | over
let demo = true; // the current run is played by the autopilot and never saved
let items, particles, popups, ghosts, warnings, toasts, missions, stats, dash, shower;
let score, lives, combo, maxCombo, level, spawnTimer, cometTimer, elapsed;
let magnetT, slowT, shield, fever, feverT, missionCardT;
let shake = 0;
let flash = 0;
let banner = { text: "", sub: "", t: 0 };
let best = Number(load(KEY.best)) || 0;
let newBest = false;
let topScores = loadTop();
let lastRank = -1;
let missionTotal = Number(load(KEY.missions)) || 0;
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
  magnetT = 0;
  slowT = 0;
  shield = false;
  fever = 0;
  feverT = 0;
  shower = null;
  dash = { t: 0, dir: 0, cd: 0 };
  stats = { stars: 0, golds: 0, comets: 0, fevers: 0, showers: 0, blocks: 0, dashes: 0 };
  missions = pickMissions();
  missionCardT = isDemo ? 0 : 4;
  shake = 0;
  flash = 0;
  basket.x = W / 2;
  bot = { x: W / 2, t: 0 };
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

addEventListener("keydown", (e) => {
  const k = keyName(e);
  keys[k] = true;
  if ([" ", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(k)) e.preventDefault();
  if (k === "m") { muted = !muted; save(KEY.muted, muted ? "1" : "0"); return; }
  if ((k === " " || k === "Enter") && (state === "title" || (state === "over" && overT > 0.6))) { startGame(); return; }
  if (k === "p" || k === "Escape") { togglePause(); return; }
  if (k === " " && state === "paused") { togglePause(); return; }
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

function pointerToX(e) {
  const rect = canvas.getBoundingClientRect();
  return ((e.clientX - rect.left) / rect.width) * W;
}
canvas.addEventListener("pointermove", (e) => {
  if (state === "play" && !demo && dash.t <= 0) basket.x = pointerToX(e);
});
canvas.addEventListener("pointerdown", (e) => {
  if (state === "title" || (state === "over" && overT > 0.6)) startGame();
  else if (state === "paused") togglePause();
  else if (state === "play" && !demo) basket.x = pointerToX(e);
});

// ---------- spawning ----------
const RADIUS = { star: 11, gold: 13, comet: 12, rock: 14, meteor: 18, heart: 13, magnet: 13, shield: 13, slow: 13 };
const GOOD = new Set(["star", "gold", "comet"]);
const POWER = new Set(["heart", "magnet", "shield", "slow"]);
const HAZARD = new Set(["rock", "meteor"]);
const VALUE = { star: 1, gold: 5, comet: 10 };

function pickKind() {
  const r = rand();
  const rockChance = 0.22 + Math.min(elapsed / 120, 0.22);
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
  const base = 140 + rand() * 80 + elapsed * 3;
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
    it.vy = 170 + elapsed * 1.2;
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
    if (w.t <= 0) { w.done = true; spawnItem("meteor", w.x); }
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
      warnings.push({ x: lane * LANE_W + LANE_W / 2, t: 1.0 });
    }
    sfx.warn();
  } else if (shower.waves === 0 && !warnings.length && !items.some((i) => i.kind === "meteor")) {
    if (!shower.hit) {
      stats.showers++;
      score += 25;
      popText("SURVIVED +25", W / 2, H / 2 - 20, "#ffb347", 22);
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
  showBanner("FEVER TIME!", "점수 x2 · 돌이 별로 바뀜");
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
    for (const w of warnings) if (Math.abs(w.x - x) < basket.w / 2 + 22) s -= 50;
    if (s > bestScore) { bestScore = s; bestX = x; }
  }
  return bestX;
}

// ---------- update ----------
function onCatch(it) {
  basket.squash = 1;
  if (GOOD.has(it.kind)) {
    combo++;
    maxCombo = Math.max(maxCombo, combo);
    const pts = points(VALUE[it.kind]);
    score += pts;
    if (it.kind === "star") {
      stats.stars++;
      addFever(0.06);
      popText(`+${pts}`, it.x, it.y - 10, "#ffe680");
      burst(it.x, it.y, "#ffd84a", 8);
      sfx.star(combo);
    } else if (it.kind === "gold") {
      stats.golds++;
      addFever(0.15);
      popText(`+${pts}`, it.x, it.y - 10, "#ffb703", 18);
      burst(it.x, it.y, "#ffb703", 18);
      sfx.gold();
    } else {
      stats.comets++;
      addFever(0.35);
      popText(`SHOOTING STAR +${pts}`, it.x, it.y - 14, "#bfe9ff", 20);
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
      popText("+♥", it.x, it.y - 10, POWER_COLOR.heart);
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
    s.y += s.s * 14 * speed * dt;
    s.tw += dt * 2;
    if (s.y > H) { s.y = 0; s.x = Math.random() * W; }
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
    basket.x += dir * basket.speed * dt;
  }
  basket.x = Math.max(basket.w / 2, Math.min(W - basket.w / 2, basket.x));
  const moved = basket.x - before;
  if (Math.abs(moved) > 0.5) basket.face = Math.sign(moved);
  if (feverT > 0 && Math.abs(moved) > 1) ghosts.push({ x: basket.x, t: 0.3, hue: (elapsed * 360) % 360 });
}

function simulate(dt) {
  elapsed += dt;
  const newLevel = 1 + Math.floor(elapsed / 20);
  if (newLevel > level) {
    level = newLevel;
    sfx.level();
    if (level >= 3 && !shower) {
      shower = { waves: 2 + Math.min(2, Math.floor((level - 3) / 2)), next: 1.6, hit: false };
      showBanner(`LEVEL ${level}`, "METEOR SHOWER! 빨간 줄을 피하세요");
    } else {
      showBanner(`LEVEL ${level}`);
    }
  }

  magnetT = Math.max(0, magnetT - dt);
  slowT = Math.max(0, slowT - dt);
  if (feverT > 0) {
    feverT = Math.max(0, feverT - dt);
    if (feverT === 0) popText("FEVER END", W / 2, H / 2, "#ffd84a", 20);
  }
  dash.cd = Math.max(0, dash.cd - dt);
  const itemDt = slowT > 0 ? dt * 0.5 : dt;

  moveBasket(dt);

  // Normal spawns thin out during a meteor shower so the lanes stay readable.
  spawnTimer -= itemDt * (shower ? 0.6 : 1);
  if (spawnTimer <= 0) {
    spawnItem(pickKind());
    spawnTimer = Math.max(0.22, 0.8 - elapsed / 60);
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
        if (combo >= 10) popText("COMBO BREAK", it.x, H - 90, "#ff8a8a");
        combo = 0;
      }
    }
  }
  items = items.filter((it) => !it.done);

  if (demo) {
    if (lives <= 0) demoRestartT = 1.5;
    return;
  }
  for (const m of missions) {
    if (m.done || m.get() < m.goal) continue;
    m.done = true;
    score += MISSION_BONUS;
    toast(`미션 완료 · ${m.text}  +${MISSION_BONUS}`);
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
    ctx.font = "bold 15px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("♥", x, y + 1);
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
  for (const w of warnings) {
    const x = w.x - LANE_W / 2;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, `rgba(255,70,50,${0.28 + 0.12 * blink})`);
    g.addColorStop(1, `rgba(255,70,50,${0.06 + 0.06 * blink})`);
    ctx.fillStyle = g;
    ctx.fillRect(x + 4, 0, LANE_W - 8, H);
    ctx.fillStyle = `rgba(255,120,90,${0.6 + 0.4 * blink})`;
    ctx.beginPath();
    ctx.moveTo(w.x, 70);
    ctx.lineTo(w.x + 16, 98);
    ctx.lineTo(w.x - 16, 98);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#2a0d08";
    ctx.font = "bold 16px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("!", w.x, 95);
  }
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
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#141b3a");
  g.addColorStop(1, "#0b1020");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  if (feverT > 0) {
    const hue = (elapsed * 90) % 360;
    const fg = ctx.createLinearGradient(0, 0, W, H);
    fg.addColorStop(0, `hsla(${hue},90%,55%,0.18)`);
    fg.addColorStop(1, `hsla(${(hue + 120) % 360},90%,55%,0.18)`);
    ctx.fillStyle = fg;
    ctx.fillRect(0, 0, W, H);
  }
  for (const s of bgStars) {
    ctx.globalAlpha = 0.35 + 0.35 * Math.sin(s.tw);
    ctx.fillStyle = "#fff";
    if (feverT > 0) ctx.fillRect(s.x, s.y, s.s, s.s * 6);
    else ctx.fillRect(s.x, s.y, s.s, s.s);
  }
  ctx.globalAlpha = 1;
}

function drawHud() {
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "alphabetic";
  ctx.font = "bold 22px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(`★ ${score}`, 16, 34);
  ctx.font = "13px system-ui, sans-serif";
  ctx.fillStyle = "#9aa6d6";
  ctx.fillText(CAPTURE ? `LV ${level}` : `BEST ${best}  ·  LV ${level}`, 16, 54);

  if (combo >= 2) {
    ctx.font = "bold 16px system-ui, sans-serif";
    ctx.fillStyle = multiplier() > 1 ? "#7df9ff" : "#c7cff0";
    ctx.fillText(`${combo} combo${multiplier() > 1 ? `  x${multiplier()}` : ""}`, 16, 78);
  }

  ctx.textAlign = "right";
  ctx.font = "bold 20px system-ui, sans-serif";
  const empty = "♥".repeat(MAX_LIVES - lives);
  ctx.fillStyle = "#3a3f63";
  ctx.fillText(empty, W - 16, 34);
  ctx.fillStyle = "#ff6b8b";
  ctx.fillText("♥".repeat(lives), W - 16 - ctx.measureText(empty).width, 34);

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
    ctx.font = "10px system-ui, sans-serif";
    ctx.fillText(label, W - 102, y + 7);
    y += 14;
  }

  // Fever gauge along the bottom edge.
  const gx = 16;
  const gw = W - 150;
  const gy = H - 18;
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
  ctx.font = "bold 10px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillStyle = "#c7cff0";
  ctx.fillText("FEVER", gx, gy - 4);

  // Dash readiness dot.
  const ready = dash.cd <= 0;
  ctx.beginPath();
  ctx.arc(W - 122, gy + 4, 5, 0, Math.PI * 2);
  ctx.fillStyle = ready ? "#7df9ff" : "#3a3f63";
  ctx.fill();
  if (!ready) {
    ctx.beginPath();
    ctx.moveTo(W - 122, gy + 4);
    ctx.arc(W - 122, gy + 4, 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - dash.cd / DASH_CD));
    ctx.fillStyle = "#4a8fb0";
    ctx.fill();
  }

  ctx.font = "11px system-ui, sans-serif";
  ctx.fillStyle = "#5d6794";
  ctx.textAlign = "right";
  if (!CAPTURE) ctx.fillText(muted ? "M: sound off" : "M: sound on", W - 12, H - 10);

  toasts.forEach((t, i) => {
    ctx.globalAlpha = Math.min(1, t.t * 2);
    const ty = 110 + i * 30;
    ctx.font = "bold 14px system-ui, sans-serif";
    const tw = ctx.measureText(t.text).width + 28;
    roundRect(W / 2 - tw / 2, ty - 18, tw, 26, 13);
    ctx.fillStyle = "rgba(10,30,20,0.85)";
    ctx.fill();
    ctx.strokeStyle = t.color;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = t.color;
    ctx.textAlign = "center";
    ctx.fillText(t.text, W / 2, ty);
  });
  ctx.globalAlpha = 1;

  if (missionCardT > 0 && state === "play") {
    ctx.globalAlpha = Math.min(1, missionCardT * 2);
    roundRect(W / 2 - 150, 290, 300, 104, 12);
    ctx.fillStyle = "rgba(10,14,34,0.85)";
    ctx.fill();
    ctx.strokeStyle = "rgba(125,249,255,0.5)";
    ctx.lineWidth = 1;
    ctx.stroke();
    centerText("이번 판 미션", 314, "bold 14px system-ui, sans-serif", "#7df9ff");
    missions.forEach((m, i) => centerText(m.text, 340 + i * 20, "14px system-ui, sans-serif", "#e6ebff"));
    ctx.globalAlpha = 1;
  }
}

function centerText(text, y, font, color) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.fillText(text, W / 2, y);
}

function drawMissionList(y) {
  missions.forEach((m, i) => {
    const row = y + i * 22;
    ctx.textAlign = "left";
    ctx.font = "14px system-ui, sans-serif";
    ctx.fillStyle = m.done ? "#9dff8a" : "#c7cff0";
    ctx.fillText(`${m.done ? "✓" : "○"}  ${m.text}`, 110, row);
    ctx.textAlign = "right";
    ctx.fillStyle = m.done ? "#9dff8a" : "#7d88b8";
    ctx.fillText(m.done ? `+${MISSION_BONUS}` : `${Math.min(m.get(), m.goal)}/${m.goal}`, W - 110, row);
  });
}

function drawOverlay() {
  if (state === "title") {
    ctx.fillStyle = "rgba(5,8,20,0.72)";
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.shadowColor = "#ffd84a";
    ctx.shadowBlur = 24;
    centerText("Star Catcher", 124, "bold 50px system-ui, sans-serif", "#ffd84a");
    ctx.restore();
    centerText("v3 · FEVER & METEOR SHOWER", 154, "bold 13px system-ui, sans-serif", "#9aa6d6");
    const rows = [
      ["#ffd84a", "★ 별", "+1 · 연속으로 받으면 콤보 배율 (최대 x5)"],
      ["#ffb703", "★ 황금별", "+5 · 빠르게 떨어짐"],
      ["#bfe9ff", "✦ 별똥별", "+10 · 벽에 튕기며 가로질러 날아감"],
      ["#9a8fa8", "● 돌", "목숨 -1 · 콤보 초기화"],
      ["#ff6b8b", "♥ 하트", "목숨 +1 (최대 5)"],
      ["#ff8fd8", "U 자석", "6초간 별을 끌어당김"],
      ["#7df9ff", "◇ 방패", "돌 한 번 막기"],
      ["#9dff8a", "◷ 슬로우", "5초간 낙하 속도 절반"],
    ];
    ctx.font = "14px system-ui, sans-serif";
    rows.forEach(([c, name, desc], i) => {
      const y = 198 + i * 24;
      ctx.textAlign = "left";
      ctx.fillStyle = c;
      ctx.fillText(name, 62, y);
      ctx.fillStyle = "#c7cff0";
      ctx.fillText(desc, 152, y);
    });
    centerText("별로 FEVER 게이지를 채우면 8초간 점수 x2, 돌이 별로 바뀝니다", 404, "12px system-ui, sans-serif", "#ffe680");
    centerText("레벨 3부터 레벨업마다 유성우 · 빨갛게 깜빡이는 줄을 피하세요", 424, "12px system-ui, sans-serif", "#ffb347");
    centerText(`BEST ${best}  ·  완료한 미션 ${missionTotal}`, 466, "bold 15px system-ui, sans-serif", "#9aa6d6");
    const blink = 0.55 + 0.45 * Math.sin(performance.now() / 300);
    ctx.globalAlpha = blink;
    centerText("Space 또는 탭해서 시작", 514, "bold 20px system-ui, sans-serif", "#fff");
    ctx.globalAlpha = 1;
    centerText("←/→, A/D, 마우스·터치로 이동 · Shift 또는 방향키 두 번: 대시", 552, "12px system-ui, sans-serif", "#7d88b8");
    centerText("P 일시정지 · M 소리", 570, "12px system-ui, sans-serif", "#7d88b8");
  } else if (state === "paused") {
    ctx.fillStyle = "rgba(5,8,20,0.7)";
    ctx.fillRect(0, 0, W, H);
    centerText("PAUSED", 230, "bold 40px system-ui, sans-serif", "#fff");
    centerText("P · Space · 탭으로 계속", 264, "16px system-ui, sans-serif", "#c7cff0");
    centerText("미션", 320, "bold 14px system-ui, sans-serif", "#7df9ff");
    drawMissionList(346);
  } else if (state === "over") {
    ctx.fillStyle = "rgba(5,8,20,0.78)";
    ctx.fillRect(0, 0, W, H);
    centerText("Game Over", 112, "bold 40px system-ui, sans-serif", "#fff");
    centerText(`${score}`, 172, "bold 56px system-ui, sans-serif", "#ffd84a");
    if (newBest) centerText("NEW BEST!", 204, "bold 18px system-ui, sans-serif", "#7df9ff");
    else centerText(`BEST ${best}`, 204, "16px system-ui, sans-serif", "#9aa6d6");
    centerText(`최대 콤보 ${maxCombo} · 레벨 ${level} · 피버 ${stats.fevers}회`, 232, "15px system-ui, sans-serif", "#c7cff0");
    centerText("미션", 274, "bold 14px system-ui, sans-serif", "#7df9ff");
    drawMissionList(298);
    centerText("TOP 5", 384, "bold 14px system-ui, sans-serif", "#7df9ff");
    if (!topScores.length) centerText("기록 없음", 408, "14px system-ui, sans-serif", "#7d88b8");
    topScores.forEach((e, i) => {
      const y = 408 + i * 22;
      const mine = i === lastRank;
      ctx.font = mine ? "bold 14px system-ui, sans-serif" : "14px system-ui, sans-serif";
      ctx.fillStyle = mine ? "#ffd84a" : "#c7cff0";
      ctx.textAlign = "left";
      ctx.fillText(`${i + 1}`, 150, y);
      ctx.textAlign = "right";
      ctx.fillText(`${e.s}`, 250, y);
      ctx.textAlign = "left";
      ctx.fillStyle = mine ? "#ffd84a" : "#7d88b8";
      ctx.fillText(`LV ${e.lv}   ${e.d}`, 272, y);
    });
    if (overT > 0.6) centerText("Space 또는 탭해서 다시 시작", 560, "bold 18px system-ui, sans-serif", "#fff");
  }
}

function draw() {
  ctx.save();
  if (shake > 0) ctx.translate((Math.random() - 0.5) * shake * 30, (Math.random() - 0.5) * shake * 30);
  drawBackground();

  if (slowT > 0) {
    ctx.fillStyle = `rgba(157,255,138,${0.05 + 0.03 * Math.sin(elapsed * 6)})`;
    ctx.fillRect(0, 0, W, H);
  }

  drawWarnings();
  for (const it of items) drawItem(it);
  drawBasket();

  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
  }
  ctx.globalAlpha = 1;

  ctx.textAlign = "center";
  for (const p of popups) {
    ctx.globalAlpha = Math.min(1, p.t * 2);
    ctx.font = `bold ${p.size}px system-ui, sans-serif`;
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, p.x, p.y);
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  if (flash > 0) {
    ctx.fillStyle = `rgba(255,60,60,${flash})`;
    ctx.fillRect(0, 0, W, H);
  }
  if (state !== "title") drawHud();
  if (banner.t > 0 && state === "play") {
    ctx.globalAlpha = Math.min(1, banner.t * 2);
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.6)";
    ctx.shadowBlur = 8;
    centerText(banner.text, H / 2 - 80, "bold 34px system-ui, sans-serif", feverT > 0 && banner.text.startsWith("FEVER") ? "#ffe680" : "#ffffff");
    if (banner.sub) centerText(banner.sub, H / 2 - 52, "bold 15px system-ui, sans-serif", "#ffb347");
    ctx.restore();
    ctx.globalAlpha = 1;
  }
  drawOverlay();
}

// ---------- boot ----------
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
