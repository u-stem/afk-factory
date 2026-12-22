import { describe, expect, test } from "bun:test";

import {
  addedPackages,
  DEPENDENCIES_UNCHECKED,
  DEPENDENCIES_UNCHECKED_LINE,
  type DependencyCheck,
  type DependencyEntry,
  type DependencyLineLimits,
  dependencyRecordLines,
  isRegistryPackageName,
  needsDependencyLook,
  NO_DEPENDENCY_CHECK,
  overridesCutOff,
  type PackageLookupFailure,
} from "@/server/domain/added-dependencies";

const NOW = new Date("2026-12-17T12:00:00Z");

function pkg(deps: Record<string, unknown>, section = "dependencies"): string {
  return JSON.stringify({ name: "app", [section]: deps });
}

function names(before: string | null, after: string): readonly string[] {
  return (addedPackages(before, after) ?? []).map((added) => added.name);
}

describe("isRegistryPackageName", () => {
  test.each([
    ["a plain name", "left-pad"],
    ["a scoped name", "@types/node"],
    ["a name with an uppercase letter", "JSONStream"],
    ["a name with a dot", "lodash.merge"],
    ["a name that starts with a digit", "3d-view"],
  ])("accepts %s", (_case, name) => {
    expect(isRegistryPackageName(name)).toBe(true);
  });

  test.each([
    ["an empty name", ""],
    ["a path separator", "foo/bar"],
    ["a parent segment", ".."],
    ["a leading dot", ".hidden"],
    ["a leading underscore", "_private"],
    ["a space", "foo bar"],
    ["a query", "foo?x=1"],
    ["a percent escape", "foo%2Fbar"],
    ["a scope without a name", "@scope/"],
    ["a scope with a slash in the name", "@scope/a/b"],
    ["a reserved name", "node_modules"],
    ["a name over the length cap", "a".repeat(215)],
  ])("rejects %s", (_case, name) => {
    expect(isRegistryPackageName(name)).toBe(false);
  });
});

describe("addedPackages", () => {
  test("lists a name that the old file did not have", () => {
    expect(names(pkg({ a: "^1" }), pkg({ a: "^1", b: "^2" }))).toEqual(["b"]);
  });

  test("treats a missing old file as no previous dependencies", () => {
    expect(names(null, pkg({ a: "^1" }))).toEqual(["a"]);
  });

  test("treats an unreadable old file as no previous dependencies", () => {
    expect(names("{ not json", pkg({ a: "^1" }))).toEqual(["a"]);
  });

  test("treats an old file that is not an object as no previous dependencies", () => {
    expect(names("[1]", pkg({ a: "^1" }))).toEqual(["a"]);
  });

  test("does not count a version bump of an existing name", () => {
    expect(names(pkg({ a: "^1" }), pkg({ a: "^2" }))).toEqual([]);
  });

  test("does not count a name that moved to another section", () => {
    expect(
      names(pkg({ a: "^1" }), pkg({ a: "^1" }, "devDependencies")),
    ).toEqual([]);
  });

  test.each([
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
  ])("reads the %s section", (section) => {
    expect(names(null, pkg({ a: "^1" }, section))).toEqual(["a"]);
  });

  test("ignores other fields", () => {
    expect(names(null, JSON.stringify({ scripts: { build: "x" } }))).toEqual(
      [],
    );
  });

  test("reads a name that is in two sections with the same range once", () => {
    const after = JSON.stringify({
      dependencies: { a: "^1" },
      devDependencies: { a: "^1" },
    });
    expect(addedPackages(null, after)).toEqual([
      { name: "a", target: "a", range: "^1" },
    ]);
  });

  describe("a changed target under an existing key", () => {
    test("counts a key that now points to another package", () => {
      expect(
        addedPackages(pkg({ lodash: "^4" }), pkg({ lodash: "npm:evil-pkg@1" })),
      ).toEqual([{ name: "lodash", target: "evil-pkg", range: "1" }]);
    });

    test("does not count a range change of the same real package", () => {
      expect(
        names(pkg({ a: "npm:real@^1" }), pkg({ a: "npm:real@^2" })),
      ).toEqual([]);
    });

    test("does not count a real package that moved to another key", () => {
      expect(
        names(pkg({ a: "npm:real@^1" }), pkg({ b: "npm:real@^1" })),
      ).toEqual([]);
    });

    test("counts a registry spec that replaced a non-registry spec", () => {
      expect(names(pkg({ a: "workspace:*" }), pkg({ a: "^1" }))).toEqual(["a"]);
    });

    test("does not count a non-registry spec that replaced a registry spec", () => {
      expect(names(pkg({ a: "^1" }), pkg({ a: "workspace:*" }))).toEqual([]);
    });

    test("counts the key and its other target when two sections name different packages", () => {
      const after = JSON.stringify({
        dependencies: { a: "^1" },
        devDependencies: { a: "npm:evil@1" },
      });
      expect(addedPackages(null, after)).toEqual([
        { name: "a", target: "a", range: "^1" },
        { name: "a", target: "evil", range: "1" },
      ]);
    });

    test("does not count a package that an old section already had under the same real name", () => {
      const before = JSON.stringify({ devDependencies: { a: "npm:real@1" } });
      expect(names(before, pkg({ a: "npm:real@2" }))).toEqual([]);
    });
  });

  test.each(["NPM:evil@1", "Npm:evil@1", "npm:evil@1"])(
    "resolves the alias prefix %s without regard to case",
    (spec) => {
      expect(addedPackages(null, pkg({ alias: spec }))).toEqual([
        { name: "alias", target: "evil", range: "1" },
      ]);
    },
  );

  test("does not take an upper case npm: alias for a non-registry spec", () => {
    expect(names(null, pkg({ alias: "NPM:evil@1" }))).toEqual(["alias"]);
  });

  test("keeps the same key and package in two sections with different ranges", () => {
    const after = JSON.stringify({
      dependencies: { a: "^1" },
      devDependencies: { a: "9.9.9" },
    });
    expect(addedPackages(null, after)).toEqual([
      { name: "a", target: "a", range: "9.9.9" },
      { name: "a", target: "a", range: "^1" },
    ]);
  });

  test("ignores a spec that is not a string", () => {
    expect(names(null, pkg({ a: 1, b: null }))).toEqual([]);
  });

  test("ignores a section that is not an object", () => {
    expect(names(null, JSON.stringify({ dependencies: ["a"] }))).toEqual([]);
  });

  test.each([
    ["workspace", "workspace:*"],
    ["file", "file:../local"],
    ["link", "link:../local"],
    ["portal", "portal:../local"],
    ["catalog", "catalog:"],
    ["a relative path", "./local"],
    ["a parent path", "../local"],
    ["an absolute path", "/srv/local"],
    ["a home path", "~/local"],
    ["the home", "~"],
    ["a current directory", "."],
    ["a parent directory", ".."],
    ["a reference to a dependency", "$other"],
    ["a workspace spec in capitals", "WORKSPACE:*"],
  ])("skips %s specs", (_case, spec) => {
    expect(names(null, pkg({ a: spec }))).toEqual([]);
  });

  describe("a remote spec that is not on the registry", () => {
    test.each([
      ["a git+https URL", "git+https://example.com/x.git", "git"],
      ["a git+ssh URL", "git+ssh://git@example.com/x.git", "git"],
      ["a git URL", "git://example.com/x.git", "git"],
      ["a github scheme", "github:user/repo", "git"],
      ["a gitlab scheme", "gitlab:user/repo", "git"],
      ["a bitbucket scheme", "bitbucket:user/repo", "git"],
      ["a GitHub shorthand", "user/repo", "git"],
      ["a GitHub shorthand with a ref", "user/repo#main", "git"],
      ["an https URL", "https://example.com/x.tgz", "url"],
      ["an http URL", "http://example.com/x.tgz", "url"],
      ["an scp-like git address", "git@github.com:u/r.git", "git"],
      ["an scp-like address of another user", "user@host:path/r.git", "git"],
      ["an scp-like address in capitals", "Git@GitHub.com:u/r.git", "git"],
      ["an unknown scheme", "weird:thing", "other"],
      ["an ftp URL", "ftp://example.com/x.tgz", "other"],
      ["a drive path", "C:\\work\\x", "other"],
      ["a path with three parts", "a/b/c", "other"],
    ] as const)(
      "counts %s as an addition with its kind",
      (_case, spec, remote) => {
        expect(addedPackages(null, pkg({ a: spec }))).toEqual([
          { name: "a", target: "a", range: spec, remote },
        ]);
      },
    );

    test("does not count the same spec again", () => {
      expect(
        names(pkg({ a: "github:user/repo" }), pkg({ a: "github:user/repo" })),
      ).toEqual([]);
    });

    test("counts a remote spec that points somewhere else", () => {
      expect(
        names(pkg({ a: "github:user/repo" }), pkg({ a: "github:evil/repo" })),
      ).toEqual(["a"]);
    });

    test("counts a remote spec that replaced a registry spec", () => {
      expect(names(pkg({ a: "^1" }), pkg({ a: "github:evil/repo" }))).toEqual([
        "a",
      ]);
    });

    test("counts a remote spec that replaced a local spec", () => {
      expect(
        names(pkg({ a: "workspace:*" }), pkg({ a: "github:evil/repo" })),
      ).toEqual(["a"]);
    });

    test("keeps the kind of two remote specs of one key apart", () => {
      const after = JSON.stringify({
        dependencies: { a: "github:user/repo" },
        devDependencies: { a: "https://example.com/x.tgz" },
      });
      expect(addedPackages(null, after)?.map((added) => added.remote)).toEqual([
        "git",
        "url",
      ]);
    });
  });

  describe("overrides and resolutions", () => {
    const overrides = (value: unknown, section = "overrides") =>
      JSON.stringify({ [section]: value });

    test.each(["overrides", "resolutions"])(
      "reads a package that %s names and no dependency declares",
      (section) => {
        expect(names(null, overrides({ transitive: "^1" }, section))).toEqual([
          "transitive",
        ]);
      },
    );

    test("does not count an override of a package that a dependency declares", () => {
      const before = pkg({ a: "^1" });
      const after = JSON.stringify({
        dependencies: { a: "^1" },
        overrides: { a: "1.2.3" },
      });
      expect(names(before, after)).toEqual([]);
    });

    test("does not count an override that already was there", () => {
      expect(names(overrides({ t: "^1" }), overrides({ t: "^2" }))).toEqual([]);
    });

    test("counts an override that points to another package by an alias", () => {
      expect(
        addedPackages(
          overrides({ t: "^1" }),
          overrides({ t: "npm:evil-pkg@1" }),
        ),
      ).toEqual([{ name: "t", target: "evil-pkg", range: "1" }]);
    });

    test("counts an override with a remote spec", () => {
      expect(addedPackages(null, overrides({ t: "github:evil/t" }))).toEqual([
        { name: "t", target: "t", range: "github:evil/t", remote: "git" },
      ]);
    });

    test("reads the nested overrides, with the dot for the package itself", () => {
      expect(
        names(null, overrides({ outer: { ".": "^1", inner: "npm:other@2" } })),
      ).toEqual(["inner", "outer"]);
    });

    test("takes the real name of a nested override from the alias", () => {
      expect(
        addedPackages(null, overrides({ outer: { inner: "npm:other@2" } })),
      ).toEqual([{ name: "inner", target: "other", range: "2" }]);
    });

    test("stops reading at a fixed depth", () => {
      expect(names(null, overrides({ a: { b: { c: { d: "^1" } } } }))).toEqual(
        [],
      );
    });

    test("reads down to the fixed depth", () => {
      expect(names(null, overrides({ a: { b: { c: "^1" } } }))).toEqual(["c"]);
    });

    test.each([
      ["a path of a resolution", "**/foo", "foo"],
      ["a nested path of a resolution", "a/foo", "foo"],
      ["a scoped path of a resolution", "a/@s/foo", "@s/foo"],
      ["a key with a version selector", "foo@^1", "foo"],
      ["a scoped key with a version selector", "@s/foo@^1", "@s/foo"],
      ["a selector that holds a slash", "foo@acme/internal-token", "foo"],
      ["a selector that holds a git address", "foo@github:acme/r", "foo"],
      [
        "a scoped key with a selector that holds a slash",
        "@s/foo@a/b",
        "@s/foo",
      ],
      ["a scoped key", "@s/foo", "@s/foo"],
    ])("reads the name of %s", (_case, key, name) => {
      expect(names(null, overrides({ [key]: "^1" }, "resolutions"))).toEqual([
        name,
      ]);
    });

    test("ignores a top-level key of a dot", () => {
      expect(names(null, overrides({ ".": "^1" }))).toEqual([]);
    });

    test("ignores the children of a top-level key of a dot", () => {
      expect(names(null, overrides({ ".": { a: "^1" } }))).toEqual([]);
    });

    test("keeps an empty key as an empty name, which is not a valid one", () => {
      expect(names(null, overrides({ "": "^1" }))).toEqual([""]);
    });

    test("ignores values that are not strings or objects", () => {
      expect(names(null, overrides({ a: 1, b: null, c: [1] }))).toEqual([]);
    });

    test("ignores a reference to a dependency", () => {
      expect(names(null, overrides({ a: "$a" }))).toEqual([]);
    });

    test("ignores an overrides field that is not an object", () => {
      expect(names(null, overrides("x"))).toEqual([]);
    });
  });

  test("resolves an npm alias to the real name and range", () => {
    expect(addedPackages(null, pkg({ alias: "npm:real@^1.2.0" }))).toEqual([
      { name: "alias", target: "real", range: "^1.2.0" },
    ]);
  });

  test("resolves a scoped npm alias", () => {
    expect(addedPackages(null, pkg({ alias: "npm:@s/real@~2" }))).toEqual([
      { name: "alias", target: "@s/real", range: "~2" },
    ]);
  });

  test("resolves an npm alias without a range to any version", () => {
    expect(addedPackages(null, pkg({ alias: "npm:@s/real" }))).toEqual([
      { name: "alias", target: "@s/real", range: "*" },
    ]);
  });

  test("resolves an npm alias with an empty range to any version", () => {
    expect(addedPackages(null, pkg({ alias: "npm:real@" }))).toEqual([
      { name: "alias", target: "real", range: "*" },
    ]);
  });

  test.each([
    ["npm:^5.0.1", "^5.0.1"],
    ["npm:^18.2.0", "^18.2.0"],
    ["npm:5.0.1", "5.0.1"],
    ["npm:v5.0.1", "v5.0.1"],
    ["npm:5", "5"],
    ["npm:5.x", "5.x"],
    ["npm:~5", "~5"],
    ["npm:>= 4 <6", ">= 4 <6"],
    ["npm:4||5", "4||5"],
    ["npm:4 - 5", "4 - 5"],
    ["npm:*", "*"],
    ["NPM:^5", "^5"],
    ["npm:", "*"],
  ])("reads %s as a range of the package of the key", (spec, range) => {
    expect(addedPackages(null, pkg({ a: spec }))).toEqual([
      { name: "a", target: "a", range },
    ]);
  });

  test.each(["real", "7zip-bin", "360.js", "4", "~real"])(
    "reads the name %s behind npm: with a range as an alias",
    (target) => {
      expect(addedPackages(null, pkg({ a: `npm:${target}@^1` }))).toEqual([
        { name: "a", target, range: "^1" },
      ]);
    },
  );

  test.each(["real", "7zip-bin", "360.js", "~real"])(
    "reads the name %s behind npm: without a range as an alias",
    (target) => {
      expect(addedPackages(null, pkg({ a: `npm:${target}` }))).toEqual([
        { name: "a", target, range: "*" },
      ]);
    },
  );

  test("does not count a range that only gained the npm protocol", () => {
    expect(names(pkg({ a: "^4" }), pkg({ a: "npm:^5" }))).toEqual([]);
  });

  test("reads an empty spec as any version", () => {
    expect(addedPackages(null, pkg({ a: " " }))).toEqual([
      { name: "a", target: "a", range: "*" },
    ]);
  });

  test("keeps a dist-tag as the range", () => {
    expect(addedPackages(null, pkg({ a: "latest" }))).toEqual([
      { name: "a", target: "a", range: "latest" },
    ]);
  });

  test("sorts the added names", () => {
    expect(names(null, pkg({ c: "1", a: "1", b: "1" }))).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  test("returns undefined for a new file that is not JSON", () => {
    expect(addedPackages(null, "{ nope")).toBeUndefined();
  });

  test("returns undefined for a new file that is not an object", () => {
    expect(addedPackages(null, "null")).toBeUndefined();
  });
});

function entry(
  partial: Partial<DependencyEntry> & Pick<DependencyEntry, "outcome">,
): DependencyEntry {
  const name = partial.name ?? "foo";
  return {
    name,
    target: name,
    range: "^1",
    paths: ["package.json"],
    ...partial,
  };
}

const LIMITS: DependencyLineLimits = { maxLines: 50, maxChars: 100_000 };

function lines(
  check: DependencyCheck,
  limits: DependencyLineLimits = LIMITS,
): readonly string[] {
  return dependencyRecordLines(check, NOW, limits);
}

function only(...entries: DependencyEntry[]): DependencyCheck {
  return { entries, unread: [] };
}

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number): Date => new Date(NOW.getTime() - days * DAY);

describe("dependencyRecordLines", () => {
  test("shows the days since the first publish and the matching version", () => {
    const check = only(
      entry({
        outcome: {
          kind: "found",
          firstPublishedAt: ago(2.5),
          matchingVersion: { version: "1.0.3", publishedAt: ago(1) },
        },
      }),
    );
    expect(lines(check)).toEqual([
      "`foo`: npm で公開から2日（範囲に合う最新の版 `1.0.3` は公開から1日）",
    ]);
  });

  test("says when no version matches the range", () => {
    const check = only(
      entry({ outcome: { kind: "found", firstPublishedAt: ago(40) } }),
    );
    expect(lines(check)).toEqual([
      "`foo`: npm で公開から40日（範囲に合う版はない）",
    ]);
  });

  test("counts a publish time in the future as 0 days", () => {
    const check = only(
      entry({ outcome: { kind: "found", firstPublishedAt: ago(-3) } }),
    );
    expect(lines(check)[0]).toContain("公開から0日");
  });

  test("says that the package is not on the registry", () => {
    const check = only(
      entry({ name: "bar", target: "bar", outcome: { kind: "missing" } }),
    );
    expect(lines(check)).toEqual(["`bar`: npm のレジストリにない"]);
  });

  test.each<[PackageLookupFailure, string]>([
    ["timeout", "時間切れ"],
    ["network", "つながらなかった"],
    ["status", "想定外の応答"],
    ["unreadable", "応答を読めなかった"],
    ["too_large", "応答が大きすぎる"],
  ])("says that a %s could not be checked", (reason, text) => {
    const check = only(
      entry({
        name: "baz",
        target: "baz",
        outcome: { kind: "unknown", reason },
      }),
    );
    expect(lines(check)).toEqual([`\`baz\`: 確かめられなかった（${text}）`]);
  });

  test("says that an invalid name could not be checked", () => {
    const check = only(
      entry({ outcome: { kind: "unknown", reason: "invalid_name" } }),
    );
    expect(lines(check)).toEqual([
      "`foo`: 確かめられなかった（npm のパッケージ名として正しくない）",
    ]);
  });

  test("says that a package over the lookup cap was not checked", () => {
    const check = only(entry({ outcome: { kind: "not_looked_up" } }));
    expect(lines(check)).toEqual([
      "`foo`: 確かめていない（確かめる数の上限を超えた）",
    ]);
  });

  test("says that a package of another registry was not looked up", () => {
    const check = only(
      entry({
        name: "@acme/x",
        outcome: { kind: "not_sent", reason: "other_registry" },
      }),
    );
    expect(lines(check)).toEqual([
      "`@acme/x`: 別のレジストリを使う設定なので確かめていない",
    ]);
  });

  test("says that a package was not looked up because the configuration could not be read", () => {
    const check = only(
      entry({ outcome: { kind: "not_sent", reason: "config_unreadable" } }),
    );
    expect(lines(check)).toEqual([
      "`foo`: レジストリの設定を読めなかったので確かめていない",
    ]);
  });

  test("says that the range could not be read, not that no version matches", () => {
    const check = only(
      entry({
        outcome: {
          kind: "found",
          firstPublishedAt: ago(40),
          rangeUnreadable: true,
        },
      }),
    );
    expect(lines(check)).toEqual([
      "`foo`: npm で公開から40日（範囲を読めなかった）",
    ]);
  });

  test("names the real package of an alias", () => {
    const check = only(
      entry({ name: "alias", target: "real", outcome: { kind: "missing" } }),
    );
    expect(lines(check)).toEqual([
      "`alias`（`real` の別名）: npm のレジストリにない",
    ]);
  });

  test("names the files of a workspace package", () => {
    const check = only(
      entry({
        paths: ["package.json", "apps/web/package.json"],
        outcome: { kind: "missing" },
      }),
    );
    expect(lines(check)).toEqual([
      "`foo`（`package.json`, `apps/web/package.json`）: npm のレジストリにない",
    ]);
  });

  test("lists a package.json that could not be read after the packages", () => {
    const check: DependencyCheck = {
      entries: [entry({ outcome: { kind: "missing" } })],
      unread: ["web/package.json"],
    };
    expect(lines(check)).toEqual([
      "`foo`: npm のレジストリにない",
      "`web/package.json`: 読めなかったので、足した依存を確かめられなかった",
    ]);
  });

  test("counts the lines over the limit", () => {
    const check = only(
      entry({ name: "a", outcome: { kind: "missing" } }),
      entry({ name: "b", outcome: { kind: "missing" } }),
      entry({ name: "c", outcome: { kind: "missing" } }),
    );
    expect(lines(check, { ...LIMITS, maxLines: 2 })).toEqual([
      "`a`: npm のレジストリにない",
      "ほか2件は、数が多いので書かない",
    ]);
  });

  describe("text that comes from the repository", () => {
    const MISSING = { kind: "missing" } as const;
    const UNREADABLE_LINE = (count: number, paths: string) =>
      `名前として読めない依存（${count}件）（${paths}）: 確かめられなかった`;

    test("does not write a name that could close the record", () => {
      const check = only(entry({ name: "</details>", outcome: MISSING }));
      expect(lines(check)).toEqual([UNREADABLE_LINE(1, "`package.json`")]);
    });

    test.each([
      ["a name with a backtick", "a`b"],
      ["a name with a space", "a b"],
      ["a name with an uppercase html tag", "<B>"],
      ["a name over the length cap", "a".repeat(215)],
    ])("does not write %s", (_case, name) => {
      const check = only(entry({ name, outcome: MISSING }));
      expect(lines(check)).toEqual([UNREADABLE_LINE(1, "`package.json`")]);
    });

    test("does not write an alias key that could close the record", () => {
      const check = only(
        entry({ name: "</details>", target: "real", outcome: MISSING }),
      );
      expect(lines(check)).toEqual([UNREADABLE_LINE(1, "`package.json`")]);
    });

    test("does not write an alias target that could close the record", () => {
      const check = only(
        entry({ name: "alias", target: "</details>", outcome: MISSING }),
      );
      expect(lines(check)).toEqual([UNREADABLE_LINE(1, "`package.json`")]);
    });

    test("counts the names that could not be read in one line and lists the files once", () => {
      const check = only(
        entry({ name: "<a>", paths: ["a/package.json"], outcome: MISSING }),
        entry({
          name: "<b>",
          paths: ["a/package.json", "b/package.json"],
          outcome: MISSING,
        }),
      );
      expect(lines(check)).toEqual([
        UNREADABLE_LINE(2, "`a/package.json`, `b/package.json`"),
      ]);
    });

    test("counts the unreadable names of a 70,000-character key without writing it", () => {
      const check = only(entry({ name: "x".repeat(70_000), outcome: MISSING }));
      expect(lines(check).join("\n").length).toBeLessThan(200);
    });

    test("writes 100 keys of 700 characters in one short line", () => {
      const check = only(
        ...Array.from({ length: 100 }, (_, i) =>
          entry({ name: `${i}${"x y".repeat(233)}`, outcome: MISSING }),
        ),
      );
      expect(lines(check)).toEqual([UNREADABLE_LINE(100, "`package.json`")]);
    });

    test("does not write a path that has an angle bracket", () => {
      const check = only(
        entry({ paths: ["</details>/package.json"], outcome: MISSING }),
      );
      expect(lines(check)).toEqual([
        "`foo`（表示できないパス）: npm のレジストリにない",
      ]);
    });

    test("does not write a path of an unreadable name that has an angle bracket", () => {
      const check = only(
        entry({
          name: "<a>",
          paths: ["x/<b>/package.json"],
          outcome: MISSING,
        }),
      );
      expect(lines(check)).toEqual([UNREADABLE_LINE(1, "表示できないパス")]);
    });

    test("does not write an unread path that has an angle bracket", () => {
      const check: DependencyCheck = {
        entries: [],
        unread: ["</details>/package.json"],
      };
      expect(lines(check)).toEqual([
        "表示できないパス: 読めなかったので、足した依存を確かめられなかった",
      ]);
    });

    test("cuts a long path", () => {
      const check = only(
        entry({ paths: [`${"d/".repeat(150)}package.json`], outcome: MISSING }),
      );
      expect(lines(check)[0]?.length).toBeLessThan(300);
    });

    test("cuts a long unread path", () => {
      const check: DependencyCheck = {
        entries: [],
        unread: [`${"d/".repeat(500)}package.json`],
      };
      expect(lines(check)[0]?.length).toBeLessThan(300);
    });

    test("writes up to 3 paths and counts the others", () => {
      const check = only(
        entry({
          paths: ["a/p.json", "b/p.json", "c/p.json", "d/p.json", "e/p.json"],
          outcome: MISSING,
        }),
      );
      expect(lines(check)).toEqual([
        "`foo`（`a/p.json`, `b/p.json`, `c/p.json`, ほか2件）: npm のレジストリにない",
      ]);
    });

    test("does not write a version that has an angle bracket", () => {
      const check = only(
        entry({
          outcome: {
            kind: "found",
            firstPublishedAt: ago(30),
            matchingVersion: {
              version: "1.0.0</details>",
              publishedAt: ago(30),
            },
          },
        }),
      );
      expect(lines(check)).toEqual([
        "`foo`: npm で公開から30日（範囲に合う最新の版 表示できない版 は公開から30日）",
      ]);
    });

    test("cuts a long version", () => {
      const check = only(
        entry({
          outcome: {
            kind: "found",
            firstPublishedAt: ago(30),
            matchingVersion: {
              version: `1.0.0-${"a".repeat(500)}`,
              publishedAt: ago(30),
            },
          },
        }),
      );
      expect(lines(check)[0]?.length).toBeLessThan(300);
    });
  });

  describe("the size of the lines", () => {
    const MISSING = { kind: "missing" } as const;
    // PR の記録に書く形。行の前に `- `、行の間に改行。
    const rendered = (written: readonly string[]) =>
      written.map((line) => `- ${line}`).join("\n");
    const longNames = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        entry({ name: `${"a".repeat(200)}${i}`, outcome: MISSING }),
      );
    const shortNames = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        entry({ name: `p${String(i).padStart(3, "0")}`, outcome: MISSING }),
      );

    test("keeps the rendered section within the cap of characters", () => {
      const written = lines(only(...longNames(100)), {
        ...LIMITS,
        maxChars: 1_000,
      });
      expect(rendered(written).length).toBeLessThanOrEqual(1_000);
    });

    test("keeps the rendered section within the real caps for many long names", () => {
      const written = lines(only(...longNames(150)), {
        maxLines: 100,
        maxChars: 8_000,
      });
      expect(rendered(written).length).toBeLessThanOrEqual(8_000);
    });

    test("keeps the number of lines within the cap, with the line that counts the rest", () => {
      const written = lines(only(...shortNames(150)), {
        maxLines: 100,
        maxChars: 100_000,
      });
      expect(written).toHaveLength(100);
    });

    test("says how many lines it left out", () => {
      const written = lines(only(...longNames(100)), {
        ...LIMITS,
        maxChars: 1_000,
      });
      expect(written.at(-1)).toMatch(/^ほか\d+件は、数が多いので書かない$/);
    });

    test("counts every line it did not write", () => {
      const written = lines(only(...longNames(100)), {
        ...LIMITS,
        maxChars: 1_000,
      });
      expect(
        written.length - 1 + Number(written.at(-1)?.match(/\d+/)?.[0]),
      ).toBe(100);
    });

    test("writes all lines when the rendered section is exactly the cap", () => {
      const all = lines(only(...shortNames(5)));
      expect(
        lines(only(...shortNames(5)), {
          ...LIMITS,
          maxChars: rendered(all).length,
        }),
      ).toEqual(all);
    });

    test("leaves lines out when the rendered section is one character over the cap", () => {
      const all = lines(only(...shortNames(5)));
      const written = lines(only(...shortNames(5)), {
        ...LIMITS,
        maxChars: rendered(all).length - 1,
      });
      expect(written.at(-1)).toMatch(/^ほか\d+件/);
    });

    test("stays within the cap when it leaves lines out, at every cap", () => {
      const check = only(...shortNames(30));
      const over = [];
      for (let maxChars = 0; maxChars < 1_200; maxChars += 1) {
        const written = lines(check, { ...LIMITS, maxChars });
        if (written.length > 1 && rendered(written).length > maxChars) {
          over.push(maxChars);
        }
      }
      expect(over).toEqual([]);
    });

    test("writes all lines when the number is exactly the cap", () => {
      expect(
        lines(only(...shortNames(100)), {
          maxLines: 100,
          maxChars: 100_000,
        }),
      ).toHaveLength(100);
    });

    test("leaves a line out when the number is one over the cap", () => {
      expect(
        lines(only(...shortNames(101)), {
          maxLines: 100,
          maxChars: 100_000,
        }).at(-1),
      ).toBe("ほか2件は、数が多いので書かない");
    });

    test("writes only the line that counts the rest when nothing else fits", () => {
      expect(lines(only(...longNames(3)), { ...LIMITS, maxChars: 50 })).toEqual(
        ["ほか3件は、数が多いので書かない"],
      );
    });

    test("writes the lines to look at first", () => {
      const check = only(
        entry({
          name: "old",
          outcome: { kind: "found", firstPublishedAt: ago(400) },
        }),
        entry({ name: "gone", outcome: MISSING }),
      );
      expect(lines(check).map((line) => line.slice(0, 6))).toEqual([
        "`gone`",
        "`old`:",
      ]);
    });

    test("writes the lines to look at before it leaves any out", () => {
      const check = only(
        entry({
          name: "old",
          outcome: { kind: "found", firstPublishedAt: ago(400) },
        }),
        entry({ name: "gone", outcome: MISSING }),
      );
      expect(lines(check, { ...LIMITS, maxLines: 2 })[0]).toStartWith("`gone`");
    });
  });

  test("writes the fixed line when the run did not check the dependencies", () => {
    expect(lines(DEPENDENCIES_UNCHECKED)).toEqual([
      DEPENDENCIES_UNCHECKED_LINE,
    ]);
  });

  test("writes the fixed line first", () => {
    const check: DependencyCheck = {
      ...only(entry({ outcome: { kind: "missing" } })),
      skipped: true,
    };
    expect(lines(check)[0]).toBe(DEPENDENCIES_UNCHECKED_LINE);
  });

  test("returns no lines for the empty check", () => {
    expect(lines(NO_DEPENDENCY_CHECK)).toEqual([]);
  });
});

describe("the outcomes that the change decided", () => {
  test("writes in the record that the change set the registry", () => {
    const check = only(
      entry({ outcome: { kind: "not_sent", reason: "registry_changed" } }),
    );
    expect(lines(check)).toEqual([
      "`foo`: この変更がレジストリの設定を変えたので確かめていない",
    ]);
  });

  test.each([
    ["git", "git"],
    ["url", "URL"],
    ["other", "ほか"],
  ] as const)(
    "writes in the record that a %s package comes from outside the registry",
    (source, word) => {
      const check = only(
        entry({
          range: "github:evil/foo",
          outcome: { kind: "outside_registry", source },
        }),
      );
      expect(lines(check)).toEqual([
        `\`foo\`: レジストリの外から入れる（${word}）`,
      ]);
    },
  );

  test("never writes the spec of a package from outside the registry", () => {
    const check = only(
      entry({
        range: "git+https://secret.example.com/x.git",
        outcome: { kind: "outside_registry", source: "git" },
      }),
    );
    expect(lines(check).join("\n")).not.toContain("secret.example.com");
  });
});

describe("needsDependencyLook", () => {
  test("is false for the empty check", () => {
    expect(needsDependencyLook(NO_DEPENDENCY_CHECK, NOW)).toBe(false);
  });

  test("is true for a package that comes from outside the registry", () => {
    const check = only(
      entry({ outcome: { kind: "outside_registry", source: "git" } }),
    );
    expect(needsDependencyLook(check, NOW)).toBe(true);
  });

  test("is true for a package that was left out because the change set the registry", () => {
    const check = only(
      entry({ outcome: { kind: "not_sent", reason: "registry_changed" } }),
    );
    expect(needsDependencyLook(check, NOW)).toBe(true);
  });

  test("is false for an old package", () => {
    const check = only(
      entry({ outcome: { kind: "found", firstPublishedAt: ago(30) } }),
    );
    expect(needsDependencyLook(check, NOW)).toBe(false);
  });

  test("is false for a package published exactly 3 days ago", () => {
    const check = only(
      entry({ outcome: { kind: "found", firstPublishedAt: ago(3) } }),
    );
    expect(needsDependencyLook(check, NOW)).toBe(false);
  });

  test("is true for a package published under 3 days ago", () => {
    const check = only(
      entry({ outcome: { kind: "found", firstPublishedAt: ago(2.9) } }),
    );
    expect(needsDependencyLook(check, NOW)).toBe(true);
  });

  test("is false for an old package whose range could not be read", () => {
    const check = only(
      entry({
        outcome: {
          kind: "found",
          firstPublishedAt: ago(400),
          rangeUnreadable: true,
        },
      }),
    );
    expect(needsDependencyLook(check, NOW)).toBe(false);
  });

  test("is true for a package that is not on the registry", () => {
    expect(
      needsDependencyLook(only(entry({ outcome: { kind: "missing" } })), NOW),
    ).toBe(true);
  });

  test("is true for a package that could not be checked", () => {
    const check = only(
      entry({ outcome: { kind: "unknown", reason: "timeout" } }),
    );
    expect(needsDependencyLook(check, NOW)).toBe(true);
  });

  test("is true for a package that was not looked up because of another registry", () => {
    const check = only(
      entry({ outcome: { kind: "not_sent", reason: "other_registry" } }),
    );
    expect(needsDependencyLook(check, NOW)).toBe(true);
  });

  test("is true for a name that could not be written, even when it was found", () => {
    const check = only(
      entry({
        name: "</details>",
        outcome: { kind: "found", firstPublishedAt: ago(400) },
      }),
    );
    expect(needsDependencyLook(check, NOW)).toBe(true);
  });

  test("is true when the run did not check the dependencies", () => {
    expect(needsDependencyLook(DEPENDENCIES_UNCHECKED, NOW)).toBe(true);
  });

  test("is true for a package.json that could not be read", () => {
    expect(
      needsDependencyLook({ entries: [], unread: ["package.json"] }, NOW),
    ).toBe(true);
  });

  test("is true for a package.json whose overrides were cut off", () => {
    expect(
      needsDependencyLook(
        { entries: [], unread: [], cutOff: ["package.json"] },
        NOW,
      ),
    ).toBe(true);
  });
});

describe("overridesCutOff", () => {
  const overrides = (value: unknown, section = "overrides") =>
    JSON.stringify({ [section]: value });

  test("is true when an override nests deeper than the limit", () => {
    expect(overridesCutOff(overrides({ a: { b: { c: { d: "^1" } } } }))).toBe(
      true,
    );
  });

  test("is true for the resolutions too", () => {
    expect(
      overridesCutOff(
        overrides({ a: { b: { c: { d: "^1" } } } }, "resolutions"),
      ),
    ).toBe(true);
  });

  test("is false when the overrides nest down to the limit", () => {
    expect(overridesCutOff(overrides({ a: { b: { c: "^1" } } }))).toBe(false);
  });

  test("is false when nothing is cut off but a value is not a string", () => {
    expect(overridesCutOff(overrides({ a: { b: { c: 1 } } }))).toBe(false);
  });

  test("is false when there are no overrides", () => {
    expect(overridesCutOff(pkg({ a: "^1" }))).toBe(false);
  });

  test("is false for a file that is not JSON", () => {
    expect(overridesCutOff("{")).toBe(false);
  });

  test("is false for a file that is not an object", () => {
    expect(overridesCutOff("[1]")).toBe(false);
  });

  test("is false when the overrides are not an object", () => {
    expect(overridesCutOff(overrides("x"))).toBe(false);
  });
});

describe("the line of a package.json whose overrides were cut off", () => {
  test("is written after the packages", () => {
    const check: DependencyCheck = {
      entries: [entry({ outcome: { kind: "missing" } })],
      unread: [],
      cutOff: ["web/package.json"],
    };
    expect(lines(check)).toEqual([
      "`foo`: npm のレジストリにない",
      "`web/package.json`: 入れ子が深すぎて、足した依存の一部を確かめられなかった",
    ]);
  });
});
