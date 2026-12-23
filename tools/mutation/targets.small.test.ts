import { describe, expect, test } from "bun:test";

import { mutateRanges, selectTargets } from "./targets";

const TARGET = "src/server/domain/a.ts";

function changed(...paths: string[]) {
  return new Map(paths.map((path) => [path, new Set([1])] as const));
}

describe("selectTargets", () => {
  test("mutates a changed file of the server", () => {
    const { lines } = selectTargets(changed(TARGET), [], new Set());
    expect([...lines.keys()]).toEqual([TARGET]);
  });

  test.each([
    ["src/server/main.ts"],
    ["src/server/application/ports/clock.ts"],
    ["src/server/infrastructure/db/migrations/0001.ts"],
    ["src/server/domain/a.small.test.ts"],
    ["src/server/domain/a.test-support.ts"],
    ["src/server/infrastructure/betterleaks/rules.toml"],
    ["src/client/main.ts"],
    ["tools/x/src/server/a.ts"],
  ])("does not mutate %s", (path) => {
    expect(selectTargets(changed(path), [], new Set()).lines.size).toBe(0);
  });

  test("runs only the tests with the same name in the same folder", () => {
    const files = new Set([
      "src/server/domain/a.small.test.ts",
      "src/server/domain/a.medium.test.ts",
      "src/server/domain/a-b.small.test.ts",
      "src/server/application/a.small.test.ts",
    ]);
    expect(selectTargets(changed(TARGET), [], files).testFiles).toEqual([
      "src/server/domain/a.medium.test.ts",
      "src/server/domain/a.small.test.ts",
    ]);
  });

  test("runs the changed tests, but no other changed file", () => {
    const changedFiles = [
      TARGET,
      "src/client/view.small.test.tsx",
      "e2e/flow.spec.ts",
      "tools/x/b.medium.test.ts",
      "tools/x/b.test-support.ts",
    ];
    expect(
      selectTargets(changed(TARGET), changedFiles, new Set()).testFiles,
    ).toEqual(["src/client/view.small.test.tsx", "tools/x/b.medium.test.ts"]);
  });

  test("does not run the changed test of the architecture", () => {
    const changedFiles = [
      "src/architecture.medium.test.ts",
      "src/server/domain/a.small.test.ts",
    ];
    expect(
      selectTargets(changed(TARGET), changedFiles, new Set()).testFiles,
    ).toEqual(["src/server/domain/a.small.test.ts"]);
  });

  test("does not run the changed test that reads the commit of this repository", () => {
    const changedFiles = [
      "src/cli/version.medium.test.ts",
      "src/cli/version-parity.small.test.ts",
      "tools/review-bench/problems.medium.test.ts",
    ];
    expect(
      selectTargets(changed(TARGET), changedFiles, new Set()).testFiles,
    ).toEqual(["src/cli/version-parity.small.test.ts"]);
  });

  test("lists a changed neighbor once", () => {
    const neighbor = "src/server/domain/a.small.test.ts";
    expect(
      selectTargets(changed(TARGET), [neighbor], new Set([neighbor])).testFiles,
    ).toEqual([neighbor]);
  });
});

describe("mutateRanges", () => {
  test("joins consecutive lines and splits at gaps", () => {
    expect(mutateRanges(new Map([[TARGET, new Set([9, 3, 4, 5])]]))).toEqual([
      `${TARGET}:3-5`,
      `${TARGET}:9-9`,
    ]);
  });
});
