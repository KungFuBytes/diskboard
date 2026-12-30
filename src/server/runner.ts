/**
 * 在 diskboard 里运行清理命令，并在前后量一遍大小，算出实际腾出了多少。
 * 使用 node:child_process，同时兼容 Electron 主进程与 Bun 运行时。
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isWinPath, toWinPath } from "../paths";
import { allocatedBytes } from "./scanner";

const OUTPUT_LIMIT = 16_000;
export const COMMAND_TIMEOUT = 15 * 60_000;
const IS_WIN = process.platform === "win32";

export interface CommandRun {
  exitCode: number | null;
  timedOut: boolean;
  output: string;
  ms: number;
}

export async function runCommand(command: string, timeoutMs = COMMAND_TIMEOUT): Promise<CommandRun> {
  const cwd = mkdtempSync(join(tmpdir(), "diskboard-run-"));
  const t0 = Date.now();
  try {
    const [bin, ...args] = IS_WIN
      ? [
          "powershell.exe",
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${command}; if ($LASTEXITCODE) { exit $LASTEXITCODE } elseif (-not $?) { exit 1 }`,
        ]
      : ["/bin/zsh", "-lic", command];

    const res = await new Promise<{ exitCode: number | null; timedOut: boolean; out: string; err: string }>((resolve) => {
      const child = spawn(bin!, args, {
        cwd,
        windowsHide: true,
        env: { ...process.env, CI: "1", HOMEBREW_NO_AUTO_UPDATE: "1", NO_COLOR: "1", TERM: "dumb" },
      });
      child.stdin.end();
      let out = "";
      let err = "";
      let timedOut = false;
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (c) => (out += c));
      child.stderr.on("data", (c) => (err += c));
      const timer = setTimeout(() => {
        timedOut = true;
        if (child.pid) killTree(child.pid);
      }, timeoutMs);
      (child as unknown as NodeJS.EventEmitter).on("error", (e: Error) => {
        clearTimeout(timer);
        resolve({ exitCode: 1, timedOut, out, err: err + "\n" + e.message });
      });
      (child as unknown as NodeJS.EventEmitter).on("close", (code: number | null) => {
        clearTimeout(timer);
        resolve({ exitCode: timedOut ? null : code, timedOut, out, err });
      });
    });

    const output = cleanOutput(`${res.out}${res.err ? (res.out ? "\n" : "") + res.err : ""}`);
    return { exitCode: res.exitCode, timedOut: res.timedOut, output, ms: Date.now() - t0 };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function killTree(pid: number) {
  if (IS_WIN) {
    spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    return;
  }
  const kids = spawnSync("/usr/bin/pgrep", ["-P", String(pid)], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
  for (const k of kids) killTree(Number(k));
  try {
    process.kill(pid, "SIGKILL");
  } catch {}
}

function cleanOutput(s: string): string {
  const text = s
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => !/^zsh: (can't set tty pgrp|no job control)/.test(l))
    .join("\n")
    .trim();
  return text.length > OUTPUT_LIMIT ? "…\n" + text.slice(-OUTPUT_LIMIT) : text;
}

async function measureOne(fsPath: string): Promise<number> {
  const seen = new Set<string>();
  const walk = async (p: string): Promise<number> => {
    const st = await lstat(p).catch(() => null);
    if (!st) return 0;
    if (st.isSymbolicLink()) return allocatedBytes(st, false);
    if (!st.isDirectory()) {
      if (st.nlink > 1 && st.ino > 0) {
        const key = `${st.dev}:${st.ino}`;
        if (seen.has(key)) return 0;
        seen.add(key);
      }
      return allocatedBytes(st, false);
    }
    let total = allocatedBytes(st, true);
    const entries = await readdir(p, { withFileTypes: true }).catch(() => []);
    const sizes = await Promise.all(entries.map((e) => walk(join(p, e.name))));
    for (const n of sizes) total += n;
    return total;
  };
  return walk(fsPath);
}

export async function measurePaths(paths: string[]): Promise<Map<string, number>> {
  const sizes = new Map<string, number>(paths.map((p) => [p, 0]));
  await Promise.all(
    paths.map(async (p) => {
      const fsPath = IS_WIN && isWinPath(p) ? toWinPath(p) : p;
      if (!existsSync(fsPath)) return;
      sizes.set(p, await measureOne(fsPath));
    }),
  );
  return sizes;
}
