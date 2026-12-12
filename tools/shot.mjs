#!/usr/bin/env node
// 开发用截图探针：起一个 headless Chrome，按 "名字=url" 逐张截全页图，
// 顺便报出 scrollWidth/innerWidth（必须相等，否则有横向溢出）与运行时异常。
//
//   node tools/shot.mjs "a=http://127.0.0.1:8777/preview.html?noes=1&tab=overview"
//   MOBILE=1 node tools/shot.mjs "b=...&theme=dark"     # 390×844，iPhone 视口
//
// 只依赖 Node 内置的 fetch / WebSocket 与一台本机 Chrome，不进页面运行时。
// preview.html 的 EventSource 会让 headless 永远等不到网络静默，所以 URL 必须带 ?noes=1。
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CANDIDATES = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  os.homedir() + "/AppData/Local/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

const chrome = CANDIDATES.find(p => fs.existsSync(p));
if (!chrome) {
  console.error("没找到 Chrome。装一个，或者把路径加进 CHROME 环境变量：");
  console.error("  CHROME=/path/to/chrome node tools/shot.mjs ...");
  process.exit(1);
}

const args = process.argv.slice(2);
if (!args.length) {
  console.error("用法: node tools/shot.mjs \"名字=url\" [更多...]");
  process.exit(1);
}

const mobile = process.env.MOBILE === "1";
const port = 9333 + Math.floor(Math.random() * 400);
const profile = path.join(os.tmpdir(), "ahw-shot-" + process.pid);
const proc = spawn(process.env.CHROME || chrome, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars",
  "--remote-debugging-port=" + port, "--user-data-dir=" + profile, "about:blank",
], { stdio: "ignore" });

const sleep = ms => new Promise(r => setTimeout(r, ms));
await sleep(2000);

const list = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
const ws = new WebSocket(list.find(t => t.type === "page").webSocketDebuggerUrl);
let id = 0;
const waiters = new Map();
const errors = [];
ws.addEventListener("message", ev => {
  const m = JSON.parse(ev.data);
  if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m.result || m.error); waiters.delete(m.id); }
  if (m.method === "Runtime.exceptionThrown") {
    errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  }
});
const send = (method, params = {}) => new Promise(res => {
  const i = ++id;
  waiters.set(i, res);
  ws.send(JSON.stringify({ id: i, method, params }));
});
await new Promise(r => ws.addEventListener("open", r));
await send("Runtime.enable");
await send("Page.enable");

if (mobile) {
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
}

for (const a of args) {
  const i = a.indexOf("=");
  const name = a.slice(0, i), url = a.slice(i + 1);
  errors.length = 0;
  await send("Page.navigate", { url });
  await sleep(2600);
  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  if (!shot || !shot.data) { console.log(name, "-> 截图失败", errors.join(" | ")); continue; }
  fs.writeFileSync(name + ".png", Buffer.from(shot.data, "base64"));
  const sw = await send("Runtime.evaluate", {
    expression: "(document.querySelector('main')||document.body).scrollWidth+'/'+innerWidth+' h='+document.body.scrollHeight",
    returnByValue: true,
  });
  console.log(name, "->", sw.result.value, errors.length ? "ERR " + errors.join(" | ") : "ok");
}

ws.close();
proc.kill();
// Chrome 退出前会一直锁着 profile 目录，删不掉也无所谓，留给系统清理
try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch {}
process.exit(0);