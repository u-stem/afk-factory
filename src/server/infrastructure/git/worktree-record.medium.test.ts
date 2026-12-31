import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  objectFormatOf,
  readHead,
  readRef,
} from "@/server/infrastructure/git/worktree-record";

const SHA = "a".repeat(40);
const LONG_SHA = "b".repeat(64);
const REF = "refs/heads/feature/a";

let folder: string;
const put = (path: string, text: string) => {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), text);
};
const failure = async (promise: Promise<unknown>) => {
  try {
    return await promise;
  } catch (error) {
    return String(error);
  }
};

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "worktree-record-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe("readHead", () => {
  test.each([
    ["a branch", `ref: ${REF}\n`, { ref: REF }],
    ["a commit", `${SHA}\n`, { sha: SHA }],
  ])("reads %s", async (_what, text, expected) => {
    put("HEAD", text);

    expect(await readHead(folder)).toEqual(expected);
  });

  test("throws when it is gone", async () => {
    expect(await failure(readHead(folder))).toBe(
      "Error: the HEAD of the worktree cannot be read",
    );
  });

  // 作業のコマンドが、読めない場所へのリンクに替えていることがある。
  test("does not follow a link", async () => {
    put("other", `${SHA}\n`);
    symlinkSync(join(folder, "other"), join(folder, "HEAD"));

    expect(await failure(readHead(folder))).toContain("ELOOP");
  });
});

describe("readRef", () => {
  test("reads the file of the ref before the packed one", async () => {
    put("packed-refs", `# pack-refs\n${LONG_SHA} ${REF}\n`);
    put(REF, `${SHA}\n`);

    expect(await readRef(folder, REF)).toBe(SHA);
  });

  test("reads a packed ref by its whole name", async () => {
    put(
      "packed-refs",
      `# pack-refs\n${LONG_SHA} refs/remotes/x ${REF}\n${SHA} ${REF}\n`,
    );

    expect(await readRef(folder, REF)).toBe(SHA);
  });

  test.each<[string, () => void, string]>([
    ["there is none", () => {}, REF],
    ["it points to another ref", () => put(REF, "ref: refs/heads/main\n"), REF],
    // `feature/a` を、`feature/a/b` か `feature` に変えると、こうなる。
    ["its name became a folder", () => put(`${REF}/b`, `${SHA}\n`), REF],
    [
      "its folder became another ref",
      () => put("refs/heads/feature", `${SHA}\n`),
      REF,
    ],
    [
      "the name leads out of the clone",
      () => put("out", `${SHA}\n`),
      "refs/../out",
    ],
  ])("returns undefined when %s", async (_when, arrange, ref) => {
    arrange();

    expect(await readRef(folder, ref)).toBeUndefined();
  });
});

describe("objectFormatOf", () => {
  test.each([
    ["sha1", `${SHA} ${REF}\n`],
    ["sha256", `${LONG_SHA} ${REF}\n`],
  ] as const)("tells %s by the length", async (format, text) => {
    put("packed-refs", text);

    expect(await objectFormatOf(folder)).toBe(format);
  });

  test("takes sha1 without packed refs", async () => {
    expect(await objectFormatOf(folder)).toBe("sha1");
  });
});
