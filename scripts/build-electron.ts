/**
 * Electron Windows 独立桌面客户端构建与启动脚本：
 *   bun scripts/build-electron.ts             仅编译前后端到 build/electron/
 *   bun scripts/build-electron.ts --run       编译后直接启动 Electron 桌面窗口（加 --demo 为演示模式）
 *   bun scripts/build-electron.ts --package   调用 electron-builder 打包成 Windows 桌面客户端与安装包（dist/）
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const outDir = join(root, "build", "electron");
const distDir = join(root, "dist");

const wantRun = process.argv.includes("--run");
const wantPackage = process.argv.includes("--package");
const wantDemo = process.argv.includes("--demo");

// 1. 确保图标已生成
const iconPath = join(root, "assets", "AppIcon.ico");
if (!existsSync(iconPath)) {
  console.log("正在生成 assets/AppIcon.ico …");
  const r = Bun.spawnSync([process.execPath, join(root, "scripts/icon.ts")], { cwd: root, stdout: "inherit", stderr: "inherit" });
  if (r.exitCode !== 0) throw new Error("生成 AppIcon.ico 失败");
}

// 2. 清空并构建前端 + Electron 主进程 + preload
rmSync(outDir, { recursive: true, force: true });
mkdirSync(join(outDir, "web"), { recursive: true });

const t0 = Date.now();
const webBuild = await Bun.build({
  entrypoints: [join(root, "src/web/index.html")],
  outdir: join(outDir, "web"),
  target: "browser",
  minify: true,
});
if (!webBuild.success) {
  console.error(webBuild.logs);
  process.exit(1);
}

const mainBuild = await Bun.build({
  entrypoints: [join(root, "src/electron/main.ts")],
  outdir: outDir,
  naming: "main.cjs",
  target: "node",
  format: "cjs",
  minify: true,
  external: ["electron", "node:sqlite", "bun:sqlite", "bun:ffi"],
});
if (!mainBuild.success) {
  console.error(mainBuild.logs);
  process.exit(1);
}

const preloadBuild = await Bun.build({
  entrypoints: [join(root, "src/electron/preload.ts")],
  outdir: outDir,
  naming: "preload.cjs",
  target: "node",
  format: "cjs",
  minify: true,
  external: ["electron"],
});
if (!preloadBuild.success) {
  console.error(preloadBuild.logs);
  process.exit(1);
}

cpSync(iconPath, join(outDir, "AppIcon.ico"));
console.log(`Electron 资源编译完成（${Date.now() - t0}ms）→ ${outDir}`);

function findElectronExe(): string {
  const direct = join(root, "node_modules", "electron", "dist", "electron.exe");
  if (existsSync(direct)) return direct;
  const pnpmDir = join(root, "node_modules", ".pnpm");
  if (existsSync(pnpmDir)) {
    for (const entry of readdirSync(pnpmDir)) {
      if (entry.startsWith("electron@")) {
        const cand = join(pnpmDir, entry, "node_modules", "electron", "dist", "electron.exe");
        if (existsSync(cand)) return cand;
      }
    }
  }
  throw new Error("未找到 electron.exe，请先运行 node node_modules/electron/install.js");
}

if (wantRun) {
  const electronExe = findElectronExe();
  const args = [root, ...(wantDemo ? ["--demo"] : [])];
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  console.log(`启动 Electron 桌面窗口：${electronExe}`);
  const child = spawn(electronExe, args, { cwd: root, detached: true, stdio: "ignore", env });
  child.unref();
  process.exit(0);
}

if (wantPackage) {
  rmSync(distDir, { recursive: true, force: true });
  const cliJs = join(root, "node_modules", "electron-builder", "cli.js");
  if (!existsSync(cliJs)) throw new Error("未找到 electron-builder/cli.js");
  console.log("正在使用 electron-builder 打包 Windows 独立桌面客户端…");
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CSC_IDENTITY_AUTO_DISCOVERY: "false",
    ELECTRON_MIRROR: process.env.ELECTRON_MIRROR || "https://npmmirror.com/mirrors/electron/",
  };
  delete env.ELECTRON_RUN_AS_NODE;

  const r = spawnSync("node", [cliJs, "--win", "--x64"], {
    cwd: root,
    stdio: "inherit",
    env,
  });
  if (r.status !== 0) process.exit(r.status ?? 1);

  const unpackedExe = join(distDir, "win-unpacked", "Diskboard.exe");
  console.log("\nWindows Electron 桌面客户端打包完成：");
  if (existsSync(unpackedExe)) {
    console.log(`  免安装绿色桌面程序：${unpackedExe}`);
  }
  for (const f of readdirSync(distDir)) {
    if (f.endsWith(".exe")) {
      const full = join(distDir, f);
      console.log(`  Windows 安装程序：  ${full} (${(statSync(full).size / (1024 * 1024)).toFixed(1)} MB)`);
    }
  }
}
