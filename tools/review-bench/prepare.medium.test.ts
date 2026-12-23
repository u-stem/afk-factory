import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  createRepository,
  type TestRepository,
} from "@tools/mutation/repository.test-support";

import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";

import { prepareProblem, preparePromptTree, resolveCommit } from "./prepare";
import type { Problem } from "./problems";

const TIMEOUT_MS = 20_000;

let repository: TestRepository;
let head: string;

beforeEach(async () => {
  repository = await createRepository(
    { "src/a.ts": "old\n", "src/same.ts": "same\n" },
    { "src/a.ts": "new\n", "tools/review-bench/problems.ts": "the answer\n" },
  );
  head = repository.git("rev-parse", "HEAD").trim();
});

afterEach(() => repository.remove());

function context() {
  const folder = join(dirname(repository.root), "prepared");
  mkdirSync(folder, { recursive: true });
  return { root: repository.root, folder, registry: createProcessRegistry() };
}

function problem(): Problem {
  return {
    pr: 1,
    base: repository.base,
    head,
    title: "",
    description: "",
    everyday: true,
    defects: [],
  };
}

describe("prepareProblem", () => {
  test(
    "gives only the files of the commit, without the history and the answers",
    async () => {
      const { cwd } = await prepareProblem(context(), problem());

      expect(readdirSync(cwd).toSorted()).toEqual(["src", "tools"]);
      expect(readFileSync(join(cwd, "src/a.ts"), "utf8")).toBe("new\n");
      expect(existsSync(join(cwd, "tools/review-bench"))).toBe(false);
    },
    TIMEOUT_MS,
  );

  test(
    "writes the change as a patch outside the folder",
    async () => {
      // 差分の形を変える、利用者の設定。
      repository.git("config", "color.ui", "always");
      const { cwd, patchPath } = await prepareProblem(context(), problem());
      const patch = readFileSync(patchPath, "utf8");

      expect(patchPath.startsWith(`${cwd}/`)).toBe(false);
      expect(patch).toStartWith("diff --git a/src/a.ts b/src/a.ts\n");
      expect(patch).toContain("-old\n+new\n");
      expect(patch).not.toContain("the answer");
    },
    TIMEOUT_MS,
  );
});

describe("resolveCommit", () => {
  test(
    "rejects a commit that is not in the history",
    async () => {
      await expect(resolveCommit(context(), "0".repeat(40))).rejects.toThrow(
        "The commit is not in the history",
      );
    },
    TIMEOUT_MS,
  );
});

describe("preparePromptTree", () => {
  test(
    "links the dependencies into the tree of the commit",
    async () => {
      const tree = await preparePromptTree(
        context(),
        repository.base,
        join(repository.root, "src"),
      );

      expect(readFileSync(join(tree, "src/a.ts"), "utf8")).toBe("old\n");
      expect(readdirSync(join(tree, "node_modules")).toSorted()).toEqual([
        "a.ts",
        "same.ts",
      ]);
    },
    TIMEOUT_MS,
  );
});
