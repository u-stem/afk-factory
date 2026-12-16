import { describe, expect, test } from "bun:test";

import {
  addedPackages,
  type DependencyCheck,
  type DependencyEntry,
  dependencyRecordLines,
  isRegistryPackageName,
  needsDependencyLook,
  NO_DEPENDENCY_CHECK,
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

  test("reads a name that is in two sections once", () => {
    const after = JSON.stringify({
      dependencies: { a: "^1" },
      devDependencies: { a: "^2" },
    });
    expect(addedPackages(null, after)).toEqual([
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
    ["a git URL", "git+https://example.com/x.git"],
    ["an https URL", "https://example.com/x.tgz"],
    ["a github scheme", "github:user/repo"],
    ["a GitHub shorthand", "user/repo#main"],
    ["a relative path", "./local"],
  ])("skips %s specs", (_case, spec) => {
    expect(names(null, pkg({ a: spec }))).toEqual([]);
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

function lines(check: DependencyCheck, limit = 50): readonly string[] {
  return dependencyRecordLines(check, NOW, limit);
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
      "`foo`: npm で公開から 2 日（範囲に合う最新の版 `1.0.3` は公開から 1 日）",
    ]);
  });

  test("says when no version matches the range", () => {
    const check = only(
      entry({ outcome: { kind: "found", firstPublishedAt: ago(40) } }),
    );
    expect(lines(check)).toEqual([
      "`foo`: npm で公開から 40 日（範囲に合う版はない）",
    ]);
  });

  test("counts a publish time in the future as 0 days", () => {
    const check = only(
      entry({ outcome: { kind: "found", firstPublishedAt: ago(-3) } }),
    );
    expect(lines(check)[0]).toContain("公開から 0 日");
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

  test("wraps a name that has a backtick in a longer code span", () => {
    const check = only(entry({ name: "a`b", outcome: { kind: "missing" } }));
    expect(lines(check)[0]).toStartWith("``a`b``");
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
    expect(lines(check, 2)).toEqual([
      "`a`: npm のレジストリにない",
      "`b`: npm のレジストリにない",
      "ほか 1 件は確かめていない",
    ]);
  });

  test("returns no lines for the empty check", () => {
    expect(lines(NO_DEPENDENCY_CHECK)).toEqual([]);
  });
});

describe("needsDependencyLook", () => {
  test("is false for the empty check", () => {
    expect(needsDependencyLook(NO_DEPENDENCY_CHECK, NOW)).toBe(false);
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

  test("is true for a package.json that could not be read", () => {
    expect(
      needsDependencyLook({ entries: [], unread: ["package.json"] }, NOW),
    ).toBe(true);
  });
});
