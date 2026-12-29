import { describe, expect, test } from "bun:test";

import {
  agentLogPath,
  valueTablePath,
  workTreePath,
} from "@/server/application/run-paths";

describe("workTreePath", () => {
  test("puts the work tree under the folder of the run", () => {
    expect(workTreePath({ runs: "/data/runs" }, "run-1")).toBe(
      "/data/runs/run-1/worktree",
    );
  });
});

describe("valueTablePath", () => {
  test("puts the table under the folder of the run, outside the work tree", () => {
    expect(valueTablePath({ runs: "/data/runs" }, "run-1")).toBe(
      "/data/runs/run-1/value-table.md",
    );
  });
});

describe("agentLogPath", () => {
  test("puts the agent output under the folder of the run", () => {
    expect(agentLogPath({ runs: "/data/runs" }, "run-1")).toBe(
      "/data/runs/run-1/agent.jsonl",
    );
  });
});
