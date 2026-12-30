/**
 * Windows 打包脚本：
 *   dist/Diskboard.exe                         双击直接运行的无黑窗 Windows 桌面版（内嵌图标、前端资源和内置规则）
 *   dist/diskboard-cli.exe                     保留控制台输出的命令行版
 *   dist/Diskboard-<版本>-windows-<架构>.zip   用于分发的压缩包
 *
 * 用法：bun run build [--arch=x64|arm64]（默认本机架构）
 */
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { arch } from "node:os";
import { join } from "node:path";
import pkg from "../package.json";

const root = join(import.meta.dir, "..");
const dist = join(root, "dist");
const version = pkg.version;
const archArg = process.argv.find((a) => a.startsWith("--arch="))?.slice("--arch=".length);
if (archArg && archArg !== "arm64" && archArg !== "x64") {
  throw new Error(`不支持的架构：${archArg}，只能是 x64 或 arm64`);
}
const cpu = archArg ?? (arch() === "arm64" ? "arm64" : "x64");
const target = cpu === "arm64" ? "bun-windows-arm64" : "bun-windows-x64";

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const iconPath = join(root, "assets", "AppIcon.ico");
if (!existsSync(iconPath)) {
  console.log("未找到 assets/AppIcon.ico，正在自动生成图标…");
  const iconProc = Bun.spawnSync([process.execPath, join(root, "scripts/icon.ts")], { cwd: root, stdout: "inherit", stderr: "inherit" });
  if (iconProc.exitCode !== 0) console.warn("警告：未能生成 AppIcon.ico，将使用默认可执行文件图标");
}

const iconArgs = existsSync(iconPath) ? [`--windows-icon=${iconPath}`] : [];
const winMetaArgs = [
  "--windows-title=Diskboard",
  "--windows-description=Local disk-usage dashboard for Windows",
  `--windows-version=${version}.0`,
  "--windows-copyright=MIT License",
];

function runCompile(args: string[]) {
  const res = Bun.spawnSync([process.execPath, "build", "--compile", "--minify", `--target=${target}`, ...args], {
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (res.exitCode !== 0) throw new Error(`bun build --compile 失败（退出码 ${res.exitCode}）`);
}

// 1. 桌面双击版（隐藏黑色控制台窗口，打开浏览器，在网页侧栏点「退出」关闭）
const guiExe = join(dist, "Diskboard.exe");
console.log(`编译桌面无控制台版 ${target} → Diskboard.exe …`);
runCompile([
  "--windows-hide-console",
  ...iconArgs,
  ...winMetaArgs,
  join(root, "src/server/index.ts"),
  "--outfile",
  guiExe,
]);

// 2. 命令行终端版（保留 stdout/stderr 输出）
const cliExe = join(dist, "diskboard-cli.exe");
console.log(`编译命令行版 ${target} → diskboard-cli.exe …`);
runCompile([
  ...iconArgs,
  ...winMetaArgs,
  join(root, "src/server/index.ts"),
  "--outfile",
  cliExe,
]);

// 3. 分发用 ZIP 压缩包
const zip = join(dist, `Diskboard-${version}-windows-${cpu}.zip`);
if (process.platform === "win32") {
  const ps = Bun.spawnSync(
    [
      "powershell.exe",
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `Compress-Archive -LiteralPath '${guiExe.replaceAll("'", "''")}' -DestinationPath '${zip.replaceAll("'", "''")}' -Force`,
    ],
    { stdout: "inherit", stderr: "inherit" },
  );
  if (ps.exitCode !== 0) throw new Error("生成 ZIP 压缩包失败");
}

const fmtMB = (p: string) => (existsSync(p) ? `${(statSync(p).size / (1024 * 1024)).toFixed(1)} MB` : "未生成");
console.log(`\n打包完成：
  ${guiExe}  (${fmtMB(guiExe)})  ← 双击启动（无黑窗，右键可「以管理员身份运行」）
  ${cliExe}  (${fmtMB(cliExe)})  ← 命令行版
  ${zip}  (${fmtMB(zip)})`);
