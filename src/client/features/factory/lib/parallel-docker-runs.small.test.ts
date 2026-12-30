import { describe, expect, test } from "bun:test";

import {
  PARALLEL_DOCKER_RUNS_OPTIONS,
  parseParallelDockerRuns,
} from "@/client/features/factory/lib/parallel-docker-runs";
import { PARALLEL_DOCKER_RUNS } from "@/server/domain/factory-settings";

describe("PARALLEL_DOCKER_RUNS_OPTIONS", () => {
  test("lists the values of the server in its order", () => {
    expect(PARALLEL_DOCKER_RUNS_OPTIONS.map((option) => option.value)).toEqual([
      ...PARALLEL_DOCKER_RUNS,
    ]);
  });

  test("writes each choice as a count of items", () => {
    expect(PARALLEL_DOCKER_RUNS_OPTIONS.map((option) => option.label)).toEqual([
      "1件",
      "2件",
    ]);
  });
});

describe("parseParallelDockerRuns", () => {
  test("returns the number that the select returned", () => {
    expect(parseParallelDockerRuns("2")).toBe(2);
  });

  test("returns undefined for a number out of the list", () => {
    expect(parseParallelDockerRuns("3")).toBeUndefined();
  });

  test("returns undefined for a word that is not a number", () => {
    expect(parseParallelDockerRuns("two")).toBeUndefined();
  });
});
