import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  openSync,
  ftruncateSync,
  closeSync,
  lstatSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { allocatedBytes, scan, type DirRecord, type FileRecord } from "../src/server/scanner";

const IS_WIN = process.platform === "win32";
const MB = 1024 * 1024;
let root: string;
let hasSymlink = false;
let hasLockedDir = false;

function collect() {
  const dirs = new Map<number, DirRecord>();
  const files: FileRecord[] = [];
  return {
    dirs,
    files,
    sink: { dir: (d: DirRecord) => dirs.set(d.id, d), file: (f: FileRecord) => files.push(f) },
    byName: (name: string) => [...dirs.values()].find((d) => d.name === name)!,
  };
}

const blocks = (p: string) => lstatSync(p).blocks * 512;

beforeAll(() => {
  const baseTmp = IS_WIN ? join(import.meta.dir, "..") : tmpdir();
  root = mkdtempSync(join(baseTmp, ".diskboard-test-"));
  mkdirSync(join(root, "a/deep/x/y"), { recursive: true });
  mkdirSync(join(root, "b"));
  mkdirSync(join(root, "locked"));
  mkdirSync(join(root, "small"));

  writeFileSync(join(root, "a/one.bin"), Buffer.alloc(2 * MB, 1));
  linkSync(join(root, "a/one.bin"), join(root, "a/hard.bin"));
  writeFileSync(join(root, "a/deep/x/y/z.bin"), Buffer.alloc(1 * MB, 1));

  const sparsePath = join(root, "b/sparse.img");
  const fd = openSync(sparsePath, "w");
  if (IS_WIN) spawnSync("fsutil", ["sparse", "setflag", sparsePath]);
  ftruncateSync(fd, 256 * MB);
  closeSync(fd);

  try {
    symlinkSync(join(root, "a/one.bin"), join(root, "b/link"));
    hasSymlink = true;
  } catch {
    // Windows 未开启开发者模式或无管理员权限时无法建符号链接
    hasSymlink = false;
  }

  for (let i = 0; i < 25; i++) {
    writeFileSync(join(root, `small/f${String(i).padStart(2, "0")}.bin`), Buffer.alloc(1.5 * MB + i * 1024, 1));
  }

  writeFileSync(join(root, "locked/secret.bin"), Buffer.alloc(MB, 1));
  if (IS_WIN) {
    const user = process.env.USERNAME || "Everyone";
    const r = spawnSync("icacls", [join(root, "locked"), "/deny", `${user}:(RD)`], { stdio: "ignore" });
    hasLockedDir = r.status === 0;
  } else {
    chmodSync(join(root, "locked"), 0o000);
    hasLockedDir = true;
  }
});

afterAll(() => {
  if (IS_WIN) {
    spawnSync("icacls", [join(root, "locked"), "/reset"], { stdio: "ignore" });
  } else {
    chmodSync(join(root, "locked"), 0o755);
  }
  rmSync(root, { recursive: true, force: true });
});

describe("scan", () => {
  test("硬链接只算一次，文件数照常计", async () => {
    const c = collect();
    await scan({ root, sink: c.sink });
    const a = c.byName("a");
    const oneBin = blocks(join(root, "a/one.bin"));
    const zBin = blocks(join(root, "a/deep/x/y/z.bin"));
    expect(a.files).toBe(3);
    expect(a.size).toBeGreaterThanOrEqual(oneBin + zBin);
    expect(a.size).toBeLessThan(oneBin * 2 + zBin);
  });

  test("稀疏文件按实际占用计，逻辑大小单独记", async () => {
    const c = collect();
    await scan({ root, sink: c.sink });
    const b = c.byName("b");
    expect(b.apparent).toBeGreaterThanOrEqual(256 * MB);
    expect(b.size).toBeLessThan(1 * MB);
  });

  test("不跟随符号链接", async () => {
    const c = collect();
    await scan({ root, sink: c.sink });
    expect(c.byName("b").size).toBeLessThan(1 * MB);
    expect(c.byName("b").files).toBe(hasSymlink ? 2 : 1);
  });

  test("深层目录的大小逐级汇总到祖先", async () => {
    const c = collect();
    const res = await scan({ root, sink: c.sink });
    const y = c.byName("y");
    const x = c.byName("x");
    const deep = c.byName("deep");
    expect(y.size).toBeGreaterThanOrEqual(blocks(join(root, "a/deep/x/y/z.bin")));
    expect(x.size).toBeGreaterThanOrEqual(y.size);
    expect(deep.size).toBeGreaterThanOrEqual(x.size);
    expect(deep.dirs).toBe(2);
    const rootRec = c.dirs.get(res.rootId)!;
    expect(rootRec.parentId).toBeNull();
    expect(rootRec.size).toBe(res.size);
    const childSum = [...c.dirs.values()]
      .filter((d) => d.parentId === res.rootId)
      .reduce((s, d) => s + d.size, 0);
    expect(rootRec.size).toBeGreaterThanOrEqual(childSum);
  });

  test("读不了的目录标记为 denied 并向上计数", async () => {
    if (!hasLockedDir) return;
    const c = collect();
    const res = await scan({ root, sink: c.sink });
    const locked = c.byName("locked");
    expect(locked.denied).toBe(true);
    expect(locked.files).toBe(0);
    expect(res.denied).toBe(1);
    expect(c.dirs.get(res.rootId)!.deniedCount).toBe(1);
  });

  test("每个目录只记录最大的 N 个文件，大文件一律记录", async () => {
    const c = collect();
    await scan({ root, sink: c.sink, topFilesPerDir: 20, bigFileThreshold: 50 * MB });
    const small = c.byName("small");
    const smallFiles = c.files.filter((f) => f.dirId === small.id);
    expect(smallFiles).toHaveLength(20);
    expect(smallFiles.map((f) => f.name).sort()[0]).toBe("f05.bin");

    const threshold = blocks(join(root, "small/f20.bin"));
    const expected = Array.from({ length: 25 }, (_, i) =>
      blocks(join(root, `small/f${String(i).padStart(2, "0")}.bin`)),
    ).filter((b) => b >= threshold).length;
    const c2 = collect();
    await scan({ root, sink: c2.sink, topFilesPerDir: 2, bigFileThreshold: threshold });
    const small2 = c2.byName("small");
    expect(expected).toBeGreaterThan(2);
    expect(c2.files.filter((f) => f.dirId === small2.id).length).toBe(expected);
  });

  test("可以取消", async () => {
    const c = collect();
    const ac = new AbortController();
    ac.abort();
    const res = await scan({ root, sink: c.sink, signal: ac.signal });
    expect(res.cancelled).toBe(true);
  });

  test("规避 Windows WOF 系统文件 st.blocks 高位异常溢出", () => {
    // 真实复现 C:\Windows\WinSxS 下 460B 文件返回 blocks = 42881565860224 的情况
    expect(allocatedBytes({ size: 460, blocks: 42881565860224 }, false)).toBe(4096);
    expect(allocatedBytes({ size: 256 * MB, blocks: 0 }, false)).toBe(0);
    expect(allocatedBytes({ size: 1375, blocks: 8 }, false)).toBe(4096);
    expect(allocatedBytes({ size: 0, blocks: 42881565860224 }, true)).toBe(0);
  });
});
