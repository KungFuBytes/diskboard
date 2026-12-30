/**
 * diskboard 独立命令行 / Web 入口（Bun.serve）。
 * Electron 独立桌面客户端入口见 src/electron/main.ts。
 */
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pkg from "../../package.json";
import index from "../web/index.html";
import { createDiskboardApp, defaultDataDir } from "./app";
import { clearInstance, findRunning, inAppBundle, logToFile, urlOf, writeInstance } from "./instance";

const IS_WIN = process.platform === "win32";
const dev = process.argv.includes("--dev");
const demo = process.argv.includes("--demo") || !!process.env.DISKBOARD_DEMO;
const dataDir = demo ? join(tmpdir(), "diskboard-demo") : defaultDataDir();

const openBrowser = (url: string) => {
  if (process.env.DISKBOARD_NO_OPEN) return;
  if (IS_WIN) {
    spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], { stdio: "ignore", detached: true }).unref();
  } else {
    spawn("open", [url], { stdio: "ignore", detached: true }).unref();
  }
};

mkdirSync(dataDir, { recursive: true });
if (inAppBundle()) logToFile(join(dataDir, "diskboard.log"));

const running = await findRunning(dataDir);
if (running) {
  console.log(`diskboard 已在运行（pid ${running.pid}），打开已有实例`);
  openBrowser(urlOf(running));
  process.exit(0);
}

let server: ReturnType<typeof Bun.serve>;

function shutdown() {
  app.close();
  clearInstance(dataDir);
  server?.stop(true);
  process.exit(0);
}

const app = createDiskboardApp({ demo, dataDir, onShutdownRequest: shutdown });

server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.DISKBOARD_PORT ?? 0),
  development: dev ? { hmr: true, console: true } : false,
  routes: {
    "/": index,
  },
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (url.pathname === "/api/run") srv.timeout(req, 0);
    const res = await app.handleApi(req);
    return res ?? new Response("Not found", { status: 404 });
  },
});

const port = server.port!;
app.setPort(port);
writeInstance(dataDir, { pid: process.pid, port, token: app.token });

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

const url = urlOf({ port, token: app.token });
console.log(`diskboard ${pkg.version} 已启动：${url}`);
console.log(demo ? "演示模式：数据是虚构的，不会扫描或移动任何文件" : `数据目录：${dataDir}`);
openBrowser(url);
