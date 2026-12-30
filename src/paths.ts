/**
 * 跨平台展示路径工具（前后端共用，不引 node:*）：
 * - diskboard 内部展示路径统一用正斜杠 `/`：
 *   Windows 盘符根为 `C:/`、`D:/`，子路径为 `C:/Users/me`；
 *   POSIX / 演示路径根为 `/`，子路径为 `/Users/me`。
 * - 访问 Windows 系统命令（explorer、回收站、FFI）时再转回反斜杠 `C:\...`。
 */

export const isWinPath = (p: string): boolean => /^[A-Za-z]:(?:[\\/]|$)/.test(p);

export const isDriveRoot = (p: string): boolean => /^[A-Za-z]:\/$/.test(p);

export const isRootPath = (p: string): boolean => p === "/" || isDriveRoot(p);

export const isAbsDisplayPath = (p: string): boolean => p.startsWith("/") || /^[A-Za-z]:\//.test(p);

/** 把任意系统路径规范成内部展示路径（如 `d:\AI-PROJECT\a\` → `D:/AI-PROJECT/a`，`c:\` → `C:/`） */
export function toDisplayPath(raw: string): string {
  let p = raw.replaceAll("\\", "/").replace(/\/{2,}/g, "/");
  if (/^[a-z]:(?=\/|$)/.test(p)) p = p[0]!.toUpperCase() + p.slice(1);
  if (/^[A-Za-z]:$/.test(p)) return `${p}/`;
  if (p.length > 1 && !isDriveRoot(p)) p = p.replace(/\/+$/, "");
  return p || "/";
}

/** 把展示路径转成 Windows 原生反斜杠路径（如 `C:/Users/me` → `C:\Users\me`，`C:/` → `C:\`） */
export function toWinPath(displayPath: string): string {
  const norm = toDisplayPath(displayPath);
  return isWinPath(norm) ? norm.replaceAll("/", "\\") : displayPath;
}

/** 在展示路径下拼接一级名字，避免 `C://Users` 或 `//Users` */
export function joinPath(base: string, name: string): string {
  if (!base || base === "/") return `/${name}`;
  return base.endsWith("/") ? `${base}${name}` : `${base}/${name}`;
}

/** 取展示路径的上一级目录：`C:/Users` → `C:/`，`/Users` → `/` */
export function parentOf(path: string): string {
  const p = toDisplayPath(path);
  if (isRootPath(p)) return p;
  const i = p.lastIndexOf("/");
  if (i <= 0) return "/";
  const head = p.slice(0, i);
  return /^[A-Za-z]:$/.test(head) ? `${head}/` : head;
}

/** 取路径最后一级名称；根目录返回自身（`/` 或 `C:/`） */
export function baseName(path: string): string {
  const p = toDisplayPath(path);
  if (isRootPath(p)) return p;
  return p.slice(p.lastIndexOf("/") + 1);
}

/** 路径比较用键：Windows 盘符路径大小写不敏感 */
export function pathKey(path: string): string {
  const p = toDisplayPath(path);
  return isWinPath(p) ? p.toLowerCase() : p;
}
