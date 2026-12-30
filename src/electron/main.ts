/**
 * Diskboard Windows 独立桌面客户端主进程（Electron Main Process）：
 * - 直接在 Electron 主进程内运行扫描引擎与 SQLite 存储，零外部浏览器依赖、零额外子服务进程
 * - 使用 Electron 原生 shell.trashItem 移入回收站、shell.showItemInFolder 在资源管理器定位
 * - 单实例锁：重复双击图标时直接唤醒并聚焦已有桌面窗口
 * - 关闭窗口（右上角 × 或侧栏「退出」）自动取消扫描、关闭数据库并退出进程
 */
import { app, BrowserWindow, ipcMain, Menu, nativeTheme, shell } from "electron";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { createDiskboardApp, defaultDataDir, type DiskboardApp } from "../server/app";
import { setDesktopShell } from "../server/cleaner";
import { logToFile } from "../server/instance";

app.setAppUserModelId("io.github.kungfubytes.diskboard");

const demo = process.argv.includes("--demo") || !!process.env.DISKBOARD_DEMO;
const gotLock = demo ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let mainWindow: BrowserWindow | null = null;
let httpServer: Server | null = null;
let diskboard: DiskboardApp | null = null;
let cleanedUp = false;

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
};

function cleanup() {
  if (cleanedUp) return;
  cleanedUp = true;
  try {
    httpServer?.close();
  } catch {}
  try {
    diskboard?.close();
  } catch {}
}

async function toWebRequest(req: IncomingMessage, port: number): Promise<Request> {
  const url = `http://127.0.0.1:${port}${req.url || "/"}`;
  const method = (req.method || "GET").toUpperCase();
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((item) => headers.append(k, item));
    else if (v != null) headers.set(k, v);
  }
  if (method === "GET" || method === "HEAD") {
    return new Request(url, { method, headers });
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
  return new Request(url, { method, headers, body });
}

async function sendWebResponse(webRes: Response, res: ServerResponse) {
  const headers: Record<string, string> = {};
  webRes.headers.forEach((v, k) => {
    headers[k] = v;
  });
  const buf = Buffer.from(await webRes.arrayBuffer());
  res.writeHead(webRes.status, headers);
  res.end(buf);
}

function serveStatic(webDir: string, pathname: string, res: ServerResponse) {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const safePath = normalize(join(webDir, rel));
  if (!safePath.startsWith(webDir) || !existsSync(safePath)) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }
  const mime = MIME_TYPES[extname(safePath).toLowerCase()] ?? "application/octet-stream";
  res.writeHead(200, { "content-type": mime, "cache-control": "no-store" });
  res.end(readFileSync(safePath));
}

function resolveRuntimeDir(): string {
  const appPath = app.getAppPath();
  for (const cand of [join(appPath, "build", "electron"), appPath, dirname(appPath)]) {
    if (existsSync(join(cand, "web", "index.html"))) return cand;
  }
  return appPath;
}

async function startEmbeddedServer(): Promise<{ port: number; token: string; runtimeDir: string }> {
  const runtimeDir = resolveRuntimeDir();
  const dataDir = defaultDataDir();
  if (app.isPackaged && !demo) {
    logToFile(join(dataDir, "diskboard.log"));
  }

  setDesktopShell({
    trashItem: (fullWinPath) => shell.trashItem(fullWinPath),
    showItemInFolder: (fullWinPath) => shell.showItemInFolder(fullWinPath),
  });

  diskboard = createDiskboardApp({
    demo,
    onShutdownRequest: () => app.quit(),
  });

  const webDir = normalize(join(runtimeDir, "web"));
  let boundPort = 0;

  httpServer = createServer(async (req, res) => {
    try {
      const parsed = new URL(req.url || "/", `http://127.0.0.1:${boundPort}`);
      if (parsed.pathname === "/api/run") {
        req.socket.setTimeout(0);
        res.setTimeout(0);
      }
      if (parsed.pathname.startsWith("/api/")) {
        const webReq = await toWebRequest(req, boundPort);
        const apiRes = await diskboard!.handleApi(webReq);
        if (apiRes) {
          await sendWebResponse(apiRes, res);
          return;
        }
      }
      serveStatic(webDir, parsed.pathname, res);
    } catch (e) {
      console.error("请求处理异常", e);
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "internal" }));
      }
    }
  });

  boundPort = await new Promise<number>((resolve, reject) => {
    httpServer!.once("error", reject);
    httpServer!.listen(0, "127.0.0.1", () => {
      const addr = httpServer!.address();
      if (!addr || typeof addr === "string") reject(new Error("无法绑定本地回环端口"));
      else resolve(addr.port);
    });
  });

  diskboard.setPort(boundPort);
  return { port: boundPort, token: diskboard.token, runtimeDir };
}

async function createMainWindow(port: number, token: string, runtimeDir: string) {
  Menu.setApplicationMenu(null);

  const iconCandidate = join(runtimeDir, "AppIcon.ico");
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 960,
    minHeight: 620,
    title: "Diskboard",
    icon: existsSync(iconCandidate) ? iconCandidate : undefined,
    autoHideMenuBar: true,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#120f1a" : "#ece8fb",
    webPreferences: {
      preload: join(runtimeDir, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
    mainWindow?.focus();
  });

  mainWindow.webContents.on("did-finish-load", () => {
    const shotPath = process.env.DISKBOARD_VERIFY_SCREENSHOT;
    if (shotPath && mainWindow) {
      setTimeout(async () => {
        try {
          const img = await mainWindow!.webContents.capturePage();
          const { writeFileSync } = require("node:fs") as typeof import("node:fs");
          writeFileSync(shotPath, img.toPNG());
        } finally {
          app.quit();
        }
      }, 2500);
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(`http://127.0.0.1:${port}/?token=${token}`);
}

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

ipcMain.handle("diskboard:quit", () => {
  app.quit();
});

app.whenReady().then(async () => {
  const { port, token, runtimeDir } = await startEmbeddedServer();
  await createMainWindow(port, token, runtimeDir);
});

app.on("window-all-closed", () => {
  cleanup();
  app.quit();
});

app.on("before-quit", () => {
  cleanup();
});
