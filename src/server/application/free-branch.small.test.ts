import { describe, expect, test } from "bun:test";

import { firstFreeBranch } from "@/server/application/free-branch";

const NAME = (attempt: number) => (attempt === 1 ? "b" : `b-${attempt}`);

// 取られているブランチを決め、調べた名前を覚える git。
function setUp(taken: readonly string[]) {
  const asked: string[] = [];
  const git = {
    branchTaken: async (repository: string, branch: string) => {
      asked.push(`${repository} ${branch}`);
      return taken.includes(branch);
    },
  };
  return { git, asked };
}

describe("firstFreeBranch", () => {
  test("returns the first candidate when it is free", async () => {
    const { git } = setUp([]);

    expect(await firstFreeBranch(git, "acme/web", NAME, 1)).toBe("b");
  });

  test("skips the candidates that are taken", async () => {
    const { git } = setUp(["b", "b-2"]);

    expect(await firstFreeBranch(git, "acme/web", NAME, 1)).toBe("b-3");
  });

  test("does not try the numbers below the first one", async () => {
    const { git } = setUp([]);

    expect(await firstFreeBranch(git, "acme/web", NAME, 3)).toBe("b-3");
  });

  test("asks the repository for each candidate in order", async () => {
    const { git, asked } = setUp(["b"]);

    await firstFreeBranch(git, "acme/web", NAME, 1);

    expect(asked).toEqual(["acme/web b", "acme/web b-2"]);
  });
});
