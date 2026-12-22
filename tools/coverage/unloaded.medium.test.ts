import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { findUnloadedFiles } from "./unloaded";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(realpathSync(tmpdir()), "afk-unloaded-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function add(path: string, content = "export const value = 1;\n") {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

describe("findUnloadedFiles", () => {
  test("lists the files that were not loaded, in the order of the paths", async () => {
    add("src/b.ts");
    add("src/a/view.tsx", "export const view = <div />;\n");
    add("src/loaded.ts");

    const found = await findUnloadedFiles(
      root,
      new Set([join(root, "src/loaded.ts")]),
    );

    expect(found).toEqual(["src/a/view.tsx", "src/b.ts"]);
  });

  test.each([
    ["a test", "src/a.small.test.ts"],
    ["a test support file", "src/a.test-support.ts"],
    ["a generated component", "src/client/components/ui/button.tsx"],
    ["a screen component", "src/client/features/a/components/list.tsx"],
    ["not a script", "src/styles.css"],
    ["outside src", "tools/a.ts"],
  ])("leaves out %s", async (_case, path) => {
    add(path);

    expect(await findUnloadedFiles(root, new Set())).toEqual([]);
  });

  test("lists a file of the screen that is not a component", async () => {
    add("src/client/features/a/lib/rows.ts");

    expect(await findUnloadedFiles(root, new Set())).toEqual([
      "src/client/features/a/lib/rows.ts",
    ]);
  });

  test.each([
    ["types and interfaces", "export type A = string;\ninterface B {}\n"],
    [
      "type-only imports",
      'import type { A } from "./a";\nexport type B = A;\n',
    ],
    ["type-only exports", 'export type { A } from "./a";\n'],
    ["ambient declarations", 'declare module "*.css";\n'],
  ])("leaves out a file that holds only %s", async (_case, content) => {
    add("src/types.ts", content);

    expect(await findUnloadedFiles(root, new Set())).toEqual([]);
  });

  test("lists a file that only re-exports values", async () => {
    add("src/index.ts", 'export { value } from "./value";\n');

    expect(await findUnloadedFiles(root, new Set())).toEqual(["src/index.ts"]);
  });
});
