/**
 * 与具体 HTTP 服务器解耦的 Diskboard API 核心处理器：
 * 同时供 Electron 主进程（node:http）和 Bun 独立服务（Bun.serve）复用。
 */
import { existsSync, lstatSync, mkdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import pkg from "../../package.json";
import { isAbsDisplayPath, isWinPath, joinPath, pathKey, toDisplayPath, toWinPath } from "../paths";
import { checkTrashTarget, moveToTrash, openBy, readOnlyFix, readOnlyParts, reveal, type TrashResult } from "./cleaner";
import { DEMO_DRIVES, DEMO_HOME, DEMO_ROOT, demoLookup, demoReadText, seedDemo } from "./demo";
import { diffChildren, hotspots } from "./diff";
import type { ErrorCode } from "./errors";
import { systemLookup } from "./lookups";
import { defaultContext, evaluate, loadRules, type Evaluation, type RuleMatch } from "./rules";
import { measurePaths, runCommand } from "./runner";
import { ScanManager } from "./scan-manager";
import { Store, type DirRow, type FileRow, type MarkStatus, type SnapshotReader } from "./store";
import { defaultScanRoot, listDrives, volumeInfo, type DriveInfo } from "./volume";

const IS_WIN = process.platform === "win32";

export function defaultDataDir(): string {
  if (process.env.DISKBOARD_DATA) return process.env.DISKBOARD_DATA;
  if (IS_WIN) return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "diskboard");
  return join(homedir(), "Library/Application Support/diskboard");
}

export interface DiskboardAppOptions {
  demo?: boolean;
  dataDir?: string;
  token?: string;
  onShutdownRequest?: () => void;
}

export interface DiskboardApp {
  readonly dataDir: string;
  readonly token: string;
  readonly demo: boolean;
  setPort(port: number): void;
  handleApi(req: Request): Promise<Response | null>;
  close(): void;
}

export function createDiskboardApp(opts: DiskboardAppOptions = {}): DiskboardApp {
  const demo = opts.demo ?? (process.argv.includes("--demo") || !!process.env.DISKBOARD_DEMO);
  const dataDir = opts.dataDir ?? (demo ? join(tmpdir(), "diskboard-demo") : defaultDataDir());
  const token = opts.token ?? process.env.DISKBOARD_TOKEN ?? crypto.randomUUID().replaceAll("-", "");
  const toFs = (displayPath: string) => (IS_WIN && isWinPath(displayPath) ? toWinPath(displayPath) : displayPath);

  if (demo) rmSync(dataDir, { recursive: true, force: true });
  mkdirSync(dataDir, { recursive: true });

  const store = new Store(dataDir);
  let initialRoot = demo ? DEMO_ROOT : defaultScanRoot();
  if (!demo && !process.env.DISKBOARD_SCAN_ROOT && !store.latestDone(initialRoot.displayRoot)) {
    const last = store.latestDone();
    if (last && existsSync(last.scanRoot)) {
      initialRoot = { scanRoot: last.scanRoot, displayRoot: last.displayRoot };
    }
  }
  const scans = new ScanManager(store, initialRoot, () => store.reconcileMarks((p) => existsSync(toFs(p))));
  const uid = process.getuid?.() ?? (IS_WIN ? 0 : -1);
  if (demo) seedDemo(store);

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8" } });
  const fail = (status: number, error: ErrorCode) => json({ error }, status);
  const demoOff = () => fail(403, "demo");

  let allowedHosts = new Set<string>();
  const setPort = (port: number) => {
    allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  };

  function guard(req: Request): Response | null {
    const host = req.headers.get("host") ?? "";
    if (!allowedHosts.has(host)) return fail(403, "host");
    if (req.headers.get("x-diskboard-token") !== token) return fail(401, "token");
    return null;
  }

  function currentLatest() {
    return store.latestDone(scans.currentRoot.displayRoot);
  }

  function availableDrives(): DriveInfo[] {
    if (demo) return DEMO_DRIVES;
    const drives = listDrives();
    const cur = scans.currentRoot;
    if (!drives.some((d) => pathKey(d.displayRoot) === pathKey(cur.displayRoot))) {
      const v = volumeInfo(cur.scanRoot);
      drives.unshift({ displayRoot: cur.displayRoot, scanRoot: cur.scanRoot, total: v.total, used: v.used, free: v.free });
    }
    return drives;
  }

  function readerFor(idParam: string): SnapshotReader | Response {
    const id = idParam === "latest" ? currentLatest()?.id : Number(idParam);
    const r = id ? store.reader(id) : null;
    return r ?? fail(404, "not-found");
  }

  const issuedFixes = new Set<string>();
  const VOLUME_COMMANDS: string[] = [];

  function runnableCommands(): Map<string, RuleMatch[]> {
    const map = new Map<string, RuleMatch[]>();
    for (const c of [...VOLUME_COMMANDS, ...issuedFixes]) map.set(c, []);
    const r = readerFor("latest");
    if (!(r instanceof Response))
      for (const m of evaluationFor(r).matches) if (m.command) map.set(m.command, [...(map.get(m.command) ?? []), m]);
    return map;
  }

  const evalCache = new Map<string, Evaluation>();
  let rulesError: string | undefined;

  function evaluationFor(r: SnapshotReader): Evaluation {
    const { rules, version, error } = loadRules(dataDir);
    rulesError = error;
    const key = `${r.meta.id}:${version}`;
    let ev = evalCache.get(key);
    if (!ev) {
      const t0 = Date.now();
      ev = evaluate(
        r,
        rules,
        demo
          ? { home: DEMO_HOME, now: Date.now(), uid, stat: () => ({ uid }), readText: demoReadText, lookup: demoLookup }
          : { ...defaultContext(), uid, lookup: systemLookup },
      );
      console.log(`规则求值：快照 ${r.meta.id}，${ev.matches.length} 条建议，用时 ${Date.now() - t0}ms`);
      evalCache.clear();
      evalCache.set(key, ev);
    }
    return ev;
  }

  function annotate(r: SnapshotReader, basePath: string) {
    const ev = evaluationFor(r);
    const ci = isWinPath(r.meta.displayRoot);
    const k = (p: string) => (ci ? pathKey(p) : p);
    const byPath = new Map(ev.matches.map((m) => [k(m.path), m]));
    const ruleById = new Map(ev.rules.map((x) => [x.id, x]));
    const marks = new Map(store.listMarks().map((m) => [k(m.path), m.status]));
    const info = (name: string) => {
      const path = joinPath(basePath, name);
      const m = byPath.get(k(path));
      const rule = m ? ruleById.get(m.ruleId) : undefined;
      return { rule: rule ? { id: rule.id, name: rule.name, en: rule.en, risk: rule.risk } : null, mark: marks.get(k(path)) ?? null };
    };
    return {
      dir: (d: DirRow) => ({ ...d, ...info(d.name) }),
      file: (f: FileRow) => ({ ...f, ...info(f.name) }),
    };
  }

  function diffPair(url: URL): { from: SnapshotReader; to: SnapshotReader } | Response {
    const from = store.reader(Number(url.searchParams.get("from")));
    const to = store.reader(Number(url.searchParams.get("to")));
    if (!from || !to) return fail(404, "not-found");
    return { from, to };
  }

  interface TreeNode extends DirRow {
    children?: TreeNode[];
  }

  function subtree(r: SnapshotReader, id: number, depth: number, limit: number, min: number): TreeNode[] {
    return r
      .children(id, limit, min)
      .map((c) => (depth > 1 && c.dirs > 0 ? { ...c, children: subtree(r, c.id, depth - 1, limit, min) } : c));
  }

  async function handleApi(req: Request): Promise<Response | null> {
    const url = new URL(req.url);
    const pathname = url.pathname;
    if (!pathname.startsWith("/api/")) return null;

    const denied = guard(req);
    if (denied) return denied;

    const method = req.method.toUpperCase();

    if (method === "GET" && pathname === "/api/state") {
      const { scanRoot, displayRoot } = scans.currentRoot;
      const latest = currentLatest();
      const drives = availableDrives();
      const volume =
        demo && latest
          ? { total: latest.volumeTotal, used: latest.volumeUsed, free: latest.volumeFree, localSnapshots: 0 }
          : volumeInfo(scanRoot);
      return json({
        version: pkg.version,
        demo,
        volume,
        scanRoot,
        displayRoot,
        drives,
        scan: scans.running,
        latest,
        snapshots: store.listSnapshots(displayRoot),
      });
    }

    if (method === "POST" && pathname === "/api/root") {
      if (scans.running) return fail(409, "scan-running");
      const b = (await req.json().catch(() => null)) as { root?: string } | null;
      if (!b?.root) return fail(400, "bad-request");
      const target = toDisplayPath(b.root);
      const hit = availableDrives().find((d) => pathKey(d.displayRoot) === pathKey(target));
      if (!hit) return fail(404, "not-found");
      scans.setRoot({ scanRoot: hit.scanRoot, displayRoot: hit.displayRoot });
      return json({ ok: true, displayRoot: hit.displayRoot });
    }

    if (method === "POST" && pathname === "/api/scan") {
      if (demo) return demoOff();
      if (scans.running) return fail(409, "scan-running");
      return json(scans.start());
    }

    if (method === "POST" && pathname === "/api/scan/cancel") {
      scans.cancel();
      return json({ ok: true });
    }

    const pinMatch = /^\/api\/snapshots\/([^/]+)\/pin$/.exec(pathname);
    if (method === "POST" && pinMatch) {
      const body = (await req.json().catch(() => ({}))) as { pinned?: boolean };
      store.setPinned(Number(pinMatch[1]), !!body.pinned);
      return json({ ok: true });
    }

    const delMatch = /^\/api\/snapshots\/([^/]+)\/delete$/.exec(pathname);
    if (method === "POST" && delMatch) {
      const id = Number(delMatch[1]);
      if (scans.running?.snapshotId === id) return fail(409, "scan-in-progress");
      if (!store.getSnapshot(id)) return fail(404, "not-found");
      store.deleteSnapshot(id);
      return json({ ok: true });
    }

    if (method === "GET" && pathname === "/api/diff") {
      const pair = diffPair(url);
      if (pair instanceof Response) return pair;
      const res = diffChildren(pair.from, pair.to, url.searchParams.get("path") || "/");
      return res ? json({ from: pair.from.meta, to: pair.to.meta, ...res }) : fail(404, "not-found");
    }

    if (method === "GET" && pathname === "/api/diff/hotspots") {
      const pair = diffPair(url);
      if (pair instanceof Response) return pair;
      const threshold = Math.max(1e6, Number(url.searchParams.get("threshold") ?? 1e8));
      const t0 = Date.now();
      const rows = hotspots(pair.from, pair.to, threshold).slice(0, 200);
      console.log(`对比热点：快照 ${pair.from.meta.id} → ${pair.to.meta.id}，阈值 ${threshold}，${rows.length} 项，用时 ${Date.now() - t0}ms`);
      return json({ from: pair.from.meta, to: pair.to.meta, threshold, rows });
    }

    const snapRoute = /^\/api\/snapshots\/([^/]+)\/(node|tree|top-files|denied|suggestions)$/.exec(pathname);
    if (method === "GET" && snapRoute) {
      const [, snapId, sub] = snapRoute;
      const r = readerFor(snapId!);
      if (r instanceof Response) return r;

      if (sub === "node") {
        const path = url.searchParams.get("path");
        const node = path ? r.findByPath(path) : r.dir(Number(url.searchParams.get("id") ?? r.meta.rootId));
        if (!node) return fail(404, "not-found");
        const nodePath = r.path(node.id);
        const a = annotate(r, nodePath);
        return json({
          snapshot: r.meta,
          node,
          path: nodePath,
          ancestors: r.ancestors(node.id).map((d) => ({ id: d.id, name: d.name })),
          children: r.children(node.id, 500).map(a.dir),
          files: r.files(node.id, 50).map(a.file),
        });
      }

      if (sub === "tree") {
        const id = Number(url.searchParams.get("id") ?? r.meta.rootId);
        const depth = Math.min(Number(url.searchParams.get("depth") ?? 2), 4);
        const limit = Math.min(Number(url.searchParams.get("limit") ?? 40), 100);
        const node = r.dir(id);
        if (!node) return fail(404, "not-found");
        const min = node.size * Math.min(Math.max(Number(url.searchParams.get("minShare") ?? 0), 0), 0.1);
        return json({ ...node, children: subtree(r, id, depth, limit, min) });
      }

      if (sub === "top-files") {
        const limit = Math.min(Number(url.searchParams.get("limit") ?? 100), 1000);
        return json(r.topFiles(limit));
      }

      if (sub === "denied") {
        return json(r.deniedDirs(1000));
      }

      if (sub === "suggestions") {
        const ev = evaluationFor(r);
        const ci = isWinPath(r.meta.displayRoot);
        const k = (p: string) => (ci ? pathKey(p) : p);
        const marks = new Map(store.listMarks().map((m) => [k(m.path), m]));
        const measures = new Map([...store.listMeasures().entries()].map(([p, v]) => [k(p), v]));
        const scannedAt = r.meta.finishedAt ?? r.meta.startedAt;
        const minSize = new Map(ev.rules.map((x) => [x.id, x.minSize ?? 0]));
        const matches = ev.matches
          .filter((m) => marks.get(k(m.path))?.status !== "cleaned")
          .map((m) => {
            const fresh = measures.get(k(m.path));
            return fresh && fresh.at > scannedAt ? { ...m, size: fresh.size, measuredAt: fresh.at } : m;
          })
          .filter((m) => !("measuredAt" in m) || m.size >= Math.max(minSize.get(m.ruleId) ?? 0, 1e6))
          .map((m) => ({ ...m, mark: marks.get(k(m.path))?.status ?? null }));
        return json({
          rules: ev.rules.filter((x) => x.risk !== "info"),
          matches,
          categories: ev.categories,
          uncategorized: ev.uncategorized,
          rulesError,
        });
      }
    }

    if (pathname === "/api/marks") {
      if (method === "GET") {
        const { displayRoot } = scans.currentRoot;
        const prefix = displayRoot === "/" ? "/" : displayRoot;
        const ci = isWinPath(displayRoot);
        const pfxKey = ci ? prefix.toLowerCase() : prefix;
        const filtered = store.listMarks().filter((m) => (ci ? m.path.toLowerCase().startsWith(pfxKey) : m.path.startsWith(pfxKey)));
        return json({ marks: filtered, totalFreed: store.totalFreed() });
      }
      if (method === "POST") {
        const b = (await req.json().catch(() => null)) as {
          path?: string;
          kind?: "dir" | "file";
          status?: MarkStatus | null;
          note?: string;
          size?: number;
          ruleId?: string;
        } | null;
        if (!b?.path || !isAbsDisplayPath(b.path)) return fail(400, "bad-request");
        const normPath = toDisplayPath(b.path);
        if (b.status == null) {
          store.deleteMark(normPath);
          return json({ ok: true });
        }
        if (b.status !== "marked" && b.status !== "ignored") return fail(400, "bad-request");
        store.upsertMark({
          path: normPath,
          kind: b.kind === "file" ? "file" : "dir",
          status: b.status,
          note: b.note,
          size: Number(b.size ?? 0),
          ruleId: b.ruleId,
        });
        return json({ ok: true });
      }
    }

    if (method === "POST" && pathname === "/api/trash") {
      if (demo) return demoOff();
      const b = (await req.json().catch(() => null)) as {
        items?: Array<{ path: string; kind?: "dir" | "file"; size?: number; ruleId?: string }>;
      } | null;
      const items = b?.items ?? [];
      if (items.length === 0 || items.length > 500) return fail(400, "bad-request");
      const { rules } = loadRules(dataDir);
      const ctx = { home: toDisplayPath(homedir()), uid, dataDir: toDisplayPath(dataDir), rules };

      // 并发执行移入回收站（Windows 下不在前置阶段同步调 openBy，仅在移动失败时按需查询占用进程）
      const CONCURRENCY = 8;
      const results = new Array<TrashResult>(items.length);
      let cursor = 0;
      const worker = async () => {
        for (;;) {
          const idx = cursor++;
          if (idx >= items.length) return;
          const it = items[idx]!;
          const itemPath = String(it.path);
          const size = Number(it.size ?? 0);
          let reason = checkTrashTarget(itemPath, ctx);
          // POSIX 下删除已打开文件不会释放空间需前置 lsof；Windows 内核直接禁止移动占用文件，仅在失败时查 Restart Manager
          const holders = !IS_WIN && !reason && it.kind === "file" ? openBy(itemPath) : [];
          if (holders.length) reason = "in-use";
          const res: TrashResult = reason
            ? { path: itemPath, ok: false, reason, message: holders.length ? holders.join(", ") : undefined }
            : await moveToTrash(itemPath, size);
          if (reason === "read-only") {
            res.fix = readOnlyFix(readOnlyParts(itemPath, lstatSync(toFs(itemPath)).isDirectory()));
            issuedFixes.add(res.fix);
          }
          results[idx] = res;
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));

      // 单次 SQLite 事务批量落库，避免数十次独立 fsync
      store.transaction(() => {
        for (let i = 0; i < items.length; i++) {
          const it = items[i]!;
          const res = results[i]!;
          const itemPath = String(it.path);
          const size = Number(it.size ?? 0);
          store.recordAction({
            action: "trash",
            path: itemPath,
            size,
            ok: res.ok,
            message: [res.reason, res.message].filter(Boolean).join(": ") || null,
          });
          if (res.ok) store.markCleaned(itemPath, it.kind === "file" ? "file" : "dir", size, it.ruleId ?? store.getMark(itemPath)?.ruleId ?? null);
        }
      });

      return json({ results, totalFreed: store.totalFreed() });
    }

    if (method === "POST" && pathname === "/api/run") {
      if (demo) return demoOff();
      const b = (await req.json().catch(() => null)) as { command?: string } | null;
      const command = String(b?.command ?? "");
      const targets = runnableCommands().get(command);
      if (!targets || !command.trim() || /[\x00-\x1f\x7f]/.test(command)) return fail(400, "bad-request");

      const paths = targets.map((m) => m.path);
      const volume = VOLUME_COMMANDS.includes(command);
      const freeBefore = volumeInfo(scans.currentRoot.scanRoot).free;
      const before = await measurePaths(paths);
      const run = await runCommand(command);
      const after = await measurePaths(paths);
      const freeAfter = volumeInfo(scans.currentRoot.scanRoot).free;

      const items = targets.map((m) => {
        const was = before.get(m.path) ?? 0;
        const now = after.get(m.path) ?? 0;
        return { path: m.path, before: was, after: now, freed: Math.max(0, was - now) };
      });
      const freed = volume ? Math.max(0, freeAfter - freeBefore) : items.reduce((s, i) => s + i.freed, 0);
      for (const [i, m] of targets.entries()) {
        const it = items[i]!;
        if (it.after === 0 || !existsSync(toFs(m.path))) store.markCleaned(m.path, m.kind, it.freed, m.ruleId);
        else {
          store.setMeasure(m.path, it.after);
          if (it.freed > 0) store.recordAction({ action: "command-freed", path: m.path, size: it.freed, ok: true, message: null });
        }
      }
      if (volume && freed > 0) store.recordAction({ action: "command-freed", path: command, size: freed, ok: true, message: null });
      const ok = run.exitCode === 0;
      store.recordAction({
        action: "command",
        path: command,
        size: freed,
        ok,
        message: ok ? null : run.timedOut ? "timeout" : `exit ${run.exitCode}`,
      });
      console.log(`运行命令：${command}，退出码 ${run.exitCode}，腾出 ${(freed / 1e9).toFixed(2)} GB，用时 ${run.ms}ms`);
      return json({ ok, exitCode: run.exitCode, timedOut: run.timedOut, output: run.output, freed, items, totalFreed: store.totalFreed() });
    }

    if (method === "POST" && pathname === "/api/reveal") {
      if (demo) return demoOff();
      const b = (await req.json().catch(() => null)) as { path?: string } | null;
      if (!b?.path || !isAbsDisplayPath(b.path) || !existsSync(toFs(b.path))) return fail(404, "not-found");
      reveal(b.path);
      return json({ ok: true });
    }

    if (method === "GET" && pathname === "/api/actions") {
      return json(store.listActions(200));
    }

    if (method === "POST" && pathname === "/api/shutdown") {
      console.log("收到退出请求");
      setTimeout(() => opts.onShutdownRequest?.(), 80);
      return json({ ok: true });
    }

    return fail(404, "not-found");
  }

  function close() {
    scans.cancel();
    store.close();
  }

  return { dataDir, token, demo, setPort, handleApi, close };
}
