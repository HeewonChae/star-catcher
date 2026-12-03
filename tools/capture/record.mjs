// Records video/cover.png and a silent ~10s video/gameplay.mp4 with headless Chrome.
// Usage: node tools/capture/record.mjs [chrome-path]
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { spawn, spawnSync } from "node:child_process";
import { renameSync } from "node:fs";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const root = fileURLToPath(new URL("../../", import.meta.url));
const outDir = join(root, "video");
const chrome = process.argv[2] || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
// Scripted moment: starts just before level 4 so fever, a shooting star and a meteor shower all land in 10s.
const query = "demo&seed=7&t=54.5&fever=0.9&comet=2.5&sec=10";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const ALLOWED = new Set(["cover.png", "gameplay.mp4", "gameplay.webm"]);

// MediaRecorder writes a fragmented MP4; on macOS, avconvert rewrites it as a plain
// fast-start MP4 trimmed to exactly 10s, which video hosts and players handle better.
function remux() {
  const src = join(outDir, "gameplay.mp4");
  const tmp = join(tmpdir(), "star-catcher-remux.mp4");
  const r = spawnSync("avconvert", ["-p", "PresetPassthrough", "-s", src, "-o", tmp, "--duration", "10", "--replace"]);
  if (r.status === 0) {
    renameSync(tmp, src);
    console.log("remuxed video/gameplay.mp4");
  } else {
    console.log("avconvert unavailable; kept the fragmented MP4");
  }
}

await mkdir(outDir, { recursive: true });
let browser;

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "POST" && url.pathname === "/save") {
    const name = url.searchParams.get("name");
    if (!ALLOWED.has(name)) { res.writeHead(400).end(); return; }
    const body = [];
    for await (const chunk of req) body.push(chunk);
    const buf = Buffer.concat(body);
    await writeFile(join(outDir, name), buf);
    console.log(`saved video/${name} (${(buf.length / 1024 / 1024).toFixed(2)} MB)`);
    res.writeHead(200).end();
    return;
  }
  if (req.method === "POST" && url.pathname === "/done") {
    res.writeHead(200).end();
    browser?.kill();
    server.close();
    remux();
    return;
  }
  const path = normalize(join(root, url.pathname));
  if (!path.startsWith(root)) { res.writeHead(403).end(); return; }
  try {
    const data = await readFile(path);
    res.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});

server.listen(0, "127.0.0.1", () => {
  const { port } = server.address();
  const target = `http://127.0.0.1:${port}/tools/capture/capture.html?${query}`;
  console.log(`recording ${target}`);
  browser = spawn(chrome, [
    "--headless=new",
    "--disable-gpu-vsync",
    "--force-device-scale-factor=2",
    "--window-size=1280,720",
    "--no-first-run",
    "--mute-audio",
    `--user-data-dir=${join(tmpdir(), "star-catcher-capture")}`,
    target,
  ], { stdio: "ignore" });
});
