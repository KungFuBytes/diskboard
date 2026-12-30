/**
 * 演示模式（--demo / DISKBOARD_DEMO=1）：用虚构的 Windows「C:/Users/demo」与「D:/」磁盘生成快照，
 * 不扫描、不读真实文件，用于截图和试用界面。
 */
import { joinPath } from "../paths";
import { systemLookup } from "./lookups";
import type { Store } from "./store";
import type { DriveInfo } from "./volume";

const pnpmLookup = (path: string) => systemLookup("pnpmStore", path);

export const DEMO_ROOT = { scanRoot: "C:\\", displayRoot: "C:/" };
export const DEMO_HOME = "C:/Users/demo";

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const DAY = 86_400_000;

export const DEMO_DRIVES: DriveInfo[] = [
  { displayRoot: "C:/", scanRoot: "C:\\", total: 512 * GB, used: 438 * GB, free: 74 * GB },
  { displayRoot: "D:/", scanRoot: "D:\\", total: 1024 * GB, used: 612 * GB, free: 412 * GB },
];

/** 目录树：数字是这个目录自身（不含子目录）的大小，单位 GB */
type Spec = { [name: string]: number | Spec };
/** 文件：所在目录路径 → [文件名, GB, 距今天数] */
type FileSpec = Record<string, [string, number, number][]>;
/** 子树最后修改时间（距今天数），没写的按 1 天 */
type AgeSpec = Record<string, number>;

function treeC(v: 0 | 1): Spec {
  const pick = (old: number, now: number) => (v === 0 ? old : now);
  return {
    Users: {
      demo: {
        AppData: {
          Local: {
            Temp: {
              "7zO4A19B": pick(1.8, 4.6),
              "WinGet-cache": 1.9,
              "vscode-typescript": 0.6,
            },
            Docker: { wsl: { data: pick(24.5, 33.2) } },
            Packages: {
              "CanonicalGroupLimited.Ubuntu24.04LTS_79rhkp1fndgsc": { LocalState: 18.4 },
            },
            Android: {
              Sdk: {
                "system-images": { "android-35": 9.4, "android-34": 7.8 },
                platforms: 2.6,
              },
            },
            NVIDIA: { DXCache: pick(2.1, 4.3), GLCache: 0.7 },
            D3DSCache: 0.9,
            CrashDumps: 1.4,
            "npm-cache": { _cacache: 6.8 },
            pnpm: { store: { v10: 5.4, v3: 1.6 } },
            pip: { Cache: 3.7 },
            uv: { cache: pick(2.4, 5.1) },
            NuGet: { "v3-cache": 1.8 },
            Yarn: { Cache: 2.1 },
            "ms-playwright": 3.2,
            JetBrains: {
              "IntelliJIdea2025.2": 3.8,
              "PyCharm2025.1": 2.6,
            },
            Google: {
              Chrome: {
                "User Data": {
                  Default: { Cache: 2.4, "Code Cache": 0.9, IndexedDB: 0.5 },
                },
              },
            },
            Microsoft: {
              Edge: {
                "User Data": {
                  Default: { Cache: 1.5, "Code Cache": 0.6 },
                },
              },
              Windows: { WER: { ReportArchive: 0.8 } },
            },
            "discord-updater": 0.9,
            SquirrelTemp: 0.6,
            Programs: { "Microsoft VS Code": 0.6, Cursor: 0.8 },
          },
          Roaming: {
            Code: { Cache: 1.4, CachedData: 1.8, CachedExtensionVSIXs: 0.9, logs: 0.4, User: 0.2 },
            Slack: { Cache: 1.2, "Code Cache": 0.5 },
            Claude: 1.3,
            Cursor: 1.1,
            nvm: { "v18.20.4": 0.28, "v20.17.0": 0.31, "v22.12.0": 0.33 },
            "Apple Computer": { MobileSync: { Backup: { "00008110-001A24C8": 14.6 } } },
          },
        },
        ".gradle": { caches: 8.9, wrapper: { dists: 1.9 } },
        ".cargo": { registry: { cache: 2.4, src: 3.1 }, bin: 0.4 },
        ".nuget": { packages: 6.4 },
        ".cache": { huggingface: pick(7.6, 13.8) },
        ".ollama": { models: pick(10.8, 19.6) },
        ".android": { avd: { "Pixel_8_API_35.avd": 12.8 } },
        ".bun": { install: { cache: 2.9 } },
        ".claude": 0.7,
        ".codex": {
          sessions: 0.4,
          worktrees: {
            "web-app-fix-login": { node_modules: 1.4, src: 0.3 },
            "web-app-add-search": { node_modules: 1.3, src: 0.3 },
          },
        },
        miniconda3: { pkgs: 4.8, envs: 6.2 },
        go: { pkg: { mod: 3.4 } },
        scoop: { cache: 2.2, apps: 3.5 },
        Projects: {
          "web-app": { node_modules: 1.5, src: 0.3, ".git": { objects: 0.2, worktrees: { "fix-login": 0, "add-search": 0 } } },
          "legacy-admin": { node_modules: 1.1, src: 0.1 },
          "backend-api": { node_modules: 0.9, src: 0.2 },
          "rust-indexer": { target: 5.2, src: 0.06 },
          "ml-pipeline": { ".venv": 2.8, notebooks: 0.4 },
        },
        Documents: {
          "WeChat Files": 12.4,
          "Tencent Files": 5.8,
          WorkDocs: 6.2,
        },
        Desktop: 1.9,
        Downloads: pick(1.4, 0.5),
        Videos: 6.5,
        Music: 4.2,
        Pictures: 16.4,
      },
      Public: 0.8,
    },
    "Program Files": {
      "Microsoft Visual Studio": 18.6,
      "Google": 1.4,
      "Docker": 2.3,
      "nodejs": 0.15,
    },
    "Program Files (x86)": {
      "Windows Kits": 8.4,
      "Steam": 4.2,
    },
    ProgramData: {
      Microsoft: {
        VisualStudio: { Packages: 11.2 },
        Windows: { WER: { ReportQueue: 0.6 } },
      },
    },
    Windows: {
      System32: 14.8,
      WinSxS: 16.4,
      Temp: { "cab_8412": 1.2, "msi_temp": 0.7 },
      SoftwareDistribution: { Download: pick(1.6, 4.9) },
    },
    "$Recycle.Bin": pick(1.1, 4.8),
  };
}

function treeD(): Spec {
  return {
    "AI-PROJECT": {
      "llm-finetune": { ".venv": 4.6, checkpoints: 28.0 },
      "dashboard-old": { node_modules: 2.1, src: 0.2 },
      "rust-engine": { target: 8.4, src: 0.1 },
    },
    ".pnpm-store": { v11: 9.6 },
    Games: {
      "Cyberpunk 2077": 74.5,
      "BlackMythWukong": 128.4,
      "Elden Ring": 51.2,
    },
    MediaArchive: {
      "RawFootage": 185.0,
      "Backups": 92.0,
    },
    "$Recycle.Bin": 6.4,
  };
}

const FILES_C: FileSpec = {
  "C:/Users/demo/Downloads": [
    ["VSCodeUserSetup-x64-1.99.exe", 0.12, 62],
    ["Docker Desktop Installer.exe", 0.85, 50],
    ["Windows11_InsiderPreview.iso", 5.8, 44],
    ["quarterly-report.pdf", 0.02, 3],
  ],
  "C:/Users/demo/Videos": [
    ["screen-capture-4k.mp4", 11.4, 240],
    ["meeting-clip.mp4", 0.8, 10],
  ],
  "C:/Users/demo/Projects/rust-indexer": [["Cargo.toml", 0, 75]],
  "C:/Users/demo/Projects/backend-api": [["worker-error.log", 3.8, 0]],
  "C:/Users/demo/Documents/WorkDocs": [["dataset-2024-archive.7z", 3.4, 260]],
};

const FILES_D: FileSpec = {
  "D:/AI-PROJECT/rust-engine": [["Cargo.toml", 0, 65]],
  "D:/MediaArchive/Backups": [["old-vm-backup-2024.iso", 18.5, 320]],
};

const AGES: AgeSpec = {
  "C:/Users/demo/AppData/Local/Temp": 12,
  "C:/Windows/Temp": 15,
  "C:/Users/demo/AppData/Local/JetBrains/IntelliJIdea2025.2": 140,
  "C:/Users/demo/AppData/Local/JetBrains/PyCharm2025.1": 160,
  "C:/Users/demo/AppData/Local/pnpm/store/v3": 180,
  "C:/Users/demo/Projects/legacy-admin": 210,
  "C:/Users/demo/Projects/backend-api/node_modules": 45,
  "C:/Users/demo/Projects/web-app/node_modules": 3,
  "C:/Users/demo/Projects/rust-indexer": 75,
  "C:/Users/demo/.codex/worktrees": 24,
  "C:/Users/demo/Projects/ml-pipeline": 50,
  "D:/AI-PROJECT/dashboard-old": 95,
  "D:/AI-PROJECT/rust-engine": 65,
  "D:/AI-PROJECT/llm-finetune": 48,
};

const GITDIRS: Record<string, string> = {
  "C:/Users/demo/Projects/web-app/.git/worktrees/fix-login/gitdir": "C:/Users/demo/.codex/worktrees/web-app-fix-login/.git\n",
  "C:/Users/demo/Projects/web-app/.git/worktrees/add-search/gitdir": "C:/Users/demo/.codex/worktrees/web-app-add-search/.git\n",
};

export const demoLookup = (kind: string, path: string): { id: string; label?: string } | null => {
  if (kind === "pnpmStore") return pnpmLookup(path);
  if (kind === "nvmVersion") {
    if (path.endsWith("/v22.12.0")) return null; // 当前激活版本
    const v = path.slice(path.lastIndexOf("/") + 1);
    return { id: v.replace(/^v/, ""), label: `Node.js ${v}` };
  }
  return null;
};

export const demoReadText = (path: string) => GITDIRS[path] ?? null;

function filesForC(v: 0 | 1): FileSpec {
  return {
    ...FILES_C,
    "C:/Users/demo/Downloads":
      v === 0
        ? [["cuda_12.6.0_windows.exe", 3.6, 68], ...FILES_C["C:/Users/demo/Downloads"]!]
        : FILES_C["C:/Users/demo/Downloads"]!,
  };
}

function writeVolumeSnapshot(
  store: Store,
  root: { scanRoot: string; displayRoot: string },
  specTree: Spec,
  files: FileSpec,
  vol: { total: number; used: number; free: number },
  at: number,
) {
  const id = store.createSnapshot({
    scanRoot: root.scanRoot,
    displayRoot: root.displayRoot,
    volumeTotal: vol.total,
    volumeUsed: vol.used,
    volumeFree: vol.free,
    localSnapshots: 0,
  });
  const w = store.openWriter(id);
  let next = 1;
  let totalFiles = 0;
  let totalDirs = 0;

  const walk = (name: string, spec: number | Spec, parentId: number | null, path: string, inherited: number) => {
    const id = next++;
    const age = AGES[path] ?? inherited;
    let size = 0;
    let fileCount = 0;
    let dirCount = 0;
    let mtime = at - age * DAY;
    const own = typeof spec === "number" ? spec * GB : 0.02 * GB;
    size += own;
    fileCount += Math.max(1, Math.round(own / (MB / 4)));
    for (const [fname, gb, days] of files[path] ?? []) {
      const s = Math.max(gb * GB, MB);
      size += s;
      fileCount++;
      w.file({ dirId: id, name: fname, size: s, apparent: s, mtime: at - days * DAY, atime: at - days * DAY });
    }
    if (typeof spec === "object") {
      for (const [child, sub] of Object.entries(spec)) {
        const r = walk(child, sub, id, joinPath(path, child), age);
        size += r.size;
        fileCount += r.files;
        dirCount += r.dirs + 1;
        mtime = Math.max(mtime, r.mtime);
      }
    }
    w.dir({ id, parentId, name, size, apparent: size, files: fileCount, dirs: dirCount, mtime, denied: false, deniedCount: 0 });
    totalFiles = fileCount;
    totalDirs = dirCount;
    return { id, size, files: fileCount, dirs: dirCount, mtime };
  };

  const rootRec = walk(root.displayRoot, specTree, null, root.displayRoot, 1);
  w.finish();
  store.finishSnapshot(id, "done", {
    rootId: rootRec.id,
    size: rootRec.size,
    apparent: rootRec.size,
    files: totalFiles,
    dirs: totalDirs,
    denied: 0,
  });
  store.meta.query("UPDATE snapshots SET started_at = ?, finished_at = ? WHERE id = ?").run(at - 82_000, at, id);
}

/** 数据目录里还没有快照时，写入 C:/ 的两次快照和 D:/ 的一次快照 */
export function seedDemo(store: Store) {
  if (store.listSnapshots().length > 0) return;
  const now = Date.now();
  writeVolumeSnapshot(
    store,
    DEMO_ROOT,
    treeC(0),
    filesForC(0),
    { total: 512 * GB, used: 416 * GB, free: 96 * GB },
    now - 7 * DAY - 20 * 60_000,
  );
  writeVolumeSnapshot(
    store,
    DEMO_ROOT,
    treeC(1),
    filesForC(1),
    { total: 512 * GB, used: 438 * GB, free: 74 * GB },
    now - 20 * 60_000,
  );
  writeVolumeSnapshot(
    store,
    { scanRoot: "D:\\", displayRoot: "D:/" },
    treeD(),
    FILES_D,
    { total: 1024 * GB, used: 612 * GB, free: 412 * GB },
    now - 10 * 60_000,
  );
}
