import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createReadAuditor } from "@/server/infrastructure/agent/read-audit";

let folder: string;
let work: string;
let outside: string;

beforeEach(() => {
  // macOS の一時フォルダは、リンクの先にある。実際の場所に直してから使う。
  folder = realpathSync(mkdtempSync(join(tmpdir(), "read-audit-")));
  work = join(folder, "work");
  outside = join(folder, "outside");
  mkdirSync(join(work, "src"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(work, "src", "a.ts"), "export {};");
  writeFileSync(join(outside, "token.txt"), "token");
  symlinkSync(outside, join(work, "link-to-outside"));
  symlinkSync(join(work, "src"), join(work, "link-to-src"));
  symlinkSync(join(folder, "loop"), join(folder, "loop"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function call(name: string, input: unknown): string {
  return JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "tool_use", id: "t", name, input }] },
  });
}

// 1回の呼び出しを数えた結果。
function audit(name: string, input: unknown, cwd = work) {
  const auditor = createReadAuditor(cwd);
  auditor.observe(call(name, input));
  return auditor.result();
}

const CONFINED = { reads: 1, unconfined: 0 };
const UNCONFINED = { reads: 1, unconfined: 1 };

describe("createReadAuditor", () => {
  test.each([
    [
      "a file in the worktree",
      "Read",
      () => ({ file_path: join(work, "src", "a.ts") }),
    ],
    [
      "a file that does not exist yet",
      "Read",
      () => ({ file_path: join(work, "src", "new", "b.ts") }),
    ],
    ["the root of the worktree", "Read", () => ({ file_path: work })],
    ["a relative file", "Read", () => ({ file_path: "src/a.ts" })],
    [
      "a path under a file inside",
      "Read",
      () => ({ file_path: join(work, "src", "a.ts", "x") }),
    ],
    [
      "a file behind a link to a folder inside",
      "Read",
      () => ({ file_path: join(work, "link-to-src", "a.ts") }),
    ],
    ["a search without a path", "Grep", () => ({ pattern: "x" })],
    ["a search with a null path", "Grep", () => ({ pattern: "x", path: null })],
    [
      "a search in a folder inside",
      "Grep",
      () => ({ pattern: "x", path: "src" }),
    ],
    ["a pattern without a path", "Glob", () => ({ pattern: "src/**/*.ts" })],
    ["a pattern of the whole worktree", "Glob", () => ({ pattern: "**/*.ts" })],
    [
      "a pattern with braces inside",
      "Glob",
      () => ({ pattern: "src/**/*.{ts,tsx}" }),
    ],
    ["a pattern that names a file", "Glob", () => ({ pattern: "src/a.ts" })],
    [
      "a pattern under a path inside",
      "Glob",
      () => ({ pattern: "*.ts", path: join(work, "src") }),
    ],
  ])("counts %s as confined", (_case, name, input) => {
    expect(audit(name, input())).toEqual(CONFINED);
  });

  test.each([
    [
      "a file outside",
      "Read",
      () => ({ file_path: join(outside, "token.txt") }),
    ],
    [
      "a file through a link to the outside",
      "Read",
      () => ({ file_path: join(work, "link-to-outside", "token.txt") }),
    ],
    [
      "a relative path that leaves the worktree",
      "Read",
      () => ({ file_path: "../outside/token.txt" }),
    ],
    [
      "a file under the home folder",
      "Read",
      () => ({ file_path: "~/.ssh/id_ed25519" }),
    ],
    [
      "a path in a loop of links",
      "Read",
      () => ({ file_path: join(folder, "loop", "x") }),
    ],
    ["a call without a path", "Read", () => ({})],
    ["a call whose path is not a string", "Read", () => ({ file_path: 3 })],
    ["a call whose input is not an object", "Read", () => "text"],
    ["a call whose input is null", "Read", () => null],
    ["a search outside", "Grep", () => ({ pattern: "x", path: outside })],
    [
      "a search in a folder through a link",
      "Grep",
      () => ({ pattern: "x", path: "link-to-outside" }),
    ],
    [
      "a search with a path that is not a string",
      "Grep",
      () => ({ pattern: "x", path: 7 }),
    ],
    [
      "a search under the home folder",
      "Grep",
      () => ({ pattern: "x", path: "~" }),
    ],
    [
      "a pattern of an absolute folder",
      "Glob",
      () => ({ pattern: `${outside}/*` }),
    ],
    [
      "a pattern of an absolute file",
      "Glob",
      () => ({ pattern: `${outside}/token.txt` }),
    ],
    [
      "a pattern that leaves by a parent folder",
      "Glob",
      () => ({ pattern: "../outside/*" }),
    ],
    [
      "a pattern that leaves after a wildcard",
      "Glob",
      () => ({ pattern: "src/**/../../../outside/*" }),
    ],
    [
      "a pattern that leaves in a brace",
      "Glob",
      () => ({ pattern: "{src,..}/*" }),
    ],
    [
      "a pattern with an absolute folder in a brace",
      "Glob",
      () => ({ pattern: `{src,${outside}}/*` }),
    ],
    [
      "a pattern under a link to the outside",
      "Glob",
      () => ({ pattern: "link-to-outside/*" }),
    ],
    [
      "a pattern under a path outside",
      "Glob",
      () => ({ pattern: "*", path: outside }),
    ],
    [
      "a pattern under a path that is not a string",
      "Glob",
      () => ({ pattern: "*", path: 1 }),
    ],
    ["a pattern that is not a string", "Glob", () => ({ pattern: 1 })],
    ["a pattern under the home folder", "Glob", () => ({ pattern: "~/*" })],
    ["a call without a pattern", "Glob", () => ({})],
  ])("counts %s as unconfined", (_case, name, input) => {
    expect(audit(name, input())).toEqual(UNCONFINED);
  });

  test("counts every read of a run", () => {
    const auditor = createReadAuditor(work);
    auditor.observe(call("Read", { file_path: join(work, "src", "a.ts") }));
    auditor.observe(call("Read", { file_path: join(outside, "token.txt") }));
    auditor.observe(call("Glob", { pattern: "**/*" }));

    expect(auditor.result()).toEqual({ reads: 3, unconfined: 1 });
  });

  test("does not count a tool that reads no file", () => {
    expect(audit("StructuredOutput", { file_path: "/etc/passwd" })).toEqual({
      reads: 0,
      unconfined: 0,
    });
  });

  test("does not count a line that carries no call", () => {
    const auditor = createReadAuditor(work);
    auditor.observe(JSON.stringify({ type: "system", subtype: "init" }));

    expect(auditor.result()).toEqual({ reads: 0, unconfined: 0 });
  });

  test("counts a line that cannot be read as unconfined", () => {
    const auditor = createReadAuditor(work);
    auditor.observe("not json");

    expect(auditor.result()).toEqual({ reads: 0, unconfined: 1 });
  });

  test("counts a read as unconfined when the worktree cannot be resolved", () => {
    expect(
      audit(
        "Read",
        { file_path: join(folder, "loop", "x") },
        join(folder, "loop"),
      ),
    ).toEqual(UNCONFINED);
  });

  test("counts a read of a worktree that does not exist as unconfined", () => {
    expect(
      audit(
        "Read",
        { file_path: join(outside, "token.txt") },
        join(folder, "gone"),
      ),
    ).toEqual(UNCONFINED);
  });
});
