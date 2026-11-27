const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const W = canvas.width;
const H = canvas.height;

const basket = { x: W / 2, y: H - 50, w: 80, h: 18, speed: 360 };
const keys = {};
let items = [];
let score = 0;
let lives = 3;
let spawnTimer = 0;
let elapsed = 0;
let over = false;
let last = performance.now();

addEventListener("keydown", (e) => {
  keys[e.key] = true;
  if (over && (e.key === " " || e.key === "Enter")) restart();
});
addEventListener("keyup", (e) => { keys[e.key] = false; });

canvas.addEventListener("pointermove", (e) => {
  const rect = canvas.getBoundingClientRect();
  basket.x = ((e.clientX - rect.left) / rect.width) * W;
});
canvas.addEventListener("pointerdown", () => { if (over) restart(); });

function restart() {
  items = [];
  score = 0;
  lives = 3;
  spawnTimer = 0;
  elapsed = 0;
  over = false;
}

function spawn() {
  const rock = Math.random() < 0.25 + Math.min(elapsed / 120, 0.2);
  items.push({
    x: 20 + Math.random() * (W - 40),
    y: -20,
    r: rock ? 14 : 11,
    vy: 140 + Math.random() * 80 + elapsed * 3,
    rock,
    spin: Math.random() * Math.PI,
  });
}

function update(dt) {
  if (over) return;
  elapsed += dt;
  if (keys.ArrowLeft || keys.a) basket.x -= basket.speed * dt;
  if (keys.ArrowRight || keys.d) basket.x += basket.speed * dt;
  basket.x = Math.max(basket.w / 2, Math.min(W - basket.w / 2, basket.x));

  spawnTimer -= dt;
  if (spawnTimer <= 0) {
    spawn();
    spawnTimer = Math.max(0.25, 0.8 - elapsed / 60);
  }

  for (const it of items) {
    it.y += it.vy * dt;
    it.spin += dt * 3;
    const caught =
      it.y + it.r >= basket.y && it.y - it.r <= basket.y + basket.h &&
      Math.abs(it.x - basket.x) <= basket.w / 2 + it.r * 0.5;
    if (caught) {
      it.done = true;
      if (it.rock) lives -= 1; else score += 1;
    } else if (it.y - it.r > H) {
      it.done = true;
    }
  }
  items = items.filter((it) => !it.done);
  if (lives <= 0) over = true;
}

function drawStar(x, y, r, spin) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = spin + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fillStyle = "#ffd84a";
  ctx.fill();
}

function drawRock(x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = "#7a6f86";
  ctx.fill();
}

function draw() {
  ctx.clearRect(0, 0, W, H);
  for (const it of items) {
    if (it.rock) drawRock(it.x, it.y, it.r); else drawStar(it.x, it.y, it.r, it.spin);
  }
  ctx.fillStyle = "#4ad0ff";
  ctx.fillRect(basket.x - basket.w / 2, basket.y, basket.w, basket.h);

  ctx.fillStyle = "#fff";
  ctx.font = "bold 20px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(`★ ${score}`, 16, 32);
  ctx.textAlign = "right";
  ctx.fillText("♥".repeat(lives), W - 16, 32);

  if (over) {
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.font = "bold 36px system-ui, sans-serif";
    ctx.fillText("Game Over", W / 2, H / 2 - 10);
    ctx.font = "18px system-ui, sans-serif";
    ctx.fillText(`Score ${score} · tap or press Space`, W / 2, H / 2 + 24);
  }
}

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  update(dt);
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
