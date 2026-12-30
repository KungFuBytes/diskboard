/** 卷信息：容量、已用、可用，以及 Windows 多盘符枚举 */
import { existsSync, statfsSync } from "node:fs";
import { resolve } from "node:path";
import { isWinPath, toDisplayPath, toWinPath } from "../paths";

export interface VolumeInfo {
  /** 磁盘卷总容量（字节） */
  total: number;
  /** 本卷已用（字节） */
  used: number;
  /** 剩余可用（字节） */
  free: number;
  /** 兼容快照字段（Windows 下恒为 0） */
  localSnapshots: number;
}

export interface DriveInfo {
  /** 展示根路径，如 `C:/`、`D:/` */
  displayRoot: string;
  /** 文件系统扫描路径，如 `C:\`、`D:\` */
  scanRoot: string;
  total: number;
  used: number;
  free: number;
}

const IS_WIN = process.platform === "win32";

/** 默认扫描根：Windows 默认系统盘（通常 C:/），支持 DISKBOARD_SCAN_ROOT 覆盖 */
export function defaultScanRoot(): { scanRoot: string; displayRoot: string } {
  const custom = process.env.DISKBOARD_SCAN_ROOT;
  if (custom) {
    const disp = toDisplayPath(resolve(custom));
    return { scanRoot: IS_WIN && isWinPath(disp) ? toWinPath(disp) : disp, displayRoot: disp };
  }
  if (IS_WIN) {
    const sysDrive = toDisplayPath(`${process.env.SystemDrive || "C:"}/`);
    return { scanRoot: toWinPath(sysDrive), displayRoot: sysDrive };
  }
  const data = "/System/Volumes/Data";
  return existsSync(data) ? { scanRoot: data, displayRoot: "/" } : { scanRoot: "/", displayRoot: "/" };
}

export function volumeInfo(path: string): VolumeInfo {
  try {
    const target = IS_WIN && isWinPath(path) ? toWinPath(path) : path;
    const s = statfsSync(target);
    const total = s.blocks * s.bsize;
    const free = s.bavail * s.bsize;
    const used = Math.max(0, total - s.bfree * s.bsize);
    return { total, used, free, localSnapshots: 0 };
  } catch {
    return { total: 0, used: 0, free: 0, localSnapshots: 0 };
  }
}

/** 列出本机所有可用盘符（Windows 枚举 A:..Z:，耗时 <1ms，无需派生子进程） */
export function listDrives(): DriveInfo[] {
  if (!IS_WIN) {
    const def = defaultScanRoot();
    const v = volumeInfo(def.scanRoot);
    return [{ displayRoot: def.displayRoot, scanRoot: def.scanRoot, total: v.total, used: v.used, free: v.free }];
  }
  const out: DriveInfo[] = [];
  for (let code = 65; code <= 90; code++) {
    const letter = String.fromCharCode(code);
    const scanRoot = `${letter}:\\`;
    try {
      const s = statfsSync(scanRoot);
      const total = s.blocks * s.bsize;
      if (total <= 0) continue;
      const free = s.bavail * s.bsize;
      const used = Math.max(0, total - s.bfree * s.bsize);
      out.push({ displayRoot: `${letter}:/`, scanRoot, total, used, free });
    } catch {
      // 该盘符未挂载或未就绪
    }
  }
  return out;
}
