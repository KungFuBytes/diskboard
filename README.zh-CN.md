<p align="center"><img src="assets/icon.svg" width="128" alt="diskboard logo" /></p>

# diskboard（Windows 桌面版）

Windows 10 / 11 独立桌面磁盘空间看板（基于 Electron）：看清 `C:`、`D:` 等各个磁盘的空间去向，安全清理不需要的缓存与残留。

[English README](README.md)

## 功能特点

- **独立原生桌面窗口**：基于 Electron 桌面客户端，独立任务栏图标、无浏览器地址栏/菜单栏，重复双击自动唤醒已有窗口，关闭窗口即自动退出服务。
- **多盘符真实空间统计**：侧栏一键切换 `C:`、`D:` 等各个磁盘卷；按 NTFS 真实簇分配大小统计（自动对硬链接去重、跳过符号链接与 NTFS 目录联接防死循环，准确识别稀疏文件与 OneDrive 云端占位文件）。
- **专为 Windows 定制的清理建议**：内置规则覆盖 `%TEMP%` 与 `C:\Windows\Temp`、Windows Update 下载缓存、崩溃转储（CrashDumps / WER）、DirectX / NVIDIA / AMD 着色器缓存、Docker WSL2 虚拟磁盘、各类包管理器缓存（`npm`、`pnpm`、`bun`、`yarn`、`pip`、`uv`、`NuGet`、`Cargo`、`Gradle`、`Maven`、`Go`、`Conda`、`Scoop`）、Playwright 浏览器内核、任意盘符上闲置的 `node_modules` / Rust `target` / Python `.venv`、AI 编程工具留下的 `git worktree`、微信 / QQ / 企业微信存储目录、超大日志文件以及下载目录里的旧安装包（`.exe` / `.msi` / `.iso` 等）。
- **跨时间历史对比**：每个磁盘的每次扫描都独立保存在本地 SQLite 快照中，随时对比两次扫描之间哪些目录在悄悄变大。
- **中英文双语界面**：默认跟随系统语言，侧栏底部随时一键切换。

## 安全机制

- **绝不永久删除**：所有清理项目统一调用 Electron 原生 Win32 `shell.trashItem` 移入 **Windows 回收站**，清空回收站前随时可「还原」；移动前通过 Windows Restart Manager（`rstrtmgr.dll`）检测文件占用进程，并支持一键「在资源管理器中显示」。
- **关键目录硬性保护**：磁盘根目录、`C:\Windows`、`C:\Program Files`、`C:\ProgramData`、`AppData` 以及桌面/文档/下载等系统标准目录本身禁止整体移走。
- **纯本地运行**：扫描与 SQLite 存储直接在桌面客户端主进程内完成，不联网、不收集任何数据。

## 运行与打包

### 方式一：直接运行已打包的 Windows 桌面客户端

- **免安装绿色版**：双击运行 `dist\win-unpacked\Diskboard.exe`（如需扫描受保护系统目录，可右键选择 **「以管理员身份运行」**）。
- **标准安装包**：运行 `dist\Diskboard-Setup-1.4.0.exe` 安装到系统并自动生成桌面与开始菜单快捷方式。

### 方式二：从源码运行与打包

```powershell
cd diskboard
pnpm install          # 安装依赖
pnpm run start        # 直接打开 Electron 独立桌面客户端窗口
pnpm run demo         # 打开演示模式桌面窗口（虚构 C: / D: 数据，不扫描真实磁盘）
pnpm run test         # 运行全部单元测试
pnpm run build        # 打包生成 dist\win-unpacked\Diskboard.exe 与 Diskboard-Setup-1.4.0.exe 安装包
```

## 自定义规则

在 `%LOCALAPPDATA%\diskboard\rules.yaml`（默认 `C:\Users\<用户名>\AppData\Local\diskboard\rules.yaml`）中可新增、覆盖或关闭内置规则，字段格式详见 [`default-rules.yaml`](src/server/default-rules.yaml) 顶部注释。

## 许可证

[MIT](LICENSE)
