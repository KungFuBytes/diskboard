/**
 * 无头 Chromium（Chrome / Edge）加 DevTools 协议的最小封装，给截图、图标和界面测试脚本用。
 * Windows 下自动查找 Google Chrome 或系统内置的 Microsoft Edge；也可用 CHROME 环境变量指定。
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type Send = (method: string, params?: object) => Promise<any>;
/** 监听 DevTools 事件，例如 Runtime.exceptionThrown */
export type On = (method: string, cb: (params: any) => void) => void;

function findChromium(): string {
  const candidates = [
    process.env.CHROME,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Google\\Chrome\\Application\\chrome.exe") : "",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean) as string[];
  const hit = candidates.find((p) => existsSync(p));
  if (!hit) throw new Error(`找不到 Chrome 或 Edge，请用 CHROME 环境变量指定可执行文件路径`);
  return hit;
}

export async function withChrome<T>(fn: (send: Send, on: On) => Promise<T>): Promise<T> {
  const bin = findChromium();
  const work = mkdtempSync(join(tmpdir(), "diskboard-chrome-"));
  const port = 9300 + (process.pid % 500);
  const chrome = Bun.spawn(
    [
      bin,
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${work}`,
      "about:blank",
    ],
    { stderr: "ignore", stdout: "ignore" },
  );
  let ws: WebSocket | undefined;
  try {
    let page: any;
    for (let i = 0; i < 40 && !page; i++) {
      await Bun.sleep(250);
      page = await fetch(`http://127.0.0.1:${port}/json`)
        .then((r) => r.json())
        .then((ts: any[]) => ts.find((t) => t.type === "page"))
        .catch(() => undefined);
    }
    if (!page) throw new Error("Chromium 没有启动");
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    ws = socket;
    await new Promise((r) => (socket.onopen = r));
    let seq = 0;
    const waiting = new Map<number, (v: any) => void>();
    const listeners = new Map<string, ((p: any) => void)[]>();
    socket.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id == null) {
        for (const cb of listeners.get(m.method) ?? []) cb(m.params);
        return;
      }
      waiting.get(m.id)?.(m.result);
      waiting.delete(m.id);
    };
    const on: On = (method, cb) => listeners.set(method, [...(listeners.get(method) ?? []), cb]);
    const send: Send = (method, params = {}) =>
      new Promise((r) => {
        waiting.set(++seq, r);
        socket.send(JSON.stringify({ id: seq, method, params }));
      });
    return await fn(send, on);
  } finally {
    ws?.close();
    chrome.kill();
    await chrome.exited;
    for (let i = 0; i < 5; i++) {
      try {
        rmSync(work, { recursive: true, force: true });
        break;
      } catch {
        await Bun.sleep(150);
      }
    }
  }
}
