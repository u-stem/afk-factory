import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createDataLocationSource } from "@/server/infrastructure/data-location";

let base: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "data-location-"));
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

function writeBytes(path: string, size: number): void {
  writeFileSync(path, new Uint8Array(size));
}

describe("createDataLocationSource", () => {
  test("returns the path of the database file", async () => {
    const databasePath = join(base, "afk-factory.db");
    writeBytes(databasePath, 10);

    const location = await createDataLocationSource({
      databasePath,
      workspaceDir: base,
    }).read();

    expect(location.database.path).toBe(databasePath);
  });

  test("returns the folder of the workspace", async () => {
    const databasePath = join(base, "afk-factory.db");
    writeBytes(databasePath, 10);

    const location = await createDataLocationSource({
      databasePath,
      workspaceDir: base,
    }).read();

    expect(location.workspace.path).toBe(base);
  });

  test("adds the wal and shm files to the size of the database", async () => {
    const databasePath = join(base, "afk-factory.db");
    writeBytes(databasePath, 100);
    writeBytes(`${databasePath}-wal`, 20);
    writeBytes(`${databasePath}-shm`, 3);

    const location = await createDataLocationSource({
      databasePath,
      workspaceDir: base,
    }).read();

    expect(location.database.bytes).toBe(123);
  });

  test("counts a missing wal and shm file as zero", async () => {
    const databasePath = join(base, "afk-factory.db");
    writeBytes(databasePath, 100);

    const location = await createDataLocationSource({
      databasePath,
      workspaceDir: base,
    }).read();

    expect(location.database.bytes).toBe(100);
  });

  test("returns null for the size when the database file is missing", async () => {
    const location = await createDataLocationSource({
      databasePath: join(base, "missing.db"),
      workspaceDir: base,
    }).read();

    expect(location.database.bytes).toBeNull();
  });

  test("returns null for the size when the path cannot be read", async () => {
    // 親がフォルダでないパスは、ないファイル(ENOENT)ではなく、読めない失敗(ENOTDIR)になる。
    writeBytes(join(base, "file"), 1);

    const location = await createDataLocationSource({
      databasePath: join(base, "file", "afk-factory.db"),
      workspaceDir: base,
    }).read();

    expect(location.database.bytes).toBeNull();
  });

  test("returns no path and no size for a database in memory", async () => {
    const location = await createDataLocationSource({
      databasePath: ":memory:",
      workspaceDir: base,
    }).read();

    expect(location.database).toEqual({ path: null, bytes: null });
  });

  test("returns the free bytes of the disk of the workspace", async () => {
    const databasePath = join(base, "afk-factory.db");
    writeBytes(databasePath, 10);

    const location = await createDataLocationSource({
      databasePath,
      workspaceDir: base,
    }).read();

    expect(location.freeBytes).toBeGreaterThan(0);
  });

  test("returns null for the free bytes when the workspace is missing", async () => {
    const location = await createDataLocationSource({
      databasePath: ":memory:",
      workspaceDir: join(base, "missing"),
    }).read();

    expect(location.freeBytes).toBeNull();
  });
});
