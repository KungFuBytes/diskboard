import { describe, expect, test } from "bun:test";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { toDisplayPath } from "../src/paths";
import { buildRecycleInfoHeader, openBy, tryFastRecycleWindows } from "../src/server/cleaner";
import { measurePaths, runCommand } from "../src/server/runner";

const IS_WIN = process.platform === "win32";
const baseTmp = () => (IS_WIN ? join(import.meta.dir, "..") : tmpdir());

describe("在 diskboard 里运行命令", () => {
  test("合并输出、返回退出码，在临时目录里运行", async () => {
    const cmd = IS_WIN
      ? 'Write-Output "hi"; [Console]::Error.WriteLine("oops"); (Get-Location).Path; exit 3'
      : "echo hi; echo oops >&2; pwd; exit 3";
    const r = await runCommand(cmd);
    expect(r.exitCode).toBe(3);
    expect(r.timedOut).toBe(false);
    expect(r.output).toContain("hi");
    expect(r.output).toContain("oops");
    expect(r.output).toContain("diskboard-run-");
    expect(r.output).not.toContain(`\n${homedir()}\n`);
  });

  test("超时就将整个进程树停掉", async () => {
    const cmd = IS_WIN ? "Start-Sleep -Seconds 10" : "sleep 10";
    const r = await runCommand(cmd, 400);
    expect(r.timedOut).toBe(true);
    expect(r.exitCode).toBeNull();
  });

  test("量大小：按磁盘块计，不存在的算 0", async () => {
    const dir = mkdtempSync(join(baseTmp(), ".diskboard-measure-"));
    try {
      writeFileSync(join(dir, "a.bin"), Buffer.alloc(2_000_000, 1));
      const sizes = await measurePaths([dir, join(dir, "missing")]);
      expect(sizes.get(dir)!).toBeGreaterThanOrEqual(2_000_000);
      expect(sizes.get(join(dir, "missing"))).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("正在被占用的文件", () => {
  test("openBy 找到打开文件的进程 PID", async () => {
    const dir = mkdtempSync(join(baseTmp(), ".diskboard-open-"));
    const file = join(dir, "app.log");
    writeFileSync(file, "x");
    try {
      expect(openBy(file)).toEqual([]);
      if (IS_WIN) {
        const fd = openSync(file, "r+");
        try {
          expect(openBy(file).join(", ")).toContain(`(${process.pid})`);
        } finally {
          closeSync(fd);
        }
      } else {
        const holder = Bun.spawn(["/bin/zsh", "-c", `exec 3>>'${file}'; sleep 10`]);
        await Bun.sleep(300);
        expect(openBy(file).join()).toContain(`(${holder.pid})`);
        holder.kill();
        await holder.exited;
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Windows O(1) 极速移入回收站", () => {
  test("$I Version 2 二进制头结构与同卷极速重命名移入及测试清理", async () => {
    const hdr = buildRecycleInfoHeader("D:\\Projects\\app\\node_modules", 402030196, 1798538000000);
    expect(hdr.readBigUInt64LE(0)).toBe(2n);
    expect(hdr.readBigUInt64LE(8)).toBe(402030196n);
    expect(hdr.readUInt32LE(24)).toBe("D:\\Projects\\app\\node_modules".length + 1);
    expect(hdr.subarray(28).toString("utf16le")).toBe("D:\\Projects\\app\\node_modules\0");

    if (!IS_WIN) return;
    const dir = mkdtempSync(join(baseTmp(), ".diskboard-fasttrash-"));
    // 模拟超长深层 .pnpm 路径（>260 字符），验证 O(1) 顶层重命名无视内部深层路径限制且极速完成
    const deep = join(
      dir,
      "node_modules",
      ".pnpm",
      "@babel+plugin-proposal-private-property-in-object@7.21.11_@babel+core@7.24.0",
      "node_modules",
      "@babel",
      "plugin-proposal-private-property-in-object",
      "lib",
    );
    mkdirSync(deep, { recursive: true });
    writeFileSync(join(deep, "index.js"), "module.exports = 1;");

    const t0 = performance.now();
    const res = await tryFastRecycleWindows(toDisplayPath(dir), 8192);
    const ms = performance.now() - t0;
    try {
      expect(res.handled).toBe(true);
      if (res.handled) {
        expect(res.result.ok).toBe(true);
        expect(existsSync(dir)).toBe(false);
        expect(ms).toBeLessThan(200);
        if (res.iPath && res.rPath) {
          expect(existsSync(res.iPath)).toBe(true);
          expect(existsSync(join(res.rPath, "node_modules"))).toBe(true);
          const onDiskHdr = readFileSync(res.iPath);
          expect(onDiskHdr.readBigUInt64LE(8)).toBe(8192n);
        }
      }
    } finally {
      if (res.handled && res.iPath) rmSync(res.iPath, { force: true });
      if (res.handled && res.rPath) rmSync(res.rPath, { recursive: true, force: true });
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    }
  });
});
