import { describe, expect, test } from "bun:test";

import {
  MAX_DEPENDENCY_FILES,
  MAX_LOOKED_UP_PACKAGES,
} from "@/server/application/check-added-dependencies";
import { checkDependencyUpdates } from "@/server/application/check-dependency-updates";
import type { TreeFileRead } from "@/server/application/ports/git-workspace";
import type { PeerConflict } from "@/server/domain/dependency-update-facts";
import type {
  PackageManifest,
  PackageRecord,
} from "@/server/domain/package-record";
import { SEMVER_RANGES } from "@/server/infrastructure/npm/semver-range";

const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
const TRUSTED = "c".repeat(40);

// 終わらない合図。
const NEVER = new AbortController().signal;

type File = string | Error | TreeFileRead;
type Files = Readonly<Record<string, File>>;

function pkg(value: Record<string, unknown>): string {
  return JSON.stringify(value);
}

function version(
  name: string,
  peers: Record<string, string> = {},
): PackageManifest {
  return {
    version: name,
    publishedAt: null,
    deprecated: null,
    engines: new Map(),
    entries: null,
    peers: new Map(Object.entries(peers)),
  };
}

// 範囲から演算子を除いた版があり、どの版も同じ `peerDependencies` を持つ記録。
function recordOf(
  ranges: readonly string[],
  peers: Record<string, string> = {},
  latest: PackageManifest | null = null,
): PackageRecord {
  return {
    kind: "found",
    versions: ranges.map((range) => version(range.replace(/^\D+/, ""), peers)),
    latest,
  };
}

type Registry = (
  name: string,
  ranges: readonly string[],
) => PackageRecord | Error;

async function check(
  before: Files,
  after: Files,
  options: {
    registry?: Registry | null;
    trusted?: Files;
    signal?: AbortSignal;
    /** 変わったファイルの一覧。省くと、前か後にあるすべてのファイル。 */
    files?: readonly string[];
  } = {},
) {
  const asked: string[] = [];
  const logged: string[] = [];
  const registry = options.registry;
  const trees: Readonly<Record<string, Files>> = {
    [BASE]: before,
    [HEAD]: after,
    [TRUSTED]: options.trusted ?? {},
  };
  const result = await checkDependencyUpdates(
    {
      git: {
        readTreeFile: async (_repository, sha, path) => {
          const file = trees[sha]?.[path];
          if (file instanceof Error) throw file;
          if (file === undefined) return { kind: "absent" };
          return typeof file === "string" ? { kind: "text", text: file } : file;
        },
      },
      trustedSha: TRUSTED,
      registry:
        registry === null
          ? null
          : {
              readRecord: async (name, ranges) => {
                asked.push(name);
                const answer = (registry ?? ((_name, r) => recordOf(r)))(
                  name,
                  ranges,
                );
                if (answer instanceof Error) throw answer;
                return answer;
              },
            },
      ranges: SEMVER_RANGES,
      parseToml: (text) => Bun.TOML.parse(text),
      parseYaml: (text) => Bun.YAML.parse(text),
      logError: (message) => {
        logged.push(message);
      },
    },
    {
      repository: "me/app",
      base: BASE,
      headSha: HEAD,
      files: options.files ?? [
        ...new Set([...Object.keys(before), ...Object.keys(after)]),
      ],
    },
    options.signal ?? NEVER,
  );
  return { result, asked, logged };
}

const HONO_4 = pkg({ dependencies: { hono: "^4.13.23" } });
const HONO_5 = pkg({ dependencies: { hono: "^5.0.1" } });

// hono を上げ、ほかの依存 `x` を持つ変更。
const WITH_X = [
  { "package.json": pkg({ dependencies: { hono: "^4.13.23", x: "^0.4.0" } }) },
  { "package.json": pkg({ dependencies: { hono: "^5.0.1", x: "^0.4.0" } }) },
] as const;

describe("checkDependencyUpdates", () => {
  test("reads the versions before and after an update", async () => {
    const { result } = await check(
      { "package.json": HONO_4 },
      { "package.json": HONO_5 },
    );

    expect([
      result?.updates[0]?.from?.version,
      result?.updates[0]?.to?.version,
    ]).toEqual(["4.13.23", "5.0.1"]);
  });

  test.each<[string, Files, Files]>([
    ["no package.json changed", { "a.ts": "" }, { "a.ts": "x" }],
    [
      "only the scripts changed",
      { "package.json": HONO_4 },
      {
        "package.json": pkg({
          scripts: { a: "b" },
          dependencies: { hono: "^4.13.23" },
        }),
      },
    ],
    [
      "the range names the same version",
      { "package.json": HONO_4 },
      { "package.json": pkg({ dependencies: { hono: "4.13.23" } }) },
    ],
    ["the package.json is new", {}, { "package.json": HONO_5 }],
    ["the package.json is gone", { "package.json": HONO_4 }, {}],
    [
      "the file is in node_modules",
      { "node_modules/a/package.json": HONO_4 },
      { "node_modules/a/package.json": HONO_5 },
    ],
  ])("returns null and asks nothing when %s", async (_case, before, after) => {
    const { result, asked } = await check(before, after);

    expect([result, asked]).toEqual([null, []]);
  });

  test("finds a direct dependency whose peer does not include the new version", async () => {
    const { result } = await check(...WITH_X, {
      registry: (name, ranges) =>
        name === "x"
          ? recordOf(ranges, { hono: "^4" }, version("0.8.0", { hono: ">=4" }))
          : recordOf(ranges),
    });

    expect(result?.updates[0]?.peers).toEqual([
      {
        name: "x",
        version: "0.4.0",
        range: "^4",
        certain: true,
        latest: { version: "0.8.0", range: ">=4", includes: true },
      },
    ]);
  });

  test.each<[string, PackageManifest | null, PeerConflict["latest"]]>([
    ["has no latest version", null, null],
    [
      "no longer needs the peer",
      version("1.0.0"),
      { version: "1.0.0", range: null, includes: undefined },
    ],
  ])("says so when the dependency %s", async (_case, latest, expected) => {
    const { result } = await check(...WITH_X, {
      registry: (name, ranges) =>
        recordOf(ranges, name === "x" ? { hono: "^4" } : {}, latest),
    });

    expect(result?.updates[0]?.peers[0]?.latest).toEqual(expected);
  });

  test("is not certain about a peer range it cannot read", async () => {
    const { result } = await check(...WITH_X, {
      registry: (name, ranges) =>
        recordOf(ranges, name === "x" ? { hono: "??" } : {}),
    });

    expect(result?.updates[0]?.peers[0]?.certain).toBe(false);
  });

  test("returns no peer that includes the new version", async () => {
    const { result } = await check(...WITH_X, {
      registry: (name, ranges) =>
        recordOf(ranges, name === "x" ? { hono: "^4 || ^5" } : {}),
    });

    expect(result?.updates[0]?.peers).toEqual([]);
  });

  test("still checks the peers when the record of the update cannot be read", async () => {
    const { result } = await check(...WITH_X, {
      registry: (name, ranges) =>
        name === "x"
          ? recordOf(ranges, { hono: "^4" })
          : { kind: "unknown", reason: "timeout" },
    });

    expect([
      result?.updates[0]?.outcome,
      result?.updates[0]?.peers.map(({ name }) => name),
      result?.uncheckedPeers,
    ]).toEqual([{ kind: "unknown", reason: "timeout" }, ["x"], []]);
  });

  test("lists the dependencies whose peers could not be read", async () => {
    const { result } = await check(
      ...([
        {
          "package.json": pkg({
            dependencies: { hono: "^4.13.23", x: "^1", y: "github:o/y" },
          }),
        },
        {
          "package.json": pkg({
            dependencies: { hono: "^5.0.1", x: "^1", y: "github:o/y" },
          }),
        },
      ] as const),
      {
        registry: (name, ranges) =>
          name === "x" ? { kind: "missing" } : recordOf(ranges),
      },
    );

    expect(result?.uncheckedPeers).toEqual([
      { name: "x", reason: "npm のレジストリにない" },
      {
        name: "y",
        reason: "レジストリの外から入れる指定なので確かめていない",
      },
    ]);
  });

  test("lists a dependency whose range matches no version of its record", async () => {
    const { result } = await check(...WITH_X, {
      registry: (name, ranges) =>
        name === "x"
          ? { kind: "found", versions: [null], latest: null }
          : recordOf(ranges),
    });

    expect(result?.uncheckedPeers).toEqual([
      {
        name: "x",
        reason: "範囲に合う版を、レジストリの記録から決められなかった",
      },
    ]);
  });

  test("finds an override that pins another version without the registry", async () => {
    const { result, asked } = await check(
      { "package.json": HONO_4 },
      {
        "package.json": pkg({
          dependencies: { hono: "^5.0.1" },
          overrides: { hono: "4.13.23" },
        }),
      },
      { registry: null },
    );

    expect([
      result?.updates[0]?.overrides,
      result?.updates[0]?.outcome,
      asked,
    ]).toEqual([
      [
        {
          section: "overrides",
          range: "4.13.23",
          certain: true,
          path: "package.json",
        },
      ],
      { kind: "not_sent", reason: "resumed" },
      [],
    ]);
  });

  test("reads the overrides of the root for a package of a workspace", async () => {
    const root = pkg({ overrides: { hono: "4.13.23" } });
    const { result } = await check(
      { "apps/a/package.json": HONO_4, "package.json": root },
      { "apps/a/package.json": HONO_5, "package.json": root },
    );

    expect(result?.updates[0]?.overrides.map(({ path }) => path)).toEqual([
      "package.json",
    ]);
  });

  test("says that the root could not be read, once", async () => {
    const { result } = await check(
      { "apps/a/package.json": HONO_4, "package.json": "{" },
      { "apps/a/package.json": HONO_5, "package.json": "{" },
    );

    expect([result?.unread, result?.rootOverridesUnread]).toEqual([
      ["package.json"],
      true,
    ]);
  });

  test.each<[string, File]>([
    ["too large", { kind: "too_large" }],
    ["not JSON", "{"],
    ["not readable by git", new Error("git failed")],
  ])(
    "says that a root outside the change could not be read when it is %s",
    async (_case, root) => {
      const { result } = await check(
        { "apps/a/package.json": HONO_4, "package.json": root },
        { "apps/a/package.json": HONO_5, "package.json": root },
        { files: ["apps/a/package.json"] },
      );

      // 直下は変わっていないので、版の変化を確かめられなかったファイルには入れない。
      expect([result?.unread, result?.rootOverridesUnread]).toEqual([[], true]);
    },
  );

  test.each<[string, Files]>([
    ["has no root", {}],
    ["has a root that can be read", { "package.json": pkg({}) }],
  ])(
    "does not say that the overrides are unchecked when the repository %s",
    async (_case, root) => {
      const { result } = await check(
        { "apps/a/package.json": HONO_4, ...root },
        { "apps/a/package.json": HONO_5, ...root },
        { files: ["apps/a/package.json"] },
      );

      expect(result).not.toHaveProperty("rootOverridesUnread");
    },
  );

  test("merges the same update of two files", async () => {
    const { result, asked } = await check(
      { "a/package.json": HONO_4, "b/package.json": HONO_4 },
      { "a/package.json": HONO_5, "b/package.json": HONO_5 },
    );

    expect([result?.updates.map(({ paths }) => paths), asked]).toEqual([
      [["a/package.json", "b/package.json"]],
      ["hono"],
    ]);
  });

  test("asks for the updates of a major version first", async () => {
    const { result, asked } = await check(
      {
        "package.json": pkg({
          dependencies: { a: "^1.0.0", b: "next", c: "^1.0.0", d: "1.0.0" },
        }),
      },
      {
        "package.json": pkg({
          dependencies: { a: "^1.1.0", b: "beta", c: "^2.0.0", d: "1.0.0" },
        }),
      },
    );

    expect([result?.updates.map(({ name }) => name), asked]).toEqual([
      ["c", "b", "a"],
      ["c", "b", "a", "d"],
    ]);
  });

  test("does not ask about more packages than the cap", async () => {
    const dependencies = (range: string) =>
      Object.fromEntries(
        Array.from({ length: MAX_LOOKED_UP_PACKAGES + 2 }, (_, index) => [
          `p${index}`,
          range,
        ]),
      );
    const { result, asked } = await check(
      { "package.json": pkg({ dependencies: dependencies("1.0.0") }) },
      { "package.json": pkg({ dependencies: dependencies("2.0.0") }) },
    );

    expect([
      asked.length,
      result?.updates.filter(({ outcome }) => outcome.kind === "not_looked_up")
        .length,
    ]).toEqual([MAX_LOOKED_UP_PACKAGES, 2]);
  });

  test.each<
    [
      string,
      Files,
      Files,
      "other_registry" | "registry_changed" | "config_unreadable",
    ]
  >([
    [
      "the default registry is another one",
      { ".npmrc": "registry=https://npm.example.com" },
      { ".npmrc": "registry=https://npm.example.com" },
      "other_registry",
    ],
    [
      "the change sets another registry",
      { ".npmrc": "registry=https://npm.example.com" },
      {},
      "registry_changed",
    ],
    [
      "the change drops another registry",
      {},
      { ".npmrc": "registry=https://npm.example.com" },
      "registry_changed",
    ],
    [
      "the settings cannot be read",
      { ".npmrc": { kind: "not_regular" } },
      {},
      "config_unreadable",
    ],
  ])("sends no name when %s", async (_case, atHead, trusted, reason) => {
    const { result, asked } = await check(
      { "package.json": HONO_4 },
      { "package.json": HONO_5, ...atHead },
      { trusted },
    );

    expect([asked, result?.updates[0]?.outcome]).toEqual([
      [],
      {
        kind: "not_sent",
        reason,
      },
    ]);
  });

  test("sends no name when .yarnrc.yml sets another registry", async () => {
    const yarnrc = {
      ".yarnrc.yml": "npmRegistryServer: https://npm.example.com",
    };
    const { result, asked } = await check(
      { "package.json": HONO_4 },
      { "package.json": HONO_5, ...yarnrc },
      { trusted: yarnrc },
    );

    expect([asked, result?.updates[0]?.outcome]).toEqual([
      [],
      { kind: "not_sent", reason: "other_registry" },
    ]);
  });

  test("does not send a name of a private scope", async () => {
    const npmrc = { ".npmrc": "@acme:registry=https://npm.example.com" };
    const file = (range: string) => ({
      "package.json": pkg({ dependencies: { hono: range, "@acme/x": "^1" } }),
    });
    const { asked } = await check(
      file("^4.0.0"),
      { ...file("^5.0.0"), ...npmrc },
      { trusted: npmrc },
    );

    expect(asked).toEqual(["hono"]);
  });

  test("does not ask about a name that npm does not allow", async () => {
    const { result, asked } = await check(
      { "package.json": pkg({ dependencies: { "../a": "1.0.0" } }) },
      { "package.json": pkg({ dependencies: { "../a": "2.0.0" } }) },
    );

    expect([asked, result?.updates[0]?.outcome]).toEqual([
      [],
      { kind: "unknown", reason: "invalid_name" },
    ]);
  });

  test("asks nothing for a source outside the registry", async () => {
    const file = (tag: string) => ({
      "package.json": pkg({
        dependencies: { a: `github:o/a#${tag}`, b: "^1.0.0" },
      }),
    });
    const { result, asked } = await check(file("v1"), file("v2"));

    expect([
      asked,
      result?.updates[0]?.outcome,
      result?.updates[0]?.peerVersion,
      result?.uncheckedPeers,
    ]).toEqual([[], { kind: "outside_registry" }, null, []]);
  });

  test("does not compare a source outside the registry with a version of it", async () => {
    const { result } = await check(
      {
        "package.json": pkg({
          dependencies: { a: "github:o/a#v1", b: "^1.0.0" },
        }),
      },
      { "package.json": pkg({ dependencies: { a: "^2.0.0", b: "^2.0.0" } }) },
    );

    expect(result?.updates.find(({ name }) => name === "a")?.outcome).toEqual({
      kind: "outside_registry",
    });
  });

  test("starts no request after the deadline", async () => {
    const { result, asked } = await check(
      { "package.json": HONO_4 },
      { "package.json": HONO_5 },
      { signal: AbortSignal.abort() },
    );

    expect([asked, result?.updates[0]?.outcome]).toEqual([
      [],
      { kind: "unknown", reason: "timeout" },
    ]);
  });

  test("goes on when the registry throws", async () => {
    const { result, logged } = await check(
      { "package.json": HONO_4 },
      { "package.json": HONO_5 },
      { registry: () => new Error("boom") },
    );

    expect([result?.updates[0]?.outcome, logged]).toEqual([
      { kind: "unknown", reason: "network" },
      ["Failed to look up hono on the npm registry:"],
    ]);
  });

  test("leaves the version open when the range names none and the registry has none", async () => {
    const { result } = await check(
      { "package.json": HONO_4 },
      { "package.json": pkg({ dependencies: { hono: "latest" } }) },
      { registry: () => ({ kind: "missing" }) },
    );

    expect(result?.updates[0]?.peerVersion).toBeNull();
  });

  test.each<[string, File]>([
    ["too large", { kind: "too_large" }],
    ["not JSON", "{"],
    ["not readable by git", new Error("git failed")],
  ])("lists a package.json that is %s", async (_case, file) => {
    const { result } = await check(
      { "package.json": HONO_4 },
      { "package.json": file },
    );

    expect(result).toEqual({
      updates: [],
      unread: ["package.json"],
      uncheckedPeers: [],
    });
  });

  test("lists the files over the cap as unread", async () => {
    const files = (text: string) =>
      Object.fromEntries(
        Array.from({ length: MAX_DEPENDENCY_FILES + 1 }, (_, index) => [
          `p${index}/package.json`,
          text,
        ]),
      );
    const { result } = await check(files(HONO_4), files(HONO_5));

    expect(result?.unread).toEqual([`p${MAX_DEPENDENCY_FILES}/package.json`]);
  });
});
