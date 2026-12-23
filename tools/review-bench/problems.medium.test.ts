import { describe, expect, test } from "bun:test";

import { PROBLEMS } from "./problems";

// このリポジトリの履歴を読む。浅い複製では落ちる。

function git(...args: string[]) {
  return Bun.spawnSync(["git", ...args], { cwd: import.meta.dir });
}

describe("the commits of the problems", () => {
  test.each(PROBLEMS.map((problem) => [problem.head, problem] as const))(
    "%s changes something and has the files of its defects",
    (_head, { base, head, defects }) => {
      expect(git("merge-base", "--is-ancestor", base, head).exitCode).toBe(0);
      expect(git("diff", "--quiet", base, head).exitCode).toBe(1);
      // 変更が、変えていないファイルを誤りにすることもあるので、差分に入っているかは確かめない。
      for (const { file } of defects) {
        expect(git("cat-file", "-e", `${head}:${file}`).exitCode).toBe(0);
      }
    },
    20_000,
  );
});
