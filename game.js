"use strict";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const W = 480;
const H = 640;
const MAX_LIVES = 5;
const BEST_KEY = "star-catcher.best";
const MUTE_KEY = "star-catcher.muted";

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

// ---------- audio ----------
let audio = null;
let muted = load(MUTE_KEY) === "1";

function beep(freq, dur, type = "sine", vol = 0.12, slideTo = 0) {
  if (muted) return;
  if (!audio) {
    try { audio = new AudioContext(); } catch { return; }
  }
  if (audio.state === "suspended") audio.resume();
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

const sfx = {
  star: (c) => beep(520 + Math.min(c, 30) * 18, 0.09, "triangle"),
  gold: () => { beep(784, 0.08, "triangle"); setTimeout(() => beep(1175, 0.14, "triangle"), 70); },
  rock: () => beep(170, 0.3, "sawtooth", 0.16, 55),
  block: () => beep(300, 0.16, "square", 0.08, 700),
  power: () => beep(440, 0.22, "square", 0.07, 990),
  level: () => { beep(523, 0.1, "triangle"); setTimeout(() => beep(659, 0.1, "triangle"), 90); setTimeout(() => beep(784, 0.18, "triangle"), 180); },
  over: () => beep(330, 0.6, "triangle", 0.14, 90),
};

// ---------- state ----------
const basket = { x: W / 2, y: H - 56, w: 84, h: 20, speed: 420, squash: 0 };
const keys = {};
const bgStars = Array.from({ length: 70 }, () => ({
  x: Math.random() * W,
  y: Math.random() * H,
  s: Math.random() * 1.6 + 0.3,
  tw: Math.random() * Math.PI * 2,
}));

let state = "title"; // title | play | paused | over
let items = [];
let particles = [];
let popups = [];
let score = 0;
let best = Number(load(BEST_KEY)) || 0;
let newBest = false;
let lives = 3;
let combo = 0;
let maxCombo = 0;
let level = 1;
let spawnTimer = 0;
let elapsed = 0;
let magnetT = 0;
let slowT = 0;
let shield = false;
let shake = 0;
let flash = 0;
let banner = { text: "", t: 0 };
let last = performance.now();

function restart() {
  items = [];
  particles = [];
  popups = [];
  score = 0;
  newBest = false;
  lives = 3;
  combo = 0;
  maxCombo = 0;
  level = 1;
  spawnTimer = 0.6;
  elapsed = 0;
  magnetT = 0;
  slowT = 0;
  shield = false;
  shake = 0;
  flash = 0;
  basket.x = W / 2;
  showBanner("LEVEL 1");
  state = "play";
}

function multiplier() { return Math.min(5, 1 + Math.floor(combo / 10)); }
function showBanner(text) { banner = { text, t: 1.6 }; }

// ---------- input ----------
function keyName(e) { return e.key.length === 1 ? e.key.toLowerCase() : e.key; }

addEventListener("keydown", (e) => {
  const k = keyName(e);
  keys[k] = true;
  if ([" ", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(k)) e.preventDefault();
  if (k === "m") { muted = !muted; save(MUTE_KEY, muted ? "1" : "0"); return; }
  if ((k === " " || k === "Enter") && (state === "title" || state === "over")) { restart(); return; }
  if (k === "p" || k === "Escape") togglePause();
  else if (k === " " && state === "paused") togglePause();
});
addEventListener("keyup", (e) => { keys[keyName(e)] = false; });

function togglePause() {
  if (state === "play") state = "paused";
  else if (state === "paused") { state = "play"; last = performance.now(); }
}

// Auto-pause when the tab loses focus so a player never dies off-screen.
addEventListener("blur", () => { if (state === "play") state = "paused"; });
document.addEventListener("visibilitychange", () => { if (document.hidden && state === "play") state = "paused"; });

function pointerToX(e) {
  const rect = canvas.getBoundingClientRect();
  return ((e.clientX - rect.left) / rect.width) * W;
}
canvas.addEventListener("pointermove", (e) => { if (state === "play") basket.x = pointerToX(e); });
canvas.addEventListener("pointerdown", (e) => {
  if (state === "title" || state === "over") restart();
  else if (state === "paused") togglePause();
  else basket.x = pointerToX(e);
});

// ---------- spawning ----------
const RADIUS = { star: 11, gold: 13, rock: 14, heart: 13, magnet: 13, shield: 13, slow: 13 };
const GOOD = new Set(["star", "gold"]);
const POWER = new Set(["heart", "magnet", "shield", "slow"]);

function pickKind() {
  const r = Math.random();
  const rockChance = 0.22 + Math.min(elapsed / 120, 0.22);
  if (r < rockChance) return "rock";
  if (r < rockChance + 0.05) {
    const pool = ["magnet", "shield", "slow"];
    if (lives < MAX_LIVES) pool.push("heart", "heart");
    return pool[Math.floor(Math.random() * pool.length)];
  }
  if (r < rockChance + 0.09) return "gold";
  return "star";
}

function spawn() {
  const kind = pickKind();
  const r = RADIUS[kind];
  const base = 140 + Math.random() * 80 + elapsed * 3;
  items.push({
    kind,
    r,
    x: r + 6 + Math.random() * (W - 2 * r - 12),
    y: -r,
    vy: kind === "gold" ? base * 1.25 : POWER.has(kind) ? base * 0.8 : base,
    // Rocks drift sideways from level 3 to punish camping in one spot.
    vx: kind === "rock" && level >= 3 ? (Math.random() - 0.5) * 60 : 0,
    spin: Math.random() * Math.PI,
    t: 0,
  });
}

// ---------- effects ----------
function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = 60 + Math.random() * 180;
    particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, life: 0.6 + Math.random() * 0.4, max: 1, color });
  }
}
function popText(text, x, y, color) { popups.push({ text, x, y, color, t: 0.9 }); }

// ---------- update ----------
function onCatch(it) {
  basket.squash = 1;
  switch (it.kind) {
    case "star":
    case "gold": {
      combo++;
      maxCombo = Math.max(maxCombo, combo);
      const pts = (it.kind === "gold" ? 5 : 1) * multiplier();
      score += pts;
      popText(`+${pts}`, it.x, it.y - 10, it.kind === "gold" ? "#ffb703" : "#ffe680");
      burst(it.x, it.y, it.kind === "gold" ? "#ffb703" : "#ffd84a", it.kind === "gold" ? 18 : 8);
      if (it.kind === "gold") sfx.gold(); else sfx.star(combo);
      if (combo % 10 === 0 && combo <= 40) popText(`COMBO x${multiplier()}`, basket.x, basket.y - 40, "#7df9ff");
      break;
    }
    case "rock":
      if (shield) {
        shield = false;
        burst(it.x, it.y, "#7df9ff", 16);
        popText("BLOCK", it.x, it.y - 10, "#7df9ff");
        sfx.block();
        break;
      }
      lives--;
      combo = 0;
      shake = 0.35;
      flash = 0.25;
      burst(it.x, it.y, "#9a8fa8", 14);
      sfx.rock();
      break;
    case "heart":
      lives = Math.min(MAX_LIVES, lives + 1);
      popText("+♥", it.x, it.y - 10, "#ff6b8b");
      burst(it.x, it.y, "#ff6b8b", 12);
      sfx.power();
      break;
    case "magnet":
      magnetT = 6;
      popText("MAGNET", it.x, it.y - 10, "#ff8fd8");
      sfx.power();
      break;
    case "shield":
      shield = true;
      popText("SHIELD", it.x, it.y - 10, "#7df9ff");
      sfx.power();
      break;
    case "slow":
      slowT = 5;
      popText("SLOW", it.x, it.y - 10, "#9dff8a");
      sfx.power();
      break;
  }
}

function updateBackground(dt) {
  for (const s of bgStars) {
    s.y += s.s * 14 * dt;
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
  shake = Math.max(0, shake - dt);
  flash = Math.max(0, flash - dt);
  banner.t = Math.max(0, banner.t - dt);
  basket.squash = Math.max(0, basket.squash - dt * 5);
}

function update(dt) {
  updateBackground(dt);
  if (state !== "paused") updateEffects(dt);
  if (state !== "play") return;

  elapsed += dt;
  const newLevel = 1 + Math.floor(elapsed / 20);
  if (newLevel !== level) { level = newLevel; showBanner(`LEVEL ${level}`); sfx.level(); }

  magnetT = Math.max(0, magnetT - dt);
  slowT = Math.max(0, slowT - dt);
  const itemDt = slowT > 0 ? dt * 0.5 : dt;

  let dir = 0;
  if (keys.ArrowLeft || keys.a) dir -= 1;
  if (keys.ArrowRight || keys.d) dir += 1;
  basket.x += dir * basket.speed * dt;
  basket.x = Math.max(basket.w / 2, Math.min(W - basket.w / 2, basket.x));

  spawnTimer -= itemDt;
  if (spawnTimer <= 0) {
    spawn();
    spawnTimer = Math.max(0.22, 0.8 - elapsed / 60);
  }

  for (const it of items) {
    it.t += itemDt;
    it.y += it.vy * itemDt;
    it.x += it.vx * itemDt;
    if (it.x < it.r || it.x > W - it.r) it.vx = -it.vx;
    it.spin += itemDt * 3;
    if (magnetT > 0 && !(it.kind === "rock") && it.y > H * 0.35) {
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
      if (GOOD.has(it.kind) && combo > 0) {
        if (combo >= 10) popText("COMBO BREAK", it.x, H - 90, "#ff8a8a");
        combo = 0;
      }
    }
  }
  items = items.filter((it) => !it.done);

  if (score > best) { best = score; newBest = true; }
  if (lives <= 0) {
    state = "over";
    save(BEST_KEY, String(best));
    sfx.over();
  }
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

function drawRock(it) {
  ctx.save();
  ctx.translate(it.x, it.y);
  ctx.rotate(it.spin * 0.4);
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const rr = it.r * (0.82 + ((i * 37) % 5) * 0.06);
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fillStyle = "#7a6f86";
  ctx.fill();
  ctx.fillStyle = "#5c536a";
  ctx.beginPath();
  ctx.arc(-it.r * 0.3, -it.r * 0.2, it.r * 0.22, 0, Math.PI * 2);
  ctx.arc(it.r * 0.35, it.r * 0.3, it.r * 0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const POWER_COLOR = { heart: "#ff6b8b", magnet: "#ff8fd8", shield: "#7df9ff", slow: "#9dff8a" };

function drawPower(it) {
  const c = POWER_COLOR[it.kind];
  const bob = Math.sin(it.t * 6) * 2;
  const x = it.x;
  const y = it.y + bob;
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

function drawBasket() {
  const sq = basket.squash;
  const w = basket.w * (1 + sq * 0.12);
  const h = basket.h * (1 - sq * 0.25);
  const x = basket.x - w / 2;
  const y = basket.y + (basket.h - h);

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
  ctx.shadowColor = "#4ad0ff";
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w - 8, y + h);
  ctx.lineTo(x + 8, y + h);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, "#7ee3ff");
  g.addColorStop(1, "#2a8fd0");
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
  for (const s of bgStars) {
    ctx.globalAlpha = 0.35 + 0.35 * Math.sin(s.tw);
    ctx.fillStyle = "#fff";
    ctx.fillRect(s.x, s.y, s.s, s.s);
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
  ctx.fillText(`BEST ${best}  ·  LV ${level}`, 16, 54);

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
  const timers = [["MAGNET", magnetT, 6, POWER_COLOR.magnet], ["SLOW", slowT, 5, POWER_COLOR.slow]];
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

  ctx.font = "12px system-ui, sans-serif";
  ctx.fillStyle = "#5d6794";
  ctx.textAlign = "right";
  ctx.fillText(muted ? "M: sound off" : "M: sound on", W - 12, H - 12);
}

function centerText(text, y, font, color) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.fillText(text, W / 2, y);
}

function drawOverlay() {
  if (state === "title") {
    ctx.fillStyle = "rgba(5,8,20,0.55)";
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.shadowColor = "#ffd84a";
    ctx.shadowBlur = 24;
    centerText("Star Catcher", 200, "bold 48px system-ui, sans-serif", "#ffd84a");
    ctx.restore();
    centerText("v2", 230, "bold 14px system-ui, sans-serif", "#9aa6d6");
    const rows = [
      ["#ffd84a", "★ 별", "+1 · 연속으로 받으면 콤보 배율 (최대 x5)"],
      ["#ffb703", "★ 황금별", "+5 · 빠르게 떨어짐"],
      ["#9a8fa8", "● 돌", "목숨 -1 · 콤보 초기화"],
      ["#ff6b8b", "♥ 하트", "목숨 +1 (최대 5)"],
      ["#ff8fd8", "U 자석", "6초간 별을 끌어당김"],
      ["#7df9ff", "◇ 방패", "돌 한 번 막기"],
      ["#9dff8a", "◷ 슬로우", "5초간 낙하 속도 절반"],
    ];
    ctx.font = "14px system-ui, sans-serif";
    rows.forEach(([c, name, desc], i) => {
      const y = 290 + i * 26;
      ctx.textAlign = "left";
      ctx.fillStyle = c;
      ctx.fillText(name, 70, y);
      ctx.fillStyle = "#c7cff0";
      ctx.fillText(desc, 160, y);
    });
    centerText(`BEST ${best}`, 500, "bold 16px system-ui, sans-serif", "#9aa6d6");
    const blink = 0.55 + 0.45 * Math.sin(performance.now() / 300);
    ctx.globalAlpha = blink;
    centerText("Space 또는 탭해서 시작", 545, "bold 20px system-ui, sans-serif", "#fff");
    ctx.globalAlpha = 1;
    centerText("←/→, A/D, 마우스·터치로 이동 · P 일시정지 · M 소리", 580, "12px system-ui, sans-serif", "#7d88b8");
  } else if (state === "paused") {
    ctx.fillStyle = "rgba(5,8,20,0.6)";
    ctx.fillRect(0, 0, W, H);
    centerText("PAUSED", H / 2 - 6, "bold 40px system-ui, sans-serif", "#fff");
    centerText("P · Space · 탭으로 계속", H / 2 + 28, "16px system-ui, sans-serif", "#c7cff0");
  } else if (state === "over") {
    ctx.fillStyle = "rgba(5,8,20,0.7)";
    ctx.fillRect(0, 0, W, H);
    centerText("Game Over", H / 2 - 70, "bold 42px system-ui, sans-serif", "#fff");
    centerText(`${score}`, H / 2 - 4, "bold 56px system-ui, sans-serif", "#ffd84a");
    if (newBest) centerText("NEW BEST!", H / 2 + 28, "bold 18px system-ui, sans-serif", "#7df9ff");
    else centerText(`BEST ${best}`, H / 2 + 28, "16px system-ui, sans-serif", "#9aa6d6");
    centerText(`최대 콤보 ${maxCombo} · 레벨 ${level}`, H / 2 + 58, "15px system-ui, sans-serif", "#c7cff0");
    centerText("Space 또는 탭해서 다시 시작", H / 2 + 100, "bold 18px system-ui, sans-serif", "#fff");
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

  if (state !== "title") {
    for (const it of items) {
      if (it.kind === "rock") drawRock(it);
      else if (GOOD.has(it.kind)) drawStar(it);
      else drawPower(it);
    }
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
      ctx.font = "bold 16px system-ui, sans-serif";
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  if (flash > 0) {
    ctx.fillStyle = `rgba(255,60,60,${flash})`;
    ctx.fillRect(0, 0, W, H);
  }
  if (state !== "title") drawHud();
  if (banner.t > 0 && state === "play") {
    ctx.globalAlpha = Math.min(1, banner.t * 2);
    centerText(banner.text, H / 2 - 80, "bold 34px system-ui, sans-serif", "#ffffff");
    ctx.globalAlpha = 1;
  }
  drawOverlay();
}

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  update(dt);
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
