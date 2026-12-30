<p align="center"><img src="assets/icon.svg" width="128" alt="diskboard logo" /></p>

# diskboard (Windows Desktop Edition)

A standalone Electron desktop disk-usage dashboard for Windows 10 / 11. See where your space went across `C:`, `D:`, and other drives, and safely clean what you don't need.

[中文说明](README.zh-CN.md)

## Features

- **Native Windows Desktop Client.** Runs in its own standalone Electron desktop window (no external browser tabs or address bar, custom taskbar icon, single-instance window focus, close-to-quit).
- **Multi-drive NTFS disk usage.** Switch seamlessly between `C:`, `D:`, and other mounted drives. Measures real on-disk cluster allocation (handling sparse files, hard links, NTFS junctions, and OneDrive cloud placeholders accurately).
- **Windows-tailored cleanup suggestions.** Built-in rules detect `%TEMP%` & `C:\Windows\Temp`, Windows Update download cache, crash dumps, DirectX/NVIDIA/AMD shader caches, Docker WSL2 virtual disks, package caches (`npm`, `pnpm`, `bun`, `yarn`, `pip`, `uv`, `NuGet`, `Cargo`, `Gradle`, `Maven`, `Go`, `Conda`, `Scoop`), Playwright browsers, stale `node_modules` / Rust `target` / Python `.venv` across any drive, git worktrees left by AI coding tools, WeChat / QQ chat storage, huge log files, and old installers.
- **Compare over time.** Every scan is saved per drive in local SQLite snapshots, so you can see which folders grew between any two scans.
- **English and Chinese.** Switch languages anytime at the bottom of the sidebar.

## Safety

- **Never deletes permanently.** Items are sent to the **Windows Recycle Bin** via Electron's native `shell.trashItem`, so you can restore them anytime. Locked/open files are detected beforehand via the Windows Restart Manager (`rstrtmgr.dll`).
- **Protected folders are off-limits.** Drive roots, `C:\Windows`, `C:\Program Files`, `C:\ProgramData`, `AppData`, and standard user profile folders cannot be trashed as a whole.
- **100% Local.** Runs entirely on your machine, never goes online, and collects zero telemetry.

## Run & Build on Windows

### Option 1: Packaged Desktop Client

- **Unpacked Desktop App**: Run `dist\win-unpacked\Diskboard.exe` directly (right-click → **Run as administrator** to scan protected system folders).
- **Windows Installer**: Run `dist\Diskboard-Setup-1.4.0.exe` to install Diskboard with Desktop & Start Menu shortcuts.

### Option 2: From Source

```powershell
cd diskboard
pnpm install          # install dependencies
pnpm run start        # launch Electron desktop window directly
pnpm run demo         # launch Electron desktop window with demo C: & D: data
pnpm run test         # run unit test suite
pnpm run build        # package dist\win-unpacked\Diskboard.exe & Diskboard-Setup-1.4.0.exe
```

## Custom Rules

Add, override, or disable rules in `%LOCALAPPDATA%\diskboard\rules.yaml`. All fields are documented at the top of [`default-rules.yaml`](src/server/default-rules.yaml).

## License

[MIT](LICENSE)
