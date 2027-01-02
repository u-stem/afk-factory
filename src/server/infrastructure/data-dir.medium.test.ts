import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ensureFactoryDirs } from "@/server/infrastructure/data-dir";

let base: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "data-dir-"));
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

function dirsUnder(root: string) {
  return {
    repos: join(root, "repos"),
    runs: join(root, "runs"),
    scratch: join(root, "scratch"),
    temp: join(root, "tmp"),
    login: join(root, "claude"),
    codexLogin: join(root, "codex"),
    children: join(root, "children"),
    cache: join(root, "cache"),
    emptyGhConfig: join(root, "gh-empty"),
    lentGhLogin: join(root, "gh-lent"),
  };
}

// 権限のうち、所有者、グループ、その他の9ビットだけを返す。
function permissionsOf(path: string): number {
  return statSync(path).mode & 0o777;
}

describe("ensureFactoryDirs", () => {
  test.each([
    "repos",
    "runs",
    "scratch",
    "tmp",
    "children",
    "cache",
    "gh-empty",
    "gh-lent",
    "codex",
  ])("creates the %s folder for its owner only", (name) => {
    ensureFactoryDirs(dirsUnder(join(base, "nested", "data")));

    expect(permissionsOf(join(base, "nested", "data", name))).toBe(0o700);
  });

  test.each([
    "repos",
    "runs",
    "scratch",
    "tmp",
    "children",
    "cache",
    "gh-empty",
    "gh-lent",
    "codex",
  ])("tightens the permissions of an existing %s folder", (name) => {
    for (const folder of [
      "repos",
      "runs",
      "scratch",
      "tmp",
      "children",
      "cache",
      "gh-empty",
      "gh-lent",
      "codex",
    ]) {
      mkdirSync(join(base, folder), { mode: 0o755 });
    }

    ensureFactoryDirs(dirsUnder(base));

    expect(permissionsOf(join(base, name))).toBe(0o700);
  });

  test("does not create the login folder of claude", () => {
    ensureFactoryDirs(dirsUnder(base));

    expect(() => statSync(join(base, "claude"))).toThrow();
  });

  test("keeps the contents of an existing folder", () => {
    mkdirSync(join(base, "repos", "acme"), { recursive: true });

    ensureFactoryDirs(dirsUnder(base));

    expect(statSync(join(base, "repos", "acme")).isDirectory()).toBe(true);
  });
});
