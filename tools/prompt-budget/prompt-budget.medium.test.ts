import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { LIMITS } from "./limits";
import { NOT_PROMPTS, PROMPT_PARTS } from "./parts";
import { PROMPT_TARGETS } from "./prompt-targets";
import {
  literalLaunches,
  misplacedPrompts,
  type SourceFile,
  staleNames,
  staleWrappers,
  unregisteredPrompts,
} from "./registration";
import { budgetsOf, overLimitMessages } from "./report";
import { STANDARD_SAMPLE } from "./sample";
import { findStageFiles, STAGE_FILES } from "./stage-files";
import { measureSampled, measureStageFiles } from "./targets";

const REPOSITORY_ROOT = join(import.meta.dir, "../..");

// サーバーの、テストでないソース。
const serverFiles: readonly SourceFile[] = await Promise.all(
  Array.from(new Bun.Glob("src/server/**/*.ts").scanSync(REPOSITORY_ROOT))
    .filter((path) => !/\.(?:test|test-support)\.ts$/.test(path))
    .toSorted()
    .map(async (path) => ({
      path,
      text: await Bun.file(join(REPOSITORY_ROOT, path)).text(),
    })),
);

const registered = new Set([
  ...Object.keys(PROMPT_TARGETS),
  ...Object.keys(PROMPT_PARTS),
]);

describe("the limits of the instructions", () => {
  test("hold for every prompt made from the sample", () => {
    expect(
      overLimitMessages(budgetsOf(measureSampled(STANDARD_SAMPLE), LIMITS)),
    ).toEqual([]);
  });

  test("hold for every Markdown file of the factory stage", async () => {
    expect(
      overLimitMessages(budgetsOf(await measureStageFiles(), LIMITS)),
    ).toEqual([]);
  });
});

describe("the measured targets", () => {
  test("cover every export of the prompt files", () => {
    expect(unregisteredPrompts(serverFiles, registered)).toEqual([]);
  });

  test("name only exports that exist", () => {
    expect(staleNames(serverFiles, registered)).toEqual([]);
  });

  test("cover every Markdown file of the factory stage", () => {
    // 足りないときは、`stage-files.ts` の `STAGE_FILES` に足し、上限を `limits.ts` に書く。
    expect(findStageFiles()).toEqual([...STAGE_FILES].toSorted());
  });

  test("miss no prompt that is exported outside the prompt files", () => {
    expect(
      misplacedPrompts(serverFiles, new Set(Object.keys(NOT_PROMPTS))),
    ).toEqual([]);
  });

  test("miss no text that is written at a launch", () => {
    expect(literalLaunches(serverFiles)).toEqual([]);
  });

  test("name only launch wrappers that take the prompt at the written place", () => {
    expect(staleWrappers(serverFiles)).toEqual([]);
  });
});

describe("bun run prompt:sizes", () => {
  const { exitCode, stdout } = Bun.spawnSync(
    [process.execPath, "run", "prompt:sizes"],
    { cwd: REPOSITORY_ROOT },
  );
  const names = stdout
    .toString()
    .split("\n")
    .map((line) => line.split(" ")[0]);

  test("succeeds", () => {
    expect(exitCode).toBe(0);
  });

  test("lists every target and CLAUDE.md", () => {
    expect(names).toEqual(
      expect.arrayContaining([...Object.keys(LIMITS), "CLAUDE.md"]),
    );
  });
});
