import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  checkCommitSignature,
  COMMIT_TRAILER,
  hasCommitSignature,
} from "@/server/domain/commit-signature";
import {
  runTestGit,
  testGitEnv,
} from "@/server/infrastructure/git/test-git.test-support";

// 署名の決まりは domain にある。ここでは、本物の git がメッセージを整えた後も、署名の照合が通ることを確かめる。

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "commit-signature-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function git(args: readonly string[], stdin?: string): string {
  return runTestGit(args, { cwd: folder, env: testGitEnv(folder), stdin });
}

// 保存する形に整えた署名。断られたら、試験を止める。
function saved(input: string): string {
  const checked = checkCommitSignature(input, "commitSignature");
  if (!checked.ok) throw new Error(JSON.stringify(checked.errors));
  return checked.value;
}

describe("a saved signature in a real commit", () => {
  test.each([
    ["the default", COMMIT_TRAILER],
    ["spaces at the end of the lines", "Made by the factory  \r\nBy: A \r\n"],
    ["full-width spaces at the end of a line", "工場が作成\u3000\nBy: A"],
    // macOS の git は、引数の文だけを、合成済みの文字に直す。
    ["a letter apart from its mark", "か\u3099工場が作成\nBy: A"],
    ["empty lines around and between", "\n\nFirst\n\n \n\nSecond\n\n"],
    ["spaces at the start of the lines", "  First\n    Second"],
    ["a line that starts with #", "# Made by the factory\nBy: A"],
    ["10 lines", Array.from({ length: 10 }, (_, i) => `Line ${i}`).join("\n")],
  ])("is still found after git tidies the message (%s)", (_case, input) => {
    const signature = saved(input);
    git(["init", "--quiet"]);

    // 1つ目は標準入力から、2つ目は引数から渡す。git の空白の整え方は、どちらも同じである。
    git(
      ["commit", "--quiet", "--allow-empty", "--file=-"],
      `feat: a\n\n\n${signature}\n\n\n`,
    );
    git([
      "commit",
      "--quiet",
      "--allow-empty",
      "-m",
      "feat: b",
      "-m",
      signature,
    ]);

    const messages = git(["log", "--format=%B%x00"]).split("\0").slice(0, 2);
    expect(
      messages.map((message) => hasCommitSignature(message, signature)),
    ).toEqual([true, true]);
  });
});
