import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import type { ReplaceableMutant } from "./exclude";
import {
  createRepository,
  type TestRepository,
} from "./repository.test-support";
import { prepareChecks, startTypecheck } from "./typecheck";

// 本物の tsc を、小さなリポジトリで流す。

const SOURCE = "a.ts";
const TSCONFIG = JSON.stringify({
  compilerOptions: {
    strict: true,
    noUnusedLocals: true,
    moduleDetection: "force",
    types: [],
  },
  files: [SOURCE],
});

let repository: TestRepository;
let workDir: string;

async function prepare(source: string, signal = new AbortController().signal) {
  repository = await createRepository(
    { "tsconfig.json": TSCONFIG },
    { [SOURCE]: source },
  );
  workDir = join(dirname(repository.root), "work");
  mkdirSync(workDir);
  const archive = join(workDir, "head.tar");
  repository.git("archive", "--format=tar", "-o", archive, "HEAD");
  return prepareChecks({
    root: repository.root,
    archive,
    workDir,
    start: startTypecheck,
    signal,
  });
}

// 1行目の `start` 列から `end` 列の手前までを置き換える変異。
function mutantOf(
  start: number,
  end: number,
  replacement: string,
): ReplaceableMutant {
  return {
    status: "Survived",
    mutatorName: "Regex",
    replacement,
    location: {
      start: { line: 1, column: start },
      end: { line: 1, column: end },
    },
  };
}

afterEach(() => repository.remove());

describe("prepareChecks", () => {
  test("gives no checks when the types are wrong without any mutant", async () => {
    expect(await prepare('export const a: number = "";\n')).toEqual([]);
  });

  test("gives no checks after the signal", async () => {
    expect(await prepare("export {};\n", AbortSignal.abort())).toEqual([]);
  });
});

describe("a check of a mutant inside an optional chain", () => {
  test("passes when the rest of the chain is still skipped", async () => {
    const source =
      "export const f = (a?: { b: string }) => a?.b.trim().slice(1);\n";
    const [check] = await prepare(source);
    const start = source.indexOf("a?.b") + 1;
    const mutant = mutantOf(start, start + "a?.b.trim()".length, "a?.b");
    expect(
      await check?.(SOURCE, { ...mutant, mutatorName: "MethodExpression" }),
    ).toBe("passed");
  });
});

describe("a check", () => {
  // `1` は、1行目の26列目にある。
  const LINE = "export const a: number = 1;\n";
  let checks: Awaited<ReturnType<typeof prepareChecks>>;

  beforeEach(async () => {
    checks = await prepare(LINE);
  });

  test("tells a type error from a valid mutant, one after another", async () => {
    const [check] = checks;
    expect([
      await check?.(SOURCE, mutantOf(26, 27, '""')),
      await check?.(SOURCE, mutantOf(26, 27, "2")),
      await check?.(SOURCE, mutantOf(1, 7, "")),
    ]).toEqual(["caught", "passed", "caught"]);
  });

  test("puts the file back", async () => {
    await checks[0]?.(SOURCE, mutantOf(26, 27, '""'));
    expect(await Bun.file(join(workDir, "tree-0", SOURCE)).text()).toBe(LINE);
  });
});
