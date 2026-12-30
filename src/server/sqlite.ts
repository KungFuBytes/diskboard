/**
 * 跨运行时 SQLite 适配层：
 * - Bun 环境（bun test / bun start）使用内置 `bun:sqlite`
 * - Electron / Node.js 22+ 环境使用内置 `node:sqlite`（DatabaseSync），零 C++ 原生编译依赖
 */

export interface SqlStmt {
  get(...params: any[]): any;
  all(...params: any[]): any[];
  run(...params: any[]): void;
  finalize(): void;
}

export interface SqlDb {
  exec(sql: string): void;
  query(sql: string): SqlStmt;
  prepare(sql: string): SqlStmt;
  close(): void;
}

const cleanParams = (params: any[]) => params.map((p) => (p === undefined ? null : p));

export function openSqlite(path: string, opts?: { readonly?: boolean }): SqlDb {
  if (typeof globalThis.Bun !== "undefined") {
    const { Database } = require("bun:sqlite") as typeof import("bun:sqlite");
    const db = new Database(path, opts?.readonly ? { readonly: true } : undefined);
    const wrap = (stmt: ReturnType<InstanceType<typeof Database>["prepare"]>): SqlStmt => ({
      get: (...p) => stmt.get(...cleanParams(p)) ?? null,
      all: (...p) => stmt.all(...cleanParams(p)) as any[],
      run: (...p) => {
        stmt.run(...cleanParams(p));
      },
      finalize: () => stmt.finalize(),
    });
    return {
      exec: (sql) => db.exec(sql),
      query: (sql) => wrap(db.query(sql)),
      prepare: (sql) => wrap(db.prepare(sql)),
      close: () => db.close(false),
    };
  }

  const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");
  const db = new DatabaseSync(path, opts?.readonly ? { readOnly: true } : {});
  const wrapNode = (sql: string): SqlStmt => {
    const stmt = db.prepare(sql);
    return {
      get: (...p) => stmt.get(...cleanParams(p)) ?? null,
      all: (...p) => stmt.all(...cleanParams(p)) as any[],
      run: (...p) => {
        stmt.run(...cleanParams(p));
      },
      finalize: () => {},
    };
  };
  return {
    exec: (sql) => db.exec(sql),
    query: wrapNode,
    prepare: wrapNode,
    close: () => db.close(),
  };
}
