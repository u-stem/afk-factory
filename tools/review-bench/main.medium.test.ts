import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { type BenchResult, writeResult } from "./result";

const MAIN = join(import.meta.dir, "main.ts");
const TIMEOUT_MS = 20_000;

const RESULT: BenchResult = {
  startedAt: "2026-12-23T00:00:00.000Z",
  judgeModel: "sonnet",
  arms: {
    A: { prompts: "commit abc", model: null },
    B: { prompts: "the working tree", model: null },
  },
  runs: (["A", "B"] as const).map((arm) => ({
    arm,
    round: 1,
    pr: 1,
    head: "h1",
    status: "reviewed",
    reason: null,
    defects: [{ id: "1-a", hit: false, evidence: [], reason: "" }],
    findings: [],
    reviewCostUsd: 1,
    judgeCostUsd: 0,
    costEstimated: false,
    outsideReads: 0,
    unconfirmedReads: 0,
    models: [],
  })),
};

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "review-bench-main-"));
});

afterEach(() => rmSync(folder, { recursive: true, force: true }));

function runMain(...args: string[]) {
  placeFakeCommand(
    join(folder, "claude"),
    `echo started > '${folder}/started'`,
  );
  const result = Bun.spawnSync([process.execPath, MAIN, ...args], {
    env: {
      ...process.env,
      PATH: `${folder}${delimiter}${process.env.PATH ?? ""}`,
    },
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
    started: existsSync(join(folder, "started")),
  };
}

describe("review:bench --tally", () => {
  test(
    "counts a hit that a person corrected, without starting claude",
    async () => {
      const file = join(folder, "result.json");
      writeResult(file, RESULT);
      const before = runMain("--tally", file);
      const text = await Bun.file(file).text();
      await Bun.write(file, text.replace('"hit": false', '"hit": true'));
      const after = runMain("--tally", file);

      expect(before.stdout).toMatch(/^A +0 of 1 judged/m);
      expect(after.stdout).toMatch(/^A +1 of 1 judged/m);
      expect(after.stdout).toMatch(/^B +0 of 1 judged/m);
      expect([before.started, after.started]).toEqual([false, false]);
    },
    TIMEOUT_MS,
  );

  test(
    "fails on a file that is not in the form",
    async () => {
      const file = join(folder, "result.json");
      await Bun.write(file, "{}");
      const { exitCode, stderr } = runMain("--tally", file);

      expect(exitCode).toBe(1);
      expect(stderr).toContain("The result file is not in the form");
    },
    TIMEOUT_MS,
  );
});
