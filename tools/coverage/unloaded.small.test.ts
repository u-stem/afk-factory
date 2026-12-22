import { describe, expect, test } from "bun:test";

import { compareWithList, parseList } from "./unloaded";

describe("parseList", () => {
  test("reads one path per line without the comments and the empty lines", () => {
    expect(parseList("# why\n\nsrc/a.ts\n  src/b.ts  \n")).toEqual([
      "src/a.ts",
      "src/b.ts",
    ]);
  });
});

describe("compareWithList", () => {
  test("finds nothing when the list matches the files", () => {
    expect(compareWithList(["src/a.ts"], ["src/a.ts"])).toEqual([]);
  });

  test("tells what to do for a file that is not listed", () => {
    expect(compareWithList(["src/a.ts"], [])).toEqual([
      expect.stringMatching(/Add a test that imports[\s\S]*\n {2}src\/a\.ts$/),
    ]);
  });

  test("tells to remove a line that is out of date", () => {
    expect(compareWithList([], ["src/a.ts"])).toEqual([
      expect.stringMatching(/Remove them:\n {2}src\/a\.ts$/),
    ]);
  });
});
