import { describe, expect, test } from "bun:test";

import { workTreePath } from "@/server/application/run-paths";

describe("workTreePath", () => {
  test("puts the work tree under the folder of the run", () => {
    expect(workTreePath({ runs: "/data/runs" }, "run-1")).toBe(
      "/data/runs/run-1/worktree",
    );
  });
});
