/**
 * 快照对比：两次快照的目录 id 互不相关，按路径（逐层按名字）对齐。
 *
 * - diffChildren：某个目录下各子目录的新旧大小，用于逐层下钻
 * - hotspots：从根开始只沿着变化量 ≥ 阈值的目录往下走，报告最深一层的显著变化，
 *   新增或消失的目录整体报告、不再往下展开
 */
import { baseName, isRootPath, isWinPath, joinPath } from "../paths";
import type { DirRow } from "./store";

export interface DiffSource {
  meta: { rootId: number | null; displayRoot: string };
  dir(id: number): DirRow | null;
  children(id: number, limit?: number): DirRow[];
  findByPath(path: string): DirRow | null;
}

export type DiffStatus = "added" | "removed" | "changed";

export interface DiffRow {
  name: string;
  path: string;
  oldSize: number;
  newSize: number;
  delta: number;
  oldFiles: number;
  newFiles: number;
  status: DiffStatus;
  /** 两边任一侧还有子目录，可以继续下钻 */
  hasChildren: boolean;
}

const ALL = 1_000_000;

function row(name: string, path: string, a: DirRow | null, b: DirRow | null): DiffRow {
  const oldSize = a?.size ?? 0;
  const newSize = b?.size ?? 0;
  return {
    name,
    path,
    oldSize,
    newSize,
    delta: newSize - oldSize,
    oldFiles: a?.files ?? 0,
    newFiles: b?.files ?? 0,
    status: !a ? "added" : !b ? "removed" : "changed",
    hasChildren: (a?.dirs ?? 0) > 0 || (b?.dirs ?? 0) > 0,
  };
}

/** 按名字对齐两边的子目录（Windows 盘符下按不区分大小写归并，名字优先取新快照的） */
function pairChildren(oldSrc: DiffSource, newSrc: DiffSource, a: DirRow | null, b: DirRow | null) {
  const ci = isWinPath(newSrc.meta.displayRoot);
  const keyOf = (s: string) => (ci ? s.toLowerCase() : s);
  const olds = new Map((a ? oldSrc.children(a.id, ALL) : []).map((d) => [keyOf(d.name), d]));
  const news = new Map((b ? newSrc.children(b.id, ALL) : []).map((d) => [keyOf(d.name), d]));
  const keys = new Set([...olds.keys(), ...news.keys()]);
  return [...keys].map((k) => {
    const oa = olds.get(k) ?? null;
    const nb = news.get(k) ?? null;
    return { name: nb?.name ?? oa!.name, a: oa, b: nb };
  });
}

export function diffChildren(oldSrc: DiffSource, newSrc: DiffSource, path: string): { node: DiffRow; children: DiffRow[] } | null {
  const rootPath = newSrc.meta.displayRoot || "/";
  const target = !path || path === "/" ? rootPath : path;
  const a = oldSrc.findByPath(target);
  const b = newSrc.findByPath(target);
  if (!a && !b) return null;
  const name = isRootPath(target) ? target : baseName(target);
  const children = pairChildren(oldSrc, newSrc, a, b)
    .map(({ name: childName, a: ca, b: cb }) => row(childName, joinPath(target, childName), ca, cb))
    .filter((r) => r.delta !== 0 || r.oldSize !== 0)
    .sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta) || y.newSize - x.newSize);
  return { node: row(name, target, a, b), children };
}

export function hotspots(oldSrc: DiffSource, newSrc: DiffSource, threshold: number, maxVisits = 20_000): DiffRow[] {
  const ra = oldSrc.meta.rootId != null ? oldSrc.dir(oldSrc.meta.rootId) : null;
  const rb = newSrc.meta.rootId != null ? newSrc.dir(newSrc.meta.rootId) : null;
  if (!ra || !rb) return [];
  const rootPath = newSrc.meta.displayRoot || "/";
  const out: DiffRow[] = [];
  const stack: Array<{ path: string; a: DirRow; b: DirRow }> = [{ path: rootPath, a: ra, b: rb }];
  let visits = 0;
  while (stack.length && visits++ < maxVisits) {
    const { path, a, b } = stack.pop()!;
    let significantChild = false;
    for (const c of pairChildren(oldSrc, newSrc, a, b)) {
      const r = row(c.name, joinPath(path, c.name), c.a, c.b);
      if (Math.abs(r.delta) < threshold) continue;
      significantChild = true;
      if (!c.a || !c.b) out.push(r); // 新增或消失：整体报告
      else stack.push({ path: r.path, a: c.a, b: c.b });
    }
    // 本目录变化显著，但没有哪个子目录单独达到阈值：变化分散在本目录的文件或很多小目录里
    if (!significantChild && path !== rootPath) out.push(row(baseName(path), path, a, b));
  }
  return out.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
}
