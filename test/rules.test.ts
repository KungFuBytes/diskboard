import { describe, expect, test } from "bun:test";
import { joinPath } from "../src/paths";
import { evaluate, globToRegExp, parseRules, parseSize, plistString, type RuleSource } from "../src/server/rules";
import { checkTrashTarget, readOnlyFix, readOnlyParts } from "../src/server/cleaner";
import defaultRulesText from "../src/server/default-rules.yaml" with { type: "text" };
import { isNvmDefault, pnpmMajor, systemLookup } from "../src/server/lookups";
import type { DirRow, FileRow } from "../src/server/store";

const HOME = "C:/Users/me";
const NOW = Date.UTC(2026, 11, 1);
const DAY = 86_400_000;
const MB = 1e6;

/** 用嵌套对象描述目录树：{ 名字: [大小, mtime 距今天数, 子目录] } */
type Spec = { [name: string]: [number, number, Spec?] };

function fakeSource(
  spec: Spec,
  files: Array<{ dir: string; name: string; size: number; ageDays: number; atimeDays?: number }> = [],
  displayRoot = "C:/",
): RuleSource {
  const rows = new Map<number, DirRow>();
  const byPath = new Map<string, number>();
  let nextId = 1;
  const add = (parentId: number | null, name: string, size: number, age: number, path: string) => {
    const id = nextId++;
    rows.set(id, { id, parentId, name, size, apparent: size, files: 0, dirs: 0, mtime: NOW - age * DAY, denied: false, deniedCount: 0 });
    byPath.set(path, id);
    return id;
  };
  const walk = (parentId: number, parentPath: string, s: Spec) => {
    for (const [name, [size, age, kids]] of Object.entries(s)) {
      const path = joinPath(parentPath, name);
      const id = add(parentId, name, size, age, path);
      if (kids) walk(id, path, kids);
    }
  };
  const rootId = add(null, displayRoot, 0, 0, displayRoot);
  walk(rootId, displayRoot, spec);
  rows.get(rootId)!.size = [...rows.values()].filter((r) => r.parentId === rootId).reduce((s, r) => s + r.size, 0);
  const fileRows: FileRow[] = files.map((f) => ({
    dirId: byPath.get(f.dir)!,
    name: f.name,
    size: f.size,
    apparent: f.size,
    mtime: NOW - f.ageDays * DAY,
    atime: NOW - (f.atimeDays ?? f.ageDays) * DAY,
  }));
  return {
    meta: { rootId, displayRoot },
    dir: (id) => rows.get(id) ?? null,
    children: (id) => [...rows.values()].filter((r) => r.parentId === id).sort((a, b) => b.size - a.size),
    child: (pid, name) =>
      [...rows.values()].find((r) => r.parentId === pid && r.name.toLowerCase() === name.toLowerCase()) ?? null,
    dirsNamed: (name) => [...rows.values()].filter((r) => r.name.toLowerCase() === name.toLowerCase()),
    filesAtLeast: (min) => fileRows.filter((f) => f.size >= min),
  };
}

const ctx = { home: HOME, now: NOW, uid: 0, stat: () => ({ uid: 0 }) };

const tree: Spec = {
  Users: [
    900 * MB,
    0,
    {
      me: [
        900 * MB,
        0,
        {
          AppData: [
            300 * MB,
            0,
            {
              Local: [
                120 * MB,
                0,
                {
                  "npm-cache": [50 * MB, 0],
                  Temp: [70 * MB, 10, { "7zTemp": [60 * MB, 10], tiny: [1 * MB, 10] }],
                },
              ],
              Roaming: [
                150 * MB,
                0,
                {
                  "discord-upgrade-backup-01": [100 * MB, 10],
                  Claude: [50 * MB, 0],
                },
              ],
            },
          ],
          Projects: [
            500 * MB,
            0,
            {
              old: [200 * MB, 90, { node_modules: [190 * MB, 90, { pkg: [100 * MB, 90, { node_modules: [50 * MB, 90] }] }] }],
              fresh: [200 * MB, 1, { node_modules: [190 * MB, 1] }],
            },
          ],
          ".claude": [80 * MB, 0],
          Downloads: [20 * MB, 0],
        },
      ],
    },
  ],
};

const rulesYaml = `
rules:
  - id: ai
    name: AI
    category: dev
    risk: danger
    paths: [~/.claude, ~/AppData/Roaming/Claude]
  - id: npm
    name: npm
    category: cache
    risk: safe
    paths: [~/AppData/Local/npm-cache]
    cleanup: command
    command: npm cache clean --force
  - id: temp
    name: Temp
    category: cache
    risk: safe
    paths: [~/AppData/Local/Temp/*]
    minSize: 10MB
    cleanup: trash
  - id: backup
    name: 备份
    category: apps
    risk: caution
    paths: [~/AppData/Roaming/*-upgrade-backup-*]
    cleanup: trash
  - id: nm
    name: node_modules
    category: dev
    risk: safe
    paths: ["**/node_modules"]
    exclude: [~/AppData/**]
    olderThanDays: 30
    cleanup: trash
  - id: installers
    name: 安装包
    category: docs
    risk: safe
    files: { under: [~/Downloads], ext: [.exe], olderThanDays: 30 }
    cleanup: trash
  - id: class-docs
    name: 文档
    category: docs
    risk: info
    paths: [~/Downloads]
`;

describe("解析", () => {
  test("大小单位按十进制", () => {
    expect(parseSize("10MB")).toBe(10e6);
    expect(parseSize("1.5GB")).toBe(1.5e9);
    expect(parseSize(42)).toBe(42);
    expect(() => parseSize("lots")).toThrow();
  });

  test("路径模式转正则（含大小写不敏感匹配）", () => {
    expect(globToRegExp("C:/a/*/c", true).test("c:/A/b/C")).toBe(true);
    expect(globToRegExp("/a/*/c").test("/a/b/x/c")).toBe(false);
    expect(globToRegExp("/a/**/c").test("/a/b/x/c")).toBe(true);
    expect(globToRegExp("/a/**").test("/a")).toBe(true);
    expect(globToRegExp("/a/**").test("/a/b/c")).toBe(true);
    expect(globToRegExp("/a/**").test("/ab")).toBe(false);
  });

  test("用户规则覆盖或关闭内置规则；danger/info 不能带清理动作", () => {
    const rules = parseRules(
      rulesYaml,
      `rules:\n  - { id: npm, disabled: true }\n  - { id: temp, name: 改名, category: cache, risk: danger, paths: [x], cleanup: trash }`,
    );
    expect(rules.find((r) => r.id === "npm")).toBeUndefined();
    const temp = rules.find((r) => r.id === "temp")!;
    expect(temp.name).toBe("改名");
    expect(temp.cleanup).toBe("none");
  });
});

describe("evaluate (Windows C:/ & D:/)", () => {
  const src = fakeSource(tree, [
    { dir: "C:/Users/me/Downloads", name: "old-setup.exe", size: 5 * MB, ageDays: 60 },
    { dir: "C:/Users/me/Downloads", name: "new-setup.exe", size: 5 * MB, ageDays: 2 },
    { dir: "C:/Users/me/Downloads", name: "old.pdf", size: 5 * MB, ageDays: 60 },
  ]);
  const ev = evaluate(src, parseRules(rulesYaml), ctx);
  const paths = (id: string) => ev.matches.filter((m) => m.ruleId === id).map((m) => m.path).sort();

  test("先匹配的规则优先，小于 minSize 的过滤", () => {
    expect(paths("npm")).toEqual(["C:/Users/me/AppData/Local/npm-cache"]);
    expect(paths("temp")).toEqual(["C:/Users/me/AppData/Local/Temp/7zTemp"]);
  });

  test("通配符与危险规则正常工作", () => {
    expect(paths("backup")).toEqual(["C:/Users/me/AppData/Roaming/discord-upgrade-backup-01"]);
    expect(paths("ai")).toEqual(["C:/Users/me/.claude", "C:/Users/me/AppData/Roaming/Claude"]);
  });

  test("** 匹配任意深度，不重复匹配嵌套同名目录", () => {
    expect(paths("nm")).toEqual(["C:/Users/me/Projects/old/node_modules"]);
  });

  test("文件规则按 Windows 安装包扩展名过滤", () => {
    expect(paths("installers")).toEqual(["C:/Users/me/Downloads/old-setup.exe"]);
  });

  test("跨盘符扫描 D:/ 时，相对卷根的规则（**/node_modules、{root}/.pnpm-store）同样生效", () => {
    const builtIn = parseRules(defaultRulesText);
    const srcD = fakeSource(
      {
        ".pnpm-store": [500 * MB, 0, { v11: [500 * MB, 0] }],
        Work: [
          800 * MB,
          0,
          {
            "stale-web": [300 * MB, 60, { node_modules: [280 * MB, 60] }],
            "rust-tool": [500 * MB, 60, { target: [450 * MB, 60] }],
          },
        ],
        "$Recycle.Bin": [200 * MB, 5],
      },
      [],
      "D:/",
    );
    const present = new Set(["D:/Work/rust-tool/Cargo.toml"]);
    const evD = evaluate(srcD, builtIn, {
      ...ctx,
      lookup: systemLookup,
      stat: (p) => (/Cargo\.toml$/.test(p) && !present.has(p) ? null : { uid: 0 }),
    });
    const of = (id: string) => evD.matches.filter((m) => m.ruleId === id).map((m) => m.path);
    expect(of("node-modules")).toEqual(["D:/Work/stale-web/node_modules"]);
    expect(of("rust-target")).toEqual(["D:/Work/rust-tool/target"]);
    expect(of("pnpm-store")).toEqual(["D:/.pnpm-store/v11"]);
    expect(evD.matches.find((m) => m.ruleId === "pnpm-store")!.command).toBe(
      "npx -y pnpm@11 store prune --store-dir 'D:\\.pnpm-store'",
    );
    expect(of("trash")).toEqual(["D:/$Recycle.Bin"]);
  });
});

describe("Windows 内置规则与 git worktree", () => {
  const builtIn = parseRules(defaultRulesText);

  test("内置命令都能直接运行：无 <占位>，带非交互标志", () => {
    for (const r of builtIn.filter((x) => x.cleanup === "command")) {
      expect(r.command, r.id).toBeDefined();
      expect(r.command!, r.id).not.toMatch(/<[^>]+>/);
      if (r.resolve) expect(r.command!, r.id).toContain("{id}");
      if (/docker system prune/.test(r.command!)) expect(r.command!).toContain("-f");
      if (/conda clean/.test(r.command!)) expect(r.command!).toContain("-y");
      if (/pub cache clean/.test(r.command!)) expect(r.command!).toContain("--force");
    }
    expect(plistString("<key>name</key> <string>a&lt;b</string>", "name")).toBe("a<b");
    expect([isNvmDefault("v22.22.3", "22\n"), pnpmMajor("D:/.pnpm-store/v11"), pnpmMajor("C:/a/v3")]).toEqual([true, "11", "9"]);
  });

  test("git worktree 支持 Windows 盘符路径（含反斜杠 gitdir）和超大日志检测", () => {
    const src = fakeSource(
      {
        Users: [
          3000 * MB,
          0,
          {
            me: [
              3000 * MB,
              0,
              {
                Code: [
                  1400 * MB,
                  0,
                  {
                    app: [
                      1100 * MB,
                      0,
                      {
                        ".git": [10 * MB, 0, { worktrees: [1 * MB, 0, { "fix-a": [0, 0], busy: [0, 0], "locked-one": [0, 0] }] }],
                      },
                    ],
                  },
                ],
                ".codex": [
                  1200 * MB,
                  0,
                  {
                    worktrees: [
                      1200 * MB,
                      0,
                      {
                        "fix-a": [400 * MB, 40, { node_modules: [350 * MB, 40] }],
                        busy: [400 * MB, 2],
                        "locked-one": [400 * MB, 40],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      [
        { dir: "C:/Users/me/Code/app", name: "service.err", size: 3000 * MB, ageDays: 0 },
        { dir: "C:/Users/me/Code/app", name: "dev.log", size: 500 * MB, ageDays: 0 },
      ],
    );
    const text: Record<string, string> = {
      "C:/Users/me/Code/app/.git/worktrees/fix-a/gitdir": "C:\\Users\\me\\.codex\\worktrees\\fix-a\\.git\r\n",
      "C:/Users/me/Code/app/.git/worktrees/busy/gitdir": "C:/Users/me/.codex/worktrees/busy/.git\n",
      "C:/Users/me/Code/app/.git/worktrees/locked-one/gitdir": "C:/Users/me/.codex/worktrees/locked-one/.git\n",
      "C:/Users/me/Code/app/.git/worktrees/locked-one/locked": "",
    };
    const ev = evaluate(src, builtIn, { ...ctx, readText: (p) => text[p] ?? null });
    const wts = ev.matches.filter((m) => m.ruleId === "git-worktrees");
    expect(wts.map((m) => m.path)).toEqual(["C:/Users/me/.codex/worktrees/fix-a"]);
    expect(wts[0]!.command).toBe("git -C 'C:\\Users\\me\\Code\\app' worktree remove 'C:\\Users\\me\\.codex\\worktrees\\fix-a'");
    expect(ev.matches.filter((m) => m.ruleId === "big-logs").map((m) => m.path)).toEqual(["C:/Users/me/Code/app/service.err"]);
  });
});

describe("checkTrashTarget (Windows 安全保护)", () => {
  const rules = parseRules(rulesYaml);
  const tctx = { home: HOME, uid: 0, dataDir: `${HOME}/AppData/Local/diskboard`, rules };
  const mine = (() => ({ uid: 0 })) as any;
  const missing = (() => {
    throw new Error("ENOENT");
  }) as any;

  test("允许移走普通缓存目录", () => {
    expect(checkTrashTarget(`${HOME}/AppData/Local/Temp/7zTemp`, tctx, mine, () => true)).toBeNull();
  });

  test("拒绝盘符根、Windows 系统目录和用户标准主目录（大小写不敏感）", () => {
    expect(checkTrashTarget("C:/", tctx, mine)).toBe("protected");
    expect(checkTrashTarget("D:/", tctx, mine)).toBe("protected");
    expect(checkTrashTarget("C:/Windows", tctx, mine)).toBe("protected");
    expect(checkTrashTarget("C:/WINDOWS/System32", tctx, mine)).toBe("protected");
    expect(checkTrashTarget("C:/Program Files", tctx, mine)).toBe("protected");
    expect(checkTrashTarget("C:/ProgramData", tctx, mine)).toBe("protected");
    expect(checkTrashTarget("D:/$Recycle.Bin", tctx, mine)).toBe("protected");
    expect(checkTrashTarget(HOME, tctx, mine)).toBe("protected");
    expect(checkTrashTarget(`${HOME}/AppData`, tctx, mine)).toBe("protected");
    expect(checkTrashTarget(`${HOME}/AppData/Local`, tctx, mine)).toBe("protected");
    expect(checkTrashTarget(`${HOME}/Desktop`, tctx, mine)).toBe("protected");
    expect(checkTrashTarget("AppData/Local/Temp", tctx, mine)).toBe("relative");
    expect(checkTrashTarget(`${HOME}/AppData/Local/Temp/../..`, tctx, mine)).toBe("unnormalized");
    expect(checkTrashTarget(`${HOME}/x/`, tctx, mine)).toBe("unnormalized");
  });

  test("拒绝危险规则目录与自身数据目录", () => {
    expect(checkTrashTarget(`${HOME}/.claude`, tctx, mine)).toBe("danger");
    expect(checkTrashTarget(`${HOME}/.claude/projects`, tctx, mine)).toBe("danger");
    expect(checkTrashTarget(tctx.dataDir, tctx, mine)).toBe("own-data");
    expect(checkTrashTarget(`${tctx.dataDir}/meta.db`, tctx, mine)).toBe("own-data");
    expect(checkTrashTarget(`${HOME}/gone`, tctx, missing)).toBe("missing");
  });

  test("只读目录拒绝并给出 Windows attrib -R 修复命令", () => {
    const target = `${HOME}/Projects/app/readonly_dir`;
    const selfRo = (p: string) => p !== target;
    expect(checkTrashTarget(target, tctx, mine, selfRo)).toBe("read-only");
    expect(readOnlyParts(target, true, selfRo)).toEqual([target]);
    expect(readOnlyFix([target])).toBe(`attrib -R "C:\\Users\\me\\Projects\\app\\readonly_dir"`);
  });
});
