import { describe, expect, test } from "bun:test";

import {
  changedNames,
  joinNameUses,
  NAME_USE_LIMITS,
  type NameUse,
  pickNameUses,
} from "@/server/domain/name-uses";

// ファイル1つの差分を作る。`header` は、hunk の見出しの後ろに git が付ける、直前の宣言の行。
function diffOf(path: string, lines: readonly string[], header = ""): string {
  const count = (mark: string) =>
    lines.filter((line) => !line.startsWith(mark)).length;
  return [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${count("+")} +1,${count("-")} @@ ${header}`,
    ...lines,
    "",
  ].join("\n");
}

describe("changedNames", () => {
  test.each([
    ["export function isReady(item: Item) {", "isReady"],
    ["export async function* readAll() {", "readAll"],
    ["export const LIMITS = {", "LIMITS"],
    ["export default class Store {", "Store"],
    ["export type Item = {", "Item"],
    ["def read_all(path):", "read_all"],
    ["func (s *Store) ReadAll() error {", "ReadAll"],
    ["pub(crate) fn read_all() {", "read_all"],
    ["public static final class Store {", "Store"],
    ["    def read_all(self):", "read_all"],
  ])("reads the name of a changed declaration (%s)", (line, name) => {
    expect(
      changedNames(diffOf("src/a.ts", [`-${line}`, `+${line} // changed`]))
        .names,
    ).toEqual([name]);
  });

  test("names the declaration that a changed line belongs to", () => {
    const diff = diffOf(
      "src/a.ts",
      ["   const a = 1;", "-  return a;", "+  return a + 1;"],
      "export function total() {",
    );

    expect(changedNames(diff).names).toEqual(["total"]);
  });

  test("moves on to a declaration that starts within the hunk", () => {
    const diff = diffOf(
      "src/a.ts",
      ["   return 1;", " }", " function second() {", "+  log();"],
      "function first() {",
    );

    expect(changedNames(diff).names).toEqual(["second"]);
  });

  test("puts the name with the most changed lines first", () => {
    const diff = [
      diffOf("src/a.ts", ["+  one();"], "function small() {"),
      diffOf("src/b.ts", ["+  one();", "+  two();"], "function large() {"),
    ].join("");

    expect(changedNames(diff).names).toEqual(["large", "small"]);
  });

  test("reads the names of a file that was deleted", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "deleted file mode 100644",
      "--- a/src/a.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-export const GONE = 1;",
      "",
    ].join("\n");

    expect(changedNames(diff).names).toEqual(["GONE"]);
  });

  test.each([
    ["a local variable", "src/a.ts", "-  const total = 1;"],
    ["a line outside any declaration", "src/a.ts", '+import a from "a";'],
    ["a name too short to search for", "src/a.ts", "-const id = 1;"],
    ["a test", "src/a.small.test.ts", "-const FIXTURE = 1;"],
    ["a document", "docs/a.md", "-const SAMPLE = 1;"],
    ["data", "data.json", "-const SAMPLE = 1;"],
  ])("leaves out %s", (_case, path, line) => {
    expect(changedNames(diffOf(path, [line])).names).toEqual([]);
  });

  test("does not take a declaration for changed when another one follows it", () => {
    const diff = diffOf("src/a.ts", [
      " function untouched() {",
      "   return 1;",
      " }",
      "+",
      "+/** A new one. */",
      "+function added() {",
      "+  return 2;",
      "+}",
    ]);

    expect(changedNames(diff).names).toEqual([]);
  });

  test.each([
    "",
    "// note",
    "/** Doc. */",
    " * More.",
    " */",
    "# note",
    '@app.route("/")',
    "  @cached",
    "@Component({",
  ])(
    "does not count a line that may belong to the next declaration (%p)",
    (line) => {
      const diff = diffOf("src/a.ts", [`+${line}`], "function first() {");

      expect(changedNames(diff).names).toEqual([]);
    },
  );

  test("counts a field that follows a decorator in the same line", () => {
    const diff = diffOf(
      "src/a.ts",
      ["-  @Column() email: string;", "+  @Column() email: number;"],
      "export class User {",
    );

    expect(changedNames(diff).names).toEqual(["User"]);
  });

  test("keeps the declaration over a signature that spans lines", () => {
    const diff = diffOf("src/a.ts", [
      " function first(",
      "   a: string,",
      " ): string {",
      "+  log(a);",
    ]);

    expect(changedNames(diff).names).toEqual(["first"]);
  });

  test("leaves out a line after the end of the declaration", () => {
    const diff = diffOf("src/a.ts", [" };", "+run();"], "const LIMITS = {");

    expect(changedNames(diff).names).toEqual([]);
  });

  test("takes at most as many names as are searched", () => {
    const lines = Array.from(
      { length: NAME_USE_LIMITS.searched + 1 },
      (_, index) => `-const NAME_${index} = 1;`,
    );

    expect(changedNames(diffOf("src/a.ts", lines)).names).toHaveLength(
      NAME_USE_LIMITS.searched,
    );
  });

  test("leaves out a hunk that names no file", () => {
    expect(
      changedNames("@@ -1 +1 @@\n-const FIRST = 1;\n+const FIRST = 2;\n").names,
    ).toEqual([]);
  });

  test("gives the paths of every file whose lines changed", () => {
    const diff = [
      diffOf("src/a.ts", ["+log();"]),
      diffOf("docs/a.md", ["+text"]),
    ].join("");

    expect([...changedNames(diff).paths]).toEqual(["src/a.ts", "docs/a.md"]);
  });

  test("does not take a changed line that looks like a header for a file", () => {
    const diff = diffOf("src/a.ts", [
      " const FIRST = 1;",
      "+++ b/docs/a.md",
      "-const SECOND = 1;",
    ]);

    expect(changedNames(diff).names).toEqual(["FIRST", "SECOND"]);
  });
});

function use(name: string, path: string, line = 1): NameUse {
  return { name, path, line };
}

const changed = (names: readonly string[], ...paths: readonly string[]) => ({
  names,
  paths: new Set(paths),
});

const WIDE = Array.from({ length: NAME_USE_LIMITS.files + 1 }, (_, index) =>
  use("item", `src/${index}.ts`),
);

describe("pickNameUses", () => {
  test("keeps the uses in files that the change did not touch", () => {
    const picked = pickNameUses(changed(["isReady"], "src/a.ts"), [
      use("isReady", "src/a.ts"),
      use("isReady", "src/b.ts", 7),
    ]);

    expect(picked).toEqual({
      names: [
        { name: "isReady", places: [{ path: "src/b.ts", line: 7 }], more: 0 },
      ],
      omitted: [],
    });
  });

  test.each([
    ["a test", "src/b.small.test.ts"],
    ["a document", "docs/b.md"],
  ])("leaves out %s, which the checks or the reader cover", (_case, path) => {
    expect(
      pickNameUses(changed(["isReady"]), [use("isReady", path)]),
    ).toBeNull();
  });

  test("keeps a use in an e2e test, which the checks may not run", () => {
    expect(
      pickNameUses(changed(["isReady"]), [use("isReady", "e2e/b.e2e.ts")])
        ?.names,
    ).toHaveLength(1);
  });

  test("gives the first line of each file, and counts the others", () => {
    const picked = pickNameUses(changed(["isReady"]), [
      use("isReady", "src/b.ts", 7),
      use("isReady", "src/b.ts", 9),
      use("isReady", "src/c.ts", 2),
    ]);

    expect(picked?.names).toEqual([
      {
        name: "isReady",
        places: [
          { path: "src/b.ts", line: 7 },
          { path: "src/c.ts", line: 2 },
        ],
        more: 1,
      },
    ]);
  });

  test("keeps a name used in as many files as the limit", () => {
    const picked = pickNameUses(changed(["item"]), WIDE.slice(1));

    expect(picked?.names.map(({ name }) => name)).toEqual(["item"]);
  });

  test("leaves out a name used in more files than the limit, and tells its name", () => {
    const picked = pickNameUses(changed(["item", "isReady"]), [
      ...WIDE,
      use("isReady", "src/b.ts"),
    ]);

    expect([picked?.names.map(({ name }) => name), picked?.omitted]).toEqual([
      ["isReady"],
      ["item"],
    ]);
  });

  test("tells the names when every one is used too widely", () => {
    expect(pickNameUses(changed(["item"]), WIDE)).toEqual({
      names: [],
      omitted: ["item"],
    });
  });

  test("keeps the first names up to the limit, and tells the names of the others", () => {
    const names = Array.from(
      { length: NAME_USE_LIMITS.names + 3 },
      (_, index) => `name${index}`,
    );

    const picked = pickNameUses(
      changed(names),
      names.map((name) => use(name, "src/b.ts")),
    );

    expect([picked?.names.map(({ name }) => name), picked?.omitted]).toEqual([
      names.slice(0, NAME_USE_LIMITS.names),
      names.slice(NAME_USE_LIMITS.names),
    ]);
  });
});

describe("joinNameUses", () => {
  const found = (name: string, ...paths: readonly string[]) =>
    pickNameUses(
      changed([name]),
      paths.map((path) => use(name, path)),
    );

  test("joins the names of every change, and the files of a name that two changed", () => {
    expect(
      joinNameUses([
        found("isReady", "src/a.ts", "src/b.ts"),
        null,
        found("isReady", "src/b.ts", "src/c.ts"),
        found("item", "src/d.ts"),
      ]),
    ).toEqual({
      names: [
        {
          name: "isReady",
          places: ["src/a.ts", "src/b.ts", "src/c.ts"].map((path) => ({
            path,
            line: 1,
          })),
          more: 0,
        },
        { name: "item", places: [{ path: "src/d.ts", line: 1 }], more: 0 },
      ],
      omitted: [],
    });
  });

  test("tells only the names over the limit, and those left out before", () => {
    const names = Array.from(
      { length: NAME_USE_LIMITS.names + 1 },
      (_, index) => `name${index}`,
    );

    const joined = joinNameUses([
      pickNameUses(changed(["item"]), WIDE),
      ...names.map((name) => found(name, "src/b.ts")),
    ]);

    expect([joined?.names.length, joined?.omitted]).toEqual([
      NAME_USE_LIMITS.names,
      ["item", `name${NAME_USE_LIMITS.names}`],
    ]);
  });

  test("does not call a name left out when another change hands its places", () => {
    expect(
      joinNameUses([
        pickNameUses(changed(["item"]), WIDE),
        found("item", "src/b.ts"),
      ])?.omitted,
    ).toEqual([]);
  });

  test("has nothing when no change has a use", () => {
    expect(joinNameUses([null])).toBeNull();
  });
});
