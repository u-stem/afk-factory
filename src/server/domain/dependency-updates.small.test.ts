import { describe, expect, test } from "bun:test";

import {
  changedDependencies,
  type DependencyManifest,
  type DependencyUpdate,
  directDependencies,
  overrideConflicts,
  readDependencyManifest,
} from "@/server/domain/dependency-updates";

function manifest(value: Record<string, unknown>): DependencyManifest {
  const read = readDependencyManifest(JSON.stringify(value));
  if (read === undefined) throw new Error("not a manifest");
  return read;
}

describe("readDependencyManifest", () => {
  test.each([
    ["text that is not JSON", "{"],
    ["a value that is not a table", "[]"],
  ])("does not read %s", (_case, text) => {
    expect(readDependencyManifest(text)).toBeUndefined();
  });

  test("skips a spec that is not text", () => {
    expect(manifest({ dependencies: { a: 1 } }).declared.size).toBe(0);
  });
});

describe("directDependencies", () => {
  test("takes the first section and skips local specs", () => {
    const read = manifest({
      peerDependencies: { hono: "^4 || ^5" },
      dependencies: { hono: "^5.0.1", local: "workspace:*" },
    });

    expect(directDependencies(read)).toEqual([
      { name: "hono", target: "hono", range: "^5.0.1" },
    ]);
  });
});

describe("changedDependencies", () => {
  function changed(
    before: Record<string, unknown>,
    after: Record<string, unknown>,
  ) {
    return changedDependencies(manifest(before), manifest(after));
  }

  test("returns a dependency whose range changed", () => {
    expect(
      changed(
        { dependencies: { hono: "^4.13.23", zod: "^4.0.0" } },
        { dependencies: { hono: "^5.0.1", zod: "^4.0.0" } },
      ),
    ).toEqual([
      {
        name: "hono",
        target: "hono",
        before: "^4.13.23",
        after: "^5.0.1",
        remote: false,
      },
    ]);
  });

  test("compares with the spec of the same section", () => {
    expect(
      changed(
        {
          devDependencies: { react: "19.0.0" },
          peerDependencies: { react: "^18" },
        },
        {
          devDependencies: { react: "19.0.0" },
          peerDependencies: { react: "^19" },
        },
      ).map(({ before, after }) => [before, after]),
    ).toEqual([["^18", "^19"]]);
  });

  test("compares each section, even when another one had the new spec", () => {
    expect(
      changed(
        {
          devDependencies: { react: "^18" },
          peerDependencies: { react: "^19" },
        },
        {
          devDependencies: { react: "^19" },
          peerDependencies: { react: "^19" },
        },
      ).map(({ before, after }) => [before, after]),
    ).toEqual([["^18", "^19"]]);
  });

  test("returns every change of a dependency in two sections", () => {
    expect(
      changed(
        {
          devDependencies: { hono: "^4.13.23" },
          peerDependencies: { hono: "^4" },
        },
        {
          devDependencies: { hono: "4.13.23" },
          peerDependencies: { hono: "^5" },
        },
      ).map(({ before, after }) => [before, after]),
    ).toEqual([
      ["^4.13.23", "4.13.23"],
      ["^4", "^5"],
    ]);
  });

  test("merges the same change in two sections", () => {
    const both = (range: string) => ({
      devDependencies: { hono: range },
      peerDependencies: { hono: range },
    });

    expect(changed(both("^4"), both("^5"))).toHaveLength(1);
  });

  test("compares a moved dependency with its old section", () => {
    expect(
      changed(
        { dependencies: { a: "^1" } },
        { devDependencies: { a: "^2" } },
      ).map(({ before, after }) => [before, after]),
    ).toEqual([["^1", "^2"]]);
  });

  test("marks a change of a spec outside the registry", () => {
    expect(
      changed(
        { dependencies: { a: "github:o/a#v1" } },
        { dependencies: { a: "^2.0.0" } },
      ).map(({ remote }) => remote),
    ).toEqual([true]);
  });

  test("follows the real name of an alias", () => {
    expect(
      changed(
        { dependencies: { a: "npm:real@^1" } },
        { dependencies: { a: "npm:real@^2" } },
      ).map(({ target, after }) => [target, after]),
    ).toEqual([["real", "^2"]]);
  });

  test.each([
    ["npm:^4.13.23", "npm:^5.0.1"],
    ["^4.13.23", "npm:^5.0.1"],
    ["npm:^4.13.23", "^5.0.1"],
  ])("returns the change from %s to %s", (from, to) => {
    expect(
      changed({ dependencies: { hono: from } }, { dependencies: { hono: to } }),
    ).toEqual([
      {
        name: "hono",
        target: "hono",
        before: "^4.13.23",
        after: "^5.0.1",
        remote: false,
      },
    ]);
  });

  test.each([
    ["an added dependency", {}, { dependencies: { a: "1" } }],
    ["a removed dependency", { dependencies: { a: "1" } }, {}],
    [
      "a dependency moved to another section",
      { dependencies: { a: "1" } },
      { devDependencies: { a: "1" } },
    ],
    [
      "a spec that only gained a space",
      { dependencies: { a: "1" } },
      { dependencies: { a: "1 " } },
    ],
    [
      "an alias of another package",
      { dependencies: { a: "^1" } },
      { dependencies: { a: "npm:b@^2" } },
    ],
    [
      "a spec that became local",
      { dependencies: { a: "^1" } },
      { dependencies: { a: "catalog:" } },
    ],
    [
      "a spec that was local",
      { dependencies: { a: "catalog:" } },
      { dependencies: { a: "^1" } },
    ],
  ])("does not return %s", (_case, before, after) => {
    expect(changed(before, after)).toEqual([]);
  });
});

describe("overrideConflicts", () => {
  const UPDATE: DependencyUpdate = {
    name: "hono",
    target: "hono",
    before: "^4.13.23",
    after: "^5.0.1",
    remote: false,
  };

  // 先頭の数が同じなら重なるとする、見本の関数。数がなければ、読めない。
  const overlaps = (a: string, b: string) => {
    const [x, y] = [a, b].map((range) => /\d+/.exec(range)?.[0]);
    return x === undefined || y === undefined ? undefined : x === y;
  };

  function conflicts(
    value: Record<string, unknown>,
    update: Partial<DependencyUpdate> = {},
  ) {
    return overrideConflicts(
      manifest({ dependencies: { hono: "^5.0.1", other: "4.0.0" }, ...value }),
      { ...UPDATE, ...update },
      overlaps,
    );
  }

  test.each([
    ["overrides", { overrides: { hono: "4.13.23" } }],
    ["resolutions", { resolutions: { hono: "4.13.23" } }],
    ["resolutions", { resolutions: { "**/hono": "4.13.23" } }],
    ["overrides", { overrides: { hono: { ".": "4.13.23", x: "1" } } }],
    ["overrides", { overrides: { "hono@^5": "4.13.23" } }],
  ])("finds a pin to another version in %s: %j", (section, value) => {
    expect(conflicts(value)).toEqual([
      { section, range: "4.13.23", certain: true },
    ]);
  });

  test("follows a reference to another dependency", () => {
    expect(conflicts({ overrides: { hono: "$other" } })).toEqual([
      { section: "overrides", range: "4.0.0", certain: true },
    ]);
  });

  test.each([
    ["another package", "npm:fork@^5.0.1"],
    ["a source outside the registry", "github:honojs/hono"],
    ["a local folder", "file:./hono"],
  ])("finds a pin to %s without its text", (_case, spec) => {
    expect(conflicts({ overrides: { hono: spec } })).toEqual([
      { section: "overrides", range: null, certain: true },
    ]);
  });

  test("says that it could not compare a range it cannot read", () => {
    expect(conflicts({ overrides: { hono: "next" } })).toEqual([
      { section: "overrides", range: "next", certain: false },
    ]);
  });

  test.each([
    ["a version", "4.13.23", "4.13.23"],
    ["another package", "npm:fork@^4", null],
  ])(
    "is not certain about a pin to %s below a selector it cannot read",
    (_case, spec, range) => {
      expect(conflicts({ overrides: { "hono@next": spec } })).toEqual([
        { section: "overrides", range, certain: false },
      ]);
    },
  );

  test("reads a selector with the npm protocol", () => {
    expect(conflicts({ resolutions: { "hono@npm:^5": "4.13.23" } })).toEqual([
      { section: "resolutions", range: "4.13.23", certain: true },
    ]);
  });

  test("finds a pin to another version with the npm protocol", () => {
    expect(conflicts({ resolutions: { hono: "npm:4.13.23" } })).toEqual([
      { section: "resolutions", range: "4.13.23", certain: true },
    ]);
  });

  test("finds a pin of a dependency declared outside the registry", () => {
    expect(
      conflicts(
        { overrides: { hono: "5.0.1" } },
        { after: "github:honojs/hono#v5", remote: true },
      ),
    ).toEqual([{ section: "overrides", range: "5.0.1", certain: true }]);
  });

  test.each([
    ["the same range", { overrides: { hono: "^5.0.1" } }],
    ["a range that meets the declared one", { overrides: { hono: "5.2.0" } }],
    [
      "a range with the npm protocol that meets the declared one",
      { resolutions: { hono: "npm:5.0.1" } },
    ],
    ["a reference to itself", { overrides: { hono: "$hono" } }],
    ["a reference to nothing", { overrides: { hono: "$gone" } }],
    ["a pin of another package", { overrides: { zod: "3.0.0" } }],
    ["a pin below another package", { overrides: { a: { hono: "4.0.0" } } }],
    ["a pin on a path", { resolutions: { "a/hono": "4.0.0" } }],
    ["a selector of another version", { overrides: { "hono@^3": "4.0.0" } }],
    [
      "a selector of another version with the npm protocol",
      { resolutions: { "hono@npm:^4.13.23": "4.0.0" } },
    ],
  ])("returns nothing for %s", (_case, value) => {
    expect(conflicts(value)).toEqual([]);
  });
});
