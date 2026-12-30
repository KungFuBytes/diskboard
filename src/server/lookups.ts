/**
 * 规则里 resolve 用的查询：给每一项找到命令要用的 ID 和更好认的名字。
 * - pnpmStore：pnpm 存储的版本目录（v3、v10、v11）→ 对应的 pnpm 大版本
 * - nvmVersion：nvm / nvm-windows 装的 Node 版本 → 版本号；当前正在使用或默认的版本不提供卸载命令
 */
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { toDisplayPath } from "../paths";

export type Lookup = (kind: string, path: string) => { id: string; label?: string } | null;

/** pnpm 存储目录名到 pnpm 大版本：v3 是 pnpm 7–9 用的，用 pnpm 9 清；v10、v11 对应同名版本 */
export function pnpmMajor(path: string): string | null {
  const v = path.replaceAll("\\", "/").match(/\/v(\d+)$/)?.[1];
  if (!v) return null;
  return v === "3" ? "9" : Number(v) >= 10 ? v : null;
}

/** nvm 的默认版本（alias/default 可以写 22、v22.1.0 等），判断某个已装版本是不是它 */
export function isNvmDefault(version: string, alias: string | null): boolean {
  const a = alias?.trim().replace(/^v/, "");
  if (!a) return false;
  const v = version.replace(/^v/, "");
  return v === a || v.startsWith(a + ".");
}

const readAlias = (file: string) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** nvm-windows 通过 %NVM_SYMLINK%（默认 C:\Program Files\nodejs）符号链接指向当前激活的 Node 目录 */
function activeWinNvmPath(): string | null {
  if (process.platform !== "win32") return null;
  const link = process.env.NVM_SYMLINK ?? "C:\\Program Files\\nodejs";
  try {
    return toDisplayPath(realpathSync(link)).toLowerCase();
  } catch {
    return null;
  }
}

export const systemLookup: Lookup = (kind, path) => {
  const norm = path.replaceAll("\\", "/");
  if (kind === "nvmVersion") {
    const version = norm.slice(norm.lastIndexOf("/") + 1);
    if (!/^v?\d+\.\d+/.test(version)) return null;
    // nvm-windows 当前激活版本不允许直接卸载
    const active = activeWinNvmPath();
    if (active && active === norm.toLowerCase()) return null;
    // POSIX nvm 默认版本检查
    if (norm.includes("/versions/node/")) {
      const nvmDir = norm.replace(/\/versions\/node\/[^/]+$/, "") || join(homedir(), ".nvm");
      if (isNvmDefault(version, readAlias(join(nvmDir, "alias/default")))) return null;
      return { id: version };
    }
    return { id: version.replace(/^v/, ""), label: `Node.js ${version.replace(/^v/, "v")}` };
  }
  if (kind === "pnpmStore") {
    const major = pnpmMajor(norm);
    return major ? { id: major, label: `pnpm ${major === "9" ? "7–9" : major}` } : null;
  }
  return null;
};
