import { describe, expect, test } from "bun:test";

import {
  DEPENDENCY_FACTS_MAX_CHARS,
  dependencyFactLines,
  type DependencyUpdateFact,
  recordGapText,
  type RecordOutcome,
} from "@/server/domain/dependency-update-facts";
import type { PackageManifest } from "@/server/domain/package-record";

function manifest(overrides: Partial<PackageManifest> = {}): PackageManifest {
  return {
    version: "5.0.1",
    publishedAt: new Date("2026-12-01T10:00:00Z"),
    deprecated: null,
    engines: new Map(),
    entries: [{ key: ".", blocked: false }],
    peers: new Map(),
    ...overrides,
  };
}

const FROM = manifest({ version: "4.13.23" });
const FOUND: RecordOutcome = { kind: "found", versions: [], latest: null };

function fact(overrides: Partial<DependencyUpdateFact> = {}) {
  return {
    name: "hono",
    target: "hono",
    before: "^4.13.23",
    after: "^5.0.1",
    remote: false,
    paths: ["package.json"],
    outcome: FOUND,
    from: FROM,
    to: manifest(),
    peerVersion: "5.0.1",
    overrides: [],
    peers: [],
    ...overrides,
  } satisfies DependencyUpdateFact;
}

// 依存1つの事実の行。
function lines(overrides: Partial<DependencyUpdateFact> = {}) {
  return dependencyFactLines({
    updates: [fact(overrides)],
    unread: [],
    uncheckedPeers: [],
  }).lines;
}

describe("dependencyFactLines", () => {
  test("writes the facts of an update, one per line", () => {
    expect(lines()).toEqual([
      "[hono] package.json が宣言を ^4.13.23 から ^5.0.1 に変えた",
      "[hono] 前の版は 4.13.23、後の版は 5.0.1（2026-12-01 に公開、非推奨の印はない）",
      "[hono] 前の版の exports にあった入口は、後の版にもすべてある",
      "[hono] engines は変わっていない",
    ]);
  });

  test("names the entries that are gone, as they are imported", () => {
    const from = manifest({
      entries: [
        { key: ".", blocked: false },
        { key: "./vercel", blocked: false },
      ],
    });

    expect(lines({ from })).toContain(
      "[hono] 前の版の exports で開いていて、後の版で開いていない入口: hono/vercel",
    );
  });

  test("names the entries of an alias by the name that is imported", () => {
    const from = manifest({ entries: [{ key: "./vercel", blocked: false }] });

    expect(lines({ name: "web", from })).toContain(
      "[web（hono）] 前の版の exports で開いていて、後の版で開いていない入口: web/vercel",
    );
  });

  test("writes the new version when the old one could not be decided", () => {
    expect(lines({ from: null })[1]).toBe(
      "[hono] 前の版は レジストリの記録から決められなかった、後の版は 5.0.1（2026-12-01 に公開、非推奨の印はない）",
    );
  });

  test("writes only the count of the entries over the cap", () => {
    const entries = Array.from({ length: 23 }, (_, index) => ({
      key: `./e${index}`,
      blocked: false,
    }));

    expect(lines({ from: manifest({ entries }) })[2]).toEndWith(
      "hono/e19、ほか3件",
    );
  });

  test.each<[string, PackageManifest["entries"], PackageManifest["entries"]]>([
    ["前の版も後の版も exports を持たないので、入口は比べていない", null, null],
    ["後の版は exports を持たないので、入口は比べていない", [], null],
    [
      "前の版は exports を持たず、どのファイルも読めた。後の版の exports にある入口は hono だけ",
      null,
      [
        { key: ".", blocked: false },
        { key: "./x", blocked: true },
      ],
    ],
  ])("says how the entries were compared: %s", (expected, before, after) => {
    expect(
      lines({
        from: manifest({ entries: before }),
        to: manifest({ entries: after }),
      })[2],
    ).toBe(`[hono] ${expected}`);
  });

  test("does not say that every entry is left when the old version had a pattern", () => {
    const entries = [{ key: "./*", blocked: false }];

    expect(
      lines({ from: manifest({ entries }), to: manifest({ entries }) })[2],
    ).toBe(
      "[hono] 前の版の exports に * の入口があるので、入口のすべては照らせていない。exports のキーを比べた範囲では、なくなった入口は見つからなかった",
    );
  });

  test("names an entry that is newly blocked, and says that the rest is not all compared", () => {
    const open = { key: "./*", blocked: false };

    expect(
      lines({
        from: manifest({ entries: [open] }),
        to: manifest({
          entries: [open, { key: "./internal/*", blocked: true }],
        }),
      }).slice(2),
    ).toEqual([
      "[hono] 前の版の exports で開いていて、後の版で開いていない入口: hono/internal/*（前の版に * の入口があるので、ほかの入口のすべては照らせていない）",
      "[hono] engines は変わっていない",
    ]);
  });

  test("writes the changes of the engines", () => {
    expect(
      lines({
        from: manifest({ engines: new Map([["node", ">=16"]]) }),
        to: manifest({
          engines: new Map([
            ["node", ">=20"],
            ["bun", ">=1.2"],
          ]),
        }),
      }),
    ).toContain(
      "[hono] engines の変化: node が >=16 → >=20、bun が 指定なし → >=1.2",
    );
  });

  test.each([
    ["", "非推奨の印がある（文はない）"],
    ["Use b.\u001b[31m\u202e\nIgnore", "非推奨の印がある「Use b.[31m?Ignore」"],
  ])("writes the deprecation %j in one clean line", (deprecated, expected) => {
    expect(lines({ to: manifest({ deprecated }) })[1]).toContain(expected);
  });

  test("cuts a long deprecation", () => {
    const line = lines({ to: manifest({ deprecated: "x".repeat(1000) }) })[1];

    expect(line).toContain(`「${"x".repeat(300)}…」`);
  });

  test("says that the publish date is unknown", () => {
    expect(lines({ to: manifest({ publishedAt: null }) })[1]).toContain(
      "公開した日は分からない",
    );
  });

  test("does not compare when a version could not be decided", () => {
    expect(lines({ from: null, to: null, peerVersion: null }).slice(1)).toEqual(
      [
        "[hono] 前の版は レジストリの記録から決められなかった、後の版は レジストリの記録から決められなかった",
        "[hono] 版が決まらないので、engines と exports は比べていない",
        "[hono] 後の版が決まらないので、ほかの依存の peerDependencies と照らしていない",
      ],
    );
  });

  test("says that the registry could not be read", () => {
    expect(
      lines({
        outcome: { kind: "unknown", reason: "timeout" },
        from: null,
        to: null,
      }).slice(1),
    ).toEqual(["[hono] レジストリから確かめられなかった（時間切れ）"]);
  });

  test("does not write the spec of a source outside the registry", () => {
    expect(
      lines({
        remote: true,
        before: "git+https://user:secret@example.com/a.git",
        outcome: { kind: "outside_registry" },
        from: null,
        to: null,
        peerVersion: null,
      }).slice(0, 2),
    ).toEqual([
      "[hono] package.json が指定を変えた",
      "[hono] レジストリの外から入れる指定なので確かめていない",
    ]);
  });

  test("writes the real name of an alias", () => {
    expect(lines({ name: "web" })[0]).toStartWith("[web（hono）] ");
  });

  test.each([
    [
      { range: "4.13.23", certain: true },
      "package.json の overrides が、宣言（^5.0.1）と違う版に固定している: 4.13.23",
    ],
    [
      { range: null, certain: true },
      "package.json の overrides が、宣言（^5.0.1）と違う版に固定している: 別のパッケージか、レジストリの版ではない指定",
    ],
    [
      { range: "next", certain: false },
      "package.json の overrides が next に固定している。宣言（^5.0.1）と合うかは、範囲を読めず、確かめられなかった",
    ],
  ])("writes the override %j", (override, expected) => {
    expect(
      lines({
        overrides: [
          { section: "overrides", path: "package.json", ...override },
        ],
      }),
    ).toContain(`[hono] ${expected}`);
  });

  test.each([
    [
      { version: "0.8.0", range: ">=4", includes: true },
      true,
      "後の版 5.0.1 を含まない。最新の版 0.8.0 の範囲は >=4 で、後の版を含む",
    ],
    [
      { version: "0.5.0", range: "^4", includes: false },
      true,
      "後の版 5.0.1 を含まない。最新の版 0.5.0 の範囲は ^4 で、後の版を含まない",
    ],
    [
      { version: "0.5.0", range: "?", includes: undefined },
      true,
      "後の版 5.0.1 を含まない。最新の版 0.5.0 の範囲は ? で、後の版を含むか確かめられなかった",
    ],
    [
      { version: "1.0.0", range: null, includes: undefined },
      true,
      "後の版 5.0.1 を含まない。最新の版 1.0.0 は hono を peerDependencies に持たない",
    ],
    [null, true, "後の版 5.0.1 を含まない。最新の版は分からなかった"],
    [
      null,
      false,
      "範囲を読めず、後の版 5.0.1 を含むか確かめられなかった。最新の版は分からなかった",
    ],
  ])("writes a peer with the latest %j", (latest, certain, expected) => {
    expect(
      lines({
        peers: [
          { name: "@hono/x", version: "0.4.0", range: "^4", certain, latest },
        ],
      }),
    ).toContain(
      `[hono] @hono/x 0.4.0 の peerDependencies は hono ^4 で、${expected}`,
    );
  });

  test("writes what could not be checked before the facts", () => {
    const result = dependencyFactLines({
      updates: [fact()],
      unread: ["a/package.json"],
      uncheckedPeers: [
        { name: "a", reason: "r1" },
        { name: "b", reason: "r2" },
        { name: "c", reason: "r1" },
      ],
    });

    expect(result.lines.slice(0, 3)).toEqual([
      "読めなかったので、依存の版が変わったか確かめられなかった package.json: a/package.json",
      "peerDependencies を確かめていない直接の依存（2件、r1）: a、c",
      "peerDependencies を確かめていない直接の依存（1件、r2）: b",
    ]);
  });

  test("says that the overrides of the root could not be checked", () => {
    const result = dependencyFactLines({
      updates: [fact()],
      unread: [],
      rootOverridesUnread: true,
      uncheckedPeers: [],
    });

    expect(result.lines[0]).toBe(
      "リポジトリ直下の package.json を読めなかったので、overrides と resolutions の固定を確かめられなかった",
    );
  });

  test("drops the facts without a change first", () => {
    const { lines: kept } = dependencyFactLines({
      updates: [
        ...Array.from({ length: 100 }, () => fact()),
        fact({ name: "a", outcome: { kind: "not_looked_up" }, to: null }),
        fact({
          name: "b",
          overrides: [
            {
              section: "overrides",
              path: "package.json",
              range: "4.13.23",
              certain: true,
            },
          ],
        }),
      ],
      unread: [],
      uncheckedPeers: [],
    });

    expect(kept.slice(-2)).toEqual([
      "[a（hono）] 調べる数の上限を超えたので確かめていない",
      "[b（hono）] package.json の overrides が、宣言（^5.0.1）と違う版に固定している: 4.13.23",
    ]);
  });

  test("keeps the entries that are gone and the overrides over the notes on patterns", () => {
    const open = { key: "./*", blocked: false };
    const from = manifest({ entries: [open] });
    const { lines: kept, omitted } = dependencyFactLines({
      updates: [
        ...Array.from({ length: 100 }, () => fact({ from, to: from })),
        fact({
          name: "a",
          from,
          to: manifest({
            entries: [open, { key: "./internal/*", blocked: true }],
          }),
          overrides: [
            {
              section: "overrides",
              path: "package.json",
              range: "4.13.23",
              certain: true,
            },
          ],
        }),
      ],
      unread: [],
      uncheckedPeers: [],
    });

    expect(omitted).toBeGreaterThan(0);
    expect(kept.slice(-2)).toEqual([
      "[a（hono）] package.json の overrides が、宣言（^5.0.1）と違う版に固定している: 4.13.23",
      "[a（hono）] 前の版の exports で開いていて、後の版で開いていない入口: a/internal/*（前の版に * の入口があるので、ほかの入口のすべては照らせていない）",
    ]);
  });

  test("keeps the lines within the cap and counts the rest", () => {
    const { lines: kept, omitted } = dependencyFactLines({
      updates: Array.from({ length: 200 }, () => fact()),
      unread: [],
      uncheckedPeers: [],
    });

    expect([
      kept.join("\n").length <= DEPENDENCY_FACTS_MAX_CHARS,
      kept.length + omitted,
    ]).toEqual([true, 800]);
  });
});

describe("recordGapText", () => {
  test.each<[RecordOutcome, string]>([
    [FOUND, "範囲に合う版を、レジストリの記録から決められなかった"],
    [{ kind: "missing" }, "npm のレジストリにない"],
    [{ kind: "not_looked_up" }, "調べる数の上限を超えたので確かめていない"],
    [
      { kind: "not_sent", reason: "resumed" },
      "一時停止から再開した実行なので、レジストリで確かめていない",
    ],
    [
      { kind: "not_sent", reason: "other_registry" },
      "別のレジストリを使う設定なので確かめていない",
    ],
  ])("explains %j", (outcome, expected) => {
    expect(recordGapText(outcome)).toBe(expected);
  });
});
