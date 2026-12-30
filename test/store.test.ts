import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KEEP_SNAPSHOTS, Store, joinDisplay } from "../src/server/store";

const baseTmp = process.platform === "win32" ? join(import.meta.dir, "..") : tmpdir();
const dirs: string[] = [];
const stores: Store[] = [];
const tmp = () => {
  const d = mkdtempSync(join(baseTmp, ".diskboard-store-"));
  dirs.push(d);
  return d;
};
const openStore = () => {
  const s = new Store(tmp());
  stores.push(s);
  return s;
};
afterAll(() => {
  stores.forEach((s) => s.close());
  dirs.forEach((d) => rmSync(d, { recursive: true, force: true }));
});

const volC = { scanRoot: "C:\\", displayRoot: "C:/", volumeTotal: 100, volumeUsed: 80, volumeFree: 20, localSnapshots: 0 };
const volD = { scanRoot: "D:\\", displayRoot: "D:/", volumeTotal: 200, volumeUsed: 90, volumeFree: 110, localSnapshots: 0 };

/** 写一个小快照：C:/ → Users → me → AppData */
function writeSample(store: Store, vol = volC) {
  const id = store.createSnapshot(vol);
  const w = store.openWriter(id);
  const base = { apparent: 0, files: 0, dirs: 0, mtime: 0, denied: false, deniedCount: 0 };
  w.dir({ ...base, id: 4, parentId: 3, name: "AppData", size: 10 });
  w.dir({ ...base, id: 3, parentId: 2, name: "me", size: 30 });
  w.dir({ ...base, id: 5, parentId: 2, name: "Public", size: 5 });
  w.dir({ ...base, id: 2, parentId: 1, name: "Users", size: 40 });
  w.dir({ ...base, id: 1, parentId: null, name: vol.displayRoot, size: 50 });
  w.file({ dirId: 3, name: "big.bin", size: 20, apparent: 20, mtime: 0, atime: 0 });
  w.finish();
  store.finishSnapshot(id, "done", { rootId: 1, size: 50 });
  return id;
}

describe("joinDisplay", () => {
  test("Windows 盘符根与 POSIX 根均不产生双斜杠", () => {
    expect(joinDisplay("C:/", [])).toBe("C:/");
    expect(joinDisplay("C:/", ["Users", "me"])).toBe("C:/Users/me");
    expect(joinDisplay("/", [])).toBe("/");
    expect(joinDisplay("/", ["Users", "me"])).toBe("/Users/me");
  });
});

describe("Store", () => {
  test("按 Windows 路径查目录（大小写不敏感）、祖先链与子目录排序", () => {
    const store = openStore();
    const id = writeSample(store);
    const r = store.reader(id)!;
    expect(r.findByPath("/")?.id).toBe(1);
    expect(r.findByPath("C:/")?.id).toBe(1);
    expect(r.findByPath("C:/Users/me/AppData")?.id).toBe(4);
    expect(r.findByPath("c:\\users\\ME\\appdata")?.id).toBe(4);
    expect(r.findByPath("C:/Users/nobody")).toBeNull();
    expect(r.path(4)).toBe("C:/Users/me/AppData");
    expect(r.ancestors(4).map((d) => d.name)).toEqual(["C:/", "Users", "me", "AppData"]);
    expect(r.children(2).map((d) => d.name)).toEqual(["me", "Public"]);
    expect(r.topFiles(10)[0]).toMatchObject({ name: "big.bin", path: "C:/Users/me/big.bin" });
  });

  test("多盘符独立保留各自最近的快照，钉住的不删", () => {
    const store = openStore();
    const dSnap = writeSample(store, volD);
    const firstC = writeSample(store, volC);
    store.setPinned(firstC, true);
    const ids = Array.from({ length: KEEP_SNAPSHOTS + 2 }, () => writeSample(store, volC));
    const keptC = store.listSnapshots("C:/").map((s) => s.id);
    expect(keptC).toContain(firstC);
    expect(keptC).toHaveLength(KEEP_SNAPSHOTS + 1);
    expect(store.latestDone("D:/")?.id).toBe(dSnap);
    expect(existsSync(store.snapshotPath(ids[0]!))).toBe(false);
    expect(existsSync(store.snapshotPath(ids.at(-1)!))).toBe(true);
  });

  test("取消的扫描不留下文件，也不算最新快照", () => {
    const store = openStore();
    const done = writeSample(store);
    const id = store.createSnapshot(volC);
    store.openWriter(id).abort();
    store.finishSnapshot(id, "cancelled", {});
    expect(existsSync(store.snapshotPath(id))).toBe(false);
    expect(store.latestDone()?.id).toBe(done);
  });
});
