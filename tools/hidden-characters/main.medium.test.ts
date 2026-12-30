import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAIN = join(import.meta.dir, "main.ts");
const REPOSITORY_ROOT = join(import.meta.dir, "..", "..");

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "hidden-characters-main-"));
  Bun.spawnSync(["git", "init", "--quiet"], { cwd: folder });
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function runMain(cwd: string) {
  const { exitCode, stderr } = Bun.spawnSync([process.execPath, MAIN], { cwd });
  return { exitCode, stderr: stderr.toString() };
}

describe("the check of hidden characters", () => {
  test("passes on this repository", () => {
    expect(runMain(REPOSITORY_ROOT)).toEqual({ exitCode: 0, stderr: "" });
  });

  test("fails and names the place of a hidden character", () => {
    writeFileSync(
      join(folder, "a.ts"),
      "const a = 1;\nconst b = `\u{e0100}`;\n",
    );

    expect(runMain(folder)).toEqual({
      exitCode: 1,
      stderr: expect.stringContaining("a.ts:2: <hidden U+E0100>"),
    });
  });

  test("finds a byte order mark at the start of a file", () => {
    writeFileSync(join(folder, "a.md"), "\ufeff# Title\n");

    expect(runMain(folder).stderr).toContain("a.md:1: <hidden U+FEFF>");
  });

  test("reads every kind of text file", () => {
    writeFileSync(join(folder, "Makefile"), "all:\u200b\n");

    expect(runMain(folder).stderr).toContain("Makefile:1: <hidden U+200B>");
  });

  test("passes over binary files", () => {
    writeFileSync(join(folder, "a.png"), "\u0000\u200b");

    expect(runMain(folder).exitCode).toBe(0);
  });

  // NUL を1つ入れただけで、git と同じ見分け方では、バイナリとして飛ばされる。
  test("reads a source file that holds a NUL", () => {
    writeFileSync(join(folder, "a.ts"), "// \u0000\nconst b = `\u{e0100}`;\n");

    expect(runMain(folder).stderr).toContain("a.ts:2: <hidden U+E0100>");
  });

  test("lists only the first places of a file that has many", () => {
    writeFileSync(join(folder, "a.ts"), "\u200b\n".repeat(12));

    const lines = runMain(folder).stderr.split("\n");

    expect(lines.filter((line) => line.startsWith("a.ts"))).toEqual([
      "a.ts:1: <hidden U+200B>",
      "a.ts:2: <hidden U+200B>",
      "a.ts:3: <hidden U+200B>",
      "a.ts:4: <hidden U+200B>",
      "a.ts:5: <hidden U+200B>",
      "a.ts: 7 more places",
    ]);
  });

  test("finds a hidden character in the name of a file", () => {
    writeFileSync(join(folder, "a\u200b.ts"), "");

    expect(runMain(folder).stderr).toContain(
      "a<hidden U+200B>.ts: the name of the file",
    );
  });

  test("passes over a file that git ignores", () => {
    writeFileSync(join(folder, ".gitignore"), "a.ts\n");
    writeFileSync(join(folder, "a.ts"), "\u200b");

    expect(runMain(folder).exitCode).toBe(0);
  });

  test("passes over a tracked file that was deleted", () => {
    writeFileSync(join(folder, "a.ts"), "\u200b");
    Bun.spawnSync(["git", "add", "a.ts"], { cwd: folder });
    rmSync(join(folder, "a.ts"));

    expect(runMain(folder).exitCode).toBe(0);
  });

  test("passes over a link to a folder", () => {
    symlinkSync(tmpdir(), join(folder, "link"));

    expect(runMain(folder).exitCode).toBe(0);
  });

  test("fails when git cannot list the files", () => {
    rmSync(join(folder, ".git"), { recursive: true });

    expect(runMain(folder).exitCode).toBe(1);
  });
});
