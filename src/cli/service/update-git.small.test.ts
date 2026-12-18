import { describe, expect, test } from "bun:test";

import { commitOfTag, type Git, readHead } from "@/cli/service/update-git";

// git の出力が、想定と違うときの、読み方の確かめ。本物の git は動かさない。

const COMMIT = "ab".repeat(20);

// 引数の先頭の動詞ごとに、答えを決める偽の git。
function fakeGit(
  answers: Readonly<Record<string, { code: number; stdout: string }>>,
): Git {
  return async (args) => answers[args[0] ?? ""];
}

describe("commitOfTag", () => {
  test("does not take an output that is not a commit", async () => {
    const git = fakeGit({ "rev-parse": { code: 0, stdout: "refs/tags/x\n" } });

    expect(await commitOfTag(git, "v1.0.0")).toBeUndefined();
  });
});

describe("readHead", () => {
  test("leaves out the tag when the tags cannot be read", async () => {
    const git = fakeGit({
      "rev-parse": { code: 0, stdout: `${COMMIT}\n` },
      tag: { code: 128, stdout: "" },
      "symbolic-ref": { code: 0, stdout: "main\n" },
    });

    expect((await readHead(git)).tag).toBeUndefined();
  });

  test("takes a detached head when git cannot name the branch", async () => {
    const git = fakeGit({
      "rev-parse": { code: 0, stdout: `${COMMIT}\n` },
      tag: { code: 0, stdout: "v1.0.0\n" },
      "symbolic-ref": { code: 1, stdout: "" },
    });

    expect((await readHead(git)).branch).toBeUndefined();
  });
});
