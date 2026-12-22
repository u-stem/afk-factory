import { describe, expect, test } from "bun:test";

import {
  checkAddedDependencies,
  DEPENDENCY_FILE_MAX_BYTES,
  LOOKUP_CONCURRENCY,
  MAX_DEPENDENCY_FILES,
  MAX_LOOKED_UP_PACKAGES,
} from "@/server/application/check-added-dependencies";
import type {
  BlobRead,
  TreeDiffEntry,
  TreeFileRead,
} from "@/server/application/ports/git-workspace";
import type { PackageLookup } from "@/server/domain/added-dependencies";
import type { TreeChange } from "@/server/domain/ci-files";

const FOUND: PackageLookup = {
  kind: "found",
  firstPublishedAt: new Date("2026-01-01T00:00:00Z"),
};

function manifest(deps: Record<string, string>): string {
  return JSON.stringify({ dependencies: deps });
}

type Blobs = Record<string, BlobRead>;

// 終わらない合図。
const NEVER = new AbortController().signal;

const HEAD = "c".repeat(40);

// 着手のコミット。レジストリの設定を、エージェントが変えられない時点から読むために使う。
const TRUSTED = "d".repeat(40);

// ファイルごとに、前と後の blob の ID を決め、中身を表に足す。
function diffOf(
  files: readonly {
    path: string;
    before?: BlobRead | null;
    after?: BlobRead;
    overrides?: Partial<TreeDiffEntry>;
  }[],
): { diff: TreeDiffEntry[]; blobs: Blobs } {
  const blobs: Blobs = {};
  const diff = files.map(({ path, before = null, after, overrides }) => {
    const oldOid = before === null ? null : `old:${path}`;
    const newOid = after === undefined ? null : `new:${path}`;
    if (before !== null && oldOid !== null) blobs[oldOid] = before;
    if (after !== undefined && newOid !== null) blobs[newOid] = after;
    return {
      status: before === null ? "A" : after === undefined ? "D" : "M",
      path,
      oldMode: before === null ? "000000" : "100644",
      newMode: after === undefined ? "000000" : "100644",
      oldOid,
      newOid,
      added: 1,
      deleted: 0,
      ...overrides,
    } satisfies TreeDiffEntry;
  });
  return { diff, blobs };
}

function text(value: string): BlobRead {
  return { kind: "text", text: value };
}

function setUp(
  blobs: Blobs,
  lookup: (
    name: string,
    range: string,
    signal: AbortSignal,
  ) => Promise<PackageLookup> = () => Promise.resolve(FOUND),
  config: Readonly<Record<string, string | Error>> = {},
  // 着手のコミットの時点の設定。省くと、検証したコミットと同じ(リポジトリが、最初から持っていた設定)。
  trustedConfig: Readonly<Record<string, string | Error>> = config,
) {
  const reads: { oid: string; maxBytes: number }[] = [];
  const lookups: { name: string; range: string }[] = [];
  const logged: string[] = [];
  const configReads: string[] = [];
  const trustedReads: string[] = [];
  const deps = {
    trustedSha: TRUSTED,
    git: {
      readTreeFile: async (
        _repository: string,
        sha: string,
        path: string,
      ): Promise<TreeFileRead> => {
        (sha === TRUSTED ? trustedReads : configReads).push(path);
        const file = (sha === TRUSTED ? trustedConfig : config)[path];
        if (file instanceof Error) throw file;
        return file === undefined
          ? { kind: "absent" }
          : { kind: "text", text: file };
      },
      readBlob: async (_repository: string, oid: string, maxBytes: number) => {
        reads.push({ oid, maxBytes });
        const found = blobs[oid];
        if (found === undefined) throw new Error(`no such blob ${oid}`);
        return found;
      },
    },
    registry: {
      lookup: (name: string, range: string, signal: AbortSignal) => {
        lookups.push({ name, range });
        return lookup(name, range, signal);
      },
    },
    parseToml: (text: string): unknown => Bun.TOML.parse(text),
    parseYaml: (text: string): unknown => Bun.YAML.parse(text),
    logError: (message: string) => {
      logged.push(message);
    },
  };
  return { deps, reads, lookups, logged, configReads, trustedReads };
}

async function run(
  files: Parameters<typeof diffOf>[0],
  lookup?: (
    name: string,
    range: string,
    signal: AbortSignal,
  ) => Promise<PackageLookup>,
  signal: AbortSignal = new AbortController().signal,
  config: Readonly<Record<string, string | Error>> = {},
  trustedConfig: Readonly<Record<string, string | Error>> = config,
) {
  const { diff, blobs } = diffOf(files);
  const setup = setUp(blobs, lookup, config, trustedConfig);
  const result = await checkAddedDependencies(
    setup.deps,
    "acme/api",
    HEAD,
    diff,
    [],
    signal,
  );
  return { result, ...setup };
}

describe("checkAddedDependencies", () => {
  test("looks up a dependency that the change added", async () => {
    const { lookups } = await run([
      {
        path: "package.json",
        before: text(manifest({ a: "^1" })),
        after: text(manifest({ a: "^1", b: "^2" })),
      },
    ]);

    expect(lookups).toEqual([{ name: "b", range: "^2" }]);
  });

  test("returns the registry result for the added dependency", async () => {
    const { result } = await run(
      [{ path: "package.json", after: text(manifest({ b: "^2" })) }],
      () => Promise.resolve({ kind: "missing" }),
    );

    expect(result.entries).toEqual([
      {
        name: "b",
        target: "b",
        range: "^2",
        paths: ["package.json"],
        outcome: { kind: "missing" },
      },
    ]);
  });

  test("does not look up a version bump", async () => {
    const { lookups } = await run([
      {
        path: "package.json",
        before: text(manifest({ a: "^1" })),
        after: text(manifest({ a: "^2" })),
      },
    ]);

    expect(lookups).toEqual([]);
  });

  test("looks up the real name of an npm alias", async () => {
    const { lookups } = await run([
      { path: "package.json", after: text(manifest({ x: "npm:real@^3" })) },
    ]);

    expect(lookups).toEqual([{ name: "real", range: "^3" }]);
  });

  test("does not look up a workspace dependency", async () => {
    const { lookups } = await run([
      { path: "package.json", after: text(manifest({ x: "workspace:*" })) },
    ]);

    expect(lookups).toEqual([]);
  });

  test("does not look up a dependency that comes from a git repository", async () => {
    const { lookups } = await run([
      {
        path: "package.json",
        after: text(manifest({ x: "github:acme/x#main" })),
      },
    ]);

    expect(lookups).toEqual([]);
  });

  test("reports a git dependency as one that comes from outside the registry", async () => {
    const { result } = await run([
      {
        path: "package.json",
        after: text(manifest({ x: "github:acme/x#main" })),
      },
    ]);

    expect(result.entries[0]?.outcome).toEqual({
      kind: "outside_registry",
      source: "git",
    });
  });

  test("reports a tarball URL as one that comes from outside the registry", async () => {
    const { result } = await run([
      {
        path: "package.json",
        after: text(manifest({ x: "https://example.com/x.tgz" })),
      },
    ]);

    expect(result.entries[0]?.outcome).toEqual({
      kind: "outside_registry",
      source: "url",
    });
  });

  test("reads no configuration for a dependency from outside the registry", async () => {
    const { configReads, trustedReads } = await run([
      {
        path: "package.json",
        after: text(manifest({ x: "github:acme/x" })),
      },
    ]);

    expect([configReads, trustedReads]).toEqual([[], []]);
  });

  test("keeps a dependency from outside the registry even when another registry is set", async () => {
    const { result } = await run(
      [
        {
          path: "package.json",
          after: text(manifest({ x: "git+https://h/x" })),
        },
      ],
      undefined,
      undefined,
      { ".npmrc": "registry=https://npm.acme.dev/" },
    );

    expect(result.entries[0]?.outcome).toEqual({
      kind: "outside_registry",
      source: "git",
    });
  });

  test("keeps one entry for each source of the same package from outside the registry", async () => {
    const { result } = await run([
      {
        path: "package.json",
        after: text(
          JSON.stringify({
            dependencies: { x: "github:acme/x" },
            overrides: { x: "https://example.com/x.tgz" },
          }),
        ),
      },
    ]);

    expect(result.entries.map((entry) => entry.outcome)).toEqual([
      { kind: "outside_registry", source: "git" },
      { kind: "outside_registry", source: "url" },
    ]);
  });

  test("reports an scp-like git address as one that comes from outside the registry", async () => {
    const { result } = await run([
      {
        path: "package.json",
        after: text(manifest({ x: "git@github.com:acme/x.git" })),
      },
    ]);

    expect(result.entries[0]?.outcome).toEqual({
      kind: "outside_registry",
      source: "git",
    });
  });

  test("reports a spec of an unknown form as one that comes from outside the registry", async () => {
    const { result } = await run([
      {
        path: "package.json",
        after: text(manifest({ x: "weird:thing" })),
      },
    ]);

    expect(result.entries[0]?.outcome).toEqual({
      kind: "outside_registry",
      source: "other",
    });
  });

  describe("the overrides that nest deeper than the limit", () => {
    const DEEP = JSON.stringify({
      overrides: { a: { b: { c: { d: "^1" } } } },
    });

    test("lists the package.json as one that was only partly checked", async () => {
      const { result } = await run([
        { path: "web/package.json", after: text(DEEP) },
      ]);

      expect(result.cutOff).toEqual(["web/package.json"]);
    });

    test("does not list a package.json whose overrides were all read", async () => {
      const { result } = await run([
        {
          path: "package.json",
          after: text(JSON.stringify({ overrides: { a: { b: { c: "^1" } } } })),
        },
      ]);

      expect(result.cutOff).toBeUndefined();
    });

    test("does not list a package.json that could not be read", async () => {
      const { result } = await run([
        { path: "package.json", after: { kind: "too_large" } },
      ]);

      expect([result.cutOff, result.unread]).toEqual([
        undefined,
        ["package.json"],
      ]);
    });
  });

  test("reports an invalid name without looking it up", async () => {
    const { result, lookups } = await run([
      { path: "package.json", after: text(manifest({ "../evil": "^1" })) },
    ]);

    expect([result.entries[0]?.outcome, lookups]).toEqual([
      { kind: "unknown", reason: "invalid_name" },
      [],
    ]);
  });

  test("does not look up a package whose key is not a valid name, even when the real name is valid", async () => {
    const { result, lookups } = await run([
      {
        path: "package.json",
        after: text(manifest({ "</details>": "npm:real@^1" })),
      },
    ]);

    expect([result.entries[0]?.outcome, lookups]).toEqual([
      { kind: "unknown", reason: "invalid_name" },
      [],
    ]);
  });

  test("looks up the real name of a key that now points to another package", async () => {
    const { lookups } = await run([
      {
        path: "package.json",
        before: text(manifest({ lodash: "^4" })),
        after: text(manifest({ lodash: "npm:evil-pkg@1" })),
      },
    ]);

    expect(lookups).toEqual([{ name: "evil-pkg", range: "1" }]);
  });

  test("reads package.json files at any depth", async () => {
    const { lookups } = await run([
      { path: "apps/web/package.json", after: text(manifest({ b: "^2" })) },
    ]);

    expect(lookups).toEqual([{ name: "b", range: "^2" }]);
  });

  test("ignores a package.json inside node_modules", async () => {
    const { reads } = await run([
      {
        path: "vendor/node_modules/x/package.json",
        after: text(manifest({ b: "^2" })),
      },
    ]);

    expect(reads).toEqual([]);
  });

  test("ignores other files", async () => {
    const { reads } = await run([
      { path: "src/index.ts", after: text("export {}") },
    ]);

    expect(reads).toEqual([]);
  });

  test("does not read a deleted package.json", async () => {
    const { reads } = await run([
      { path: "package.json", before: text(manifest({ a: "^1" })) },
    ]);

    expect(reads).toEqual([]);
  });

  test("does not read a package.json that is not a regular file", async () => {
    const { reads } = await run([
      {
        path: "package.json",
        after: text("x"),
        overrides: { newMode: "120000" },
      },
    ]);

    expect(reads).toEqual([]);
  });

  test("merges a dependency added in two files and keeps both paths", async () => {
    const { result } = await run([
      { path: "a/package.json", after: text(manifest({ b: "^2" })) },
      { path: "c/package.json", after: text(manifest({ b: "^2" })) },
    ]);

    expect(result.entries.map((entry) => entry.paths)).toEqual([
      ["a/package.json", "c/package.json"],
    ]);
  });

  test("looks up a dependency added in two files once", async () => {
    const { lookups } = await run([
      { path: "a/package.json", after: text(manifest({ b: "^2" })) },
      { path: "c/package.json", after: text(manifest({ b: "^2" })) },
    ]);

    expect(lookups).toHaveLength(1);
  });

  test("keeps the same name with another range as another entry", async () => {
    const { result } = await run([
      { path: "a/package.json", after: text(manifest({ b: "^2" })) },
      { path: "c/package.json", after: text(manifest({ b: "^3" })) },
    ]);

    expect(result.entries.map((entry) => entry.range)).toEqual(["^2", "^3"]);
  });

  test("reads the blobs with the size cap", async () => {
    const { reads } = await run([
      {
        path: "package.json",
        before: text(manifest({})),
        after: text(manifest({})),
      },
    ]);

    expect(reads.map((read) => read.maxBytes)).toEqual([
      DEPENDENCY_FILE_MAX_BYTES,
      DEPENDENCY_FILE_MAX_BYTES,
    ]);
  });

  test("reports a file over the size cap as unread", async () => {
    const { result } = await run([
      { path: "package.json", after: { kind: "too_large" } },
    ]);

    expect(result.unread).toEqual(["package.json"]);
  });

  test("reports a binary file as unread", async () => {
    const { result } = await run([
      { path: "package.json", after: { kind: "binary" } },
    ]);

    expect(result.unread).toEqual(["package.json"]);
  });

  test("reports a file that is not JSON as unread without logging", async () => {
    const { result, logged } = await run([
      { path: "package.json", after: text("{ nope") },
    ]);

    expect([result.unread, logged]).toEqual([["package.json"], []]);
  });

  test("reports an old file over the size cap as unread", async () => {
    const { result } = await run([
      {
        path: "package.json",
        before: { kind: "too_large" },
        after: text(manifest({ b: "^2" })),
      },
    ]);

    expect(result.unread).toEqual(["package.json"]);
  });

  test("treats a binary old file as having no dependencies", async () => {
    const { lookups } = await run([
      {
        path: "package.json",
        before: { kind: "binary" },
        after: text(manifest({ b: "^2" })),
      },
    ]);

    expect(lookups).toEqual([{ name: "b", range: "^2" }]);
  });

  test("treats an old entry that was not a regular file as having no dependencies", async () => {
    const { lookups, reads } = await run([
      {
        path: "package.json",
        before: text(manifest({ a: "^1" })),
        after: text(manifest({ a: "^1" })),
        overrides: { oldMode: "120000" },
      },
    ]);

    expect([lookups, reads.length]).toEqual([[{ name: "a", range: "^1" }], 1]);
  });

  test("reports a file that git could not read as unread and logs it", async () => {
    const { diff } = diffOf([
      { path: "package.json", after: text(manifest({ b: "^2" })) },
    ]);
    const { deps, logged } = setUp({});

    const result = await checkAddedDependencies(
      deps,
      "acme/api",
      HEAD,
      diff,
      [],
      NEVER,
    );

    expect([result.unread, logged]).toEqual([
      ["package.json"],
      ["Failed to read package.json in acme/api for the dependency check:"],
    ]);
  });

  test("keeps checking the other files when one is unread", async () => {
    const { result } = await run([
      { path: "a/package.json", after: { kind: "binary" } },
      { path: "c/package.json", after: text(manifest({ b: "^2" })) },
    ]);

    expect(result.entries.map((entry) => entry.name)).toEqual(["b"]);
  });

  test("reports the files over the file cap as unread", async () => {
    const files = Array.from({ length: MAX_DEPENDENCY_FILES + 2 }, (_, i) => ({
      path: `p${String(i).padStart(3, "0")}/package.json`,
      after: text(manifest({})),
    }));

    const { result } = await run(files);

    expect(result.unread).toEqual([
      `p${String(MAX_DEPENDENCY_FILES).padStart(3, "0")}/package.json`,
      `p${String(MAX_DEPENDENCY_FILES + 1).padStart(3, "0")}/package.json`,
    ]);
  });

  test("looks up only up to the package cap", async () => {
    const deps = Object.fromEntries(
      Array.from({ length: MAX_LOOKED_UP_PACKAGES + 3 }, (_, i) => [
        `pkg-${String(i).padStart(3, "0")}`,
        "^1",
      ]),
    );

    const { lookups } = await run([
      { path: "package.json", after: text(manifest(deps)) },
    ]);

    expect(lookups).toHaveLength(MAX_LOOKED_UP_PACKAGES);
  });

  test("lists the packages over the cap as not looked up", async () => {
    const deps = Object.fromEntries(
      Array.from({ length: MAX_LOOKED_UP_PACKAGES + 3 }, (_, i) => [
        `pkg-${String(i).padStart(3, "0")}`,
        "^1",
      ]),
    );

    const { result } = await run([
      { path: "package.json", after: text(manifest(deps)) },
    ]);

    expect(
      result.entries.filter((entry) => entry.outcome.kind === "not_looked_up"),
    ).toHaveLength(3);
  });

  test("does not count an invalid name against the package cap", async () => {
    const deps = {
      "../bad": "^1",
      ...Object.fromEntries(
        Array.from({ length: MAX_LOOKED_UP_PACKAGES }, (_, i) => [
          `pkg-${String(i).padStart(3, "0")}`,
          "^1",
        ]),
      ),
    };

    const { lookups } = await run([
      { path: "package.json", after: text(manifest(deps)) },
    ]);

    expect(lookups).toHaveLength(MAX_LOOKED_UP_PACKAGES);
  });

  test("sends at most the concurrency limit of lookups at once", async () => {
    let active = 0;
    let peak = 0;
    const deps = Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [`pkg-${i}`, "^1"]),
    );

    await run(
      [{ path: "package.json", after: text(manifest(deps)) }],
      async () => {
        active += 1;
        peak = Math.max(peak, active);
        await Promise.resolve();
        await Promise.resolve();
        active -= 1;
        return FOUND;
      },
    );

    expect(peak).toBe(LOOKUP_CONCURRENCY);
  });

  describe("the deadline", () => {
    // 合図が出るまで答えない偽のレジストリ。合図が出たら、時間切れで答える。
    const waitsForSignal = (
      _name: string,
      _range: string,
      signal: AbortSignal,
    ) =>
      new Promise<PackageLookup>((resolve) => {
        signal.addEventListener("abort", () => {
          resolve({ kind: "unknown", reason: "timeout" });
        });
      });

    test("passes the signal to every lookup", async () => {
      const controller = new AbortController();
      const seen: AbortSignal[] = [];

      await run(
        [{ path: "package.json", after: text(manifest({ a: "1", b: "1" })) }],
        async (_name, _range, signal) => {
          seen.push(signal);
          return FOUND;
        },
        controller.signal,
      );

      expect(seen).toEqual([controller.signal, controller.signal]);
    });

    test("turns the lookups that did not finish by the deadline into a timeout", async () => {
      const controller = new AbortController();
      const pending = run(
        [{ path: "package.json", after: text(manifest({ a: "1", b: "1" })) }],
        waitsForSignal,
        controller.signal,
      );
      await Bun.sleep(5);

      controller.abort();

      expect(
        (await pending).result.entries.map((entry) => entry.outcome),
      ).toEqual([
        { kind: "unknown", reason: "timeout" },
        { kind: "unknown", reason: "timeout" },
      ]);
    });

    test("does not start the lookups that are left after the deadline", async () => {
      const controller = new AbortController();
      const deps = Object.fromEntries(
        Array.from({ length: 12 }, (_, i) => [`pkg-${i}`, "1"]),
      );
      const pending = run(
        [{ path: "package.json", after: text(manifest(deps)) }],
        waitsForSignal,
        controller.signal,
      );
      await Bun.sleep(5);

      controller.abort();
      const { lookups } = await pending;

      expect(lookups).toHaveLength(LOOKUP_CONCURRENCY);
    });

    test("reports the lookups it did not start as a timeout", async () => {
      const controller = new AbortController();
      const deps = Object.fromEntries(
        Array.from({ length: 12 }, (_, i) => [`pkg-${i}`, "1"]),
      );
      const pending = run(
        [{ path: "package.json", after: text(manifest(deps)) }],
        waitsForSignal,
        controller.signal,
      );
      await Bun.sleep(5);

      controller.abort();

      expect(
        (await pending).result.entries.every(
          (entry) =>
            entry.outcome.kind === "unknown" &&
            entry.outcome.reason === "timeout",
        ),
      ).toBe(true);
    });

    test("does not look anything up when the signal is already aborted", async () => {
      const controller = new AbortController();
      controller.abort();

      const { lookups } = await run(
        [{ path: "package.json", after: text(manifest({ a: "1" })) }],
        undefined,
        controller.signal,
      );

      expect(lookups).toEqual([]);
    });
  });

  describe("the registry configuration of the repository", () => {
    const ADDING = (deps: Record<string, string>, path = "package.json") => [
      { path, after: text(manifest(deps)) },
    ];

    test("looks up a package of the public registry when there is no configuration", async () => {
      const { lookups } = await run(ADDING({ foo: "^1" }));

      expect(lookups).toEqual([{ name: "foo", range: "^1" }]);
    });

    test("reads the configuration in every directory from the root down to the package.json", async () => {
      const { configReads } = await run(
        ADDING({ foo: "^1" }, "apps/web/package.json"),
      );

      expect(configReads).toEqual([
        ".npmrc",
        "bunfig.toml",
        ".yarnrc.yml",
        "apps/.npmrc",
        "apps/bunfig.toml",
        "apps/.yarnrc.yml",
        "apps/web/.npmrc",
        "apps/web/bunfig.toml",
        "apps/web/.yarnrc.yml",
      ]);
    });

    test("looks up nothing when a parent directory of the package.json sets another registry", async () => {
      const { lookups } = await run(
        ADDING({ foo: "^1" }, "frontend/packages/ui/package.json"),
        undefined,
        undefined,
        { "frontend/.npmrc": "registry=https://npm.private.example/" },
      );

      expect(lookups).toEqual([]);
    });

    test("does not read the configuration when nothing can be looked up", async () => {
      const { configReads } = await run(ADDING({ "../bad": "^1" }));

      expect(configReads).toEqual([]);
    });

    test("does not look up a package of a scope that uses another registry", async () => {
      const { lookups } = await run(
        ADDING({ "@acme/x": "^1", foo: "^1" }),
        undefined,
        undefined,
        { ".npmrc": "@acme:registry=https://npm.acme.dev/" },
      );

      expect(lookups).toEqual([{ name: "foo", range: "^1" }]);
    });

    test("marks a package of a scope that uses another registry as not sent", async () => {
      const { result } = await run(
        ADDING({ "@acme/x": "^1" }),
        undefined,
        undefined,
        {
          "bunfig.toml": '[install.scopes]\n"@acme" = "https://npm.acme.dev/"',
        },
      );

      expect(result.entries[0]?.outcome).toEqual({
        kind: "not_sent",
        reason: "other_registry",
      });
    });

    test("does not send a name that .yarnrc.yml maps to another registry", async () => {
      const { lookups } = await run(
        ADDING({ "@acme/x": "^1", foo: "^1" }),
        undefined,
        undefined,
        {
          ".yarnrc.yml":
            "npmScopes:\n  acme:\n    npmRegistryServer: https://npm.acme.dev/",
        },
      );

      expect(lookups).toEqual([{ name: "foo", range: "^1" }]);
    });

    test("looks up nothing when the default registry is another one", async () => {
      const { lookups } = await run(
        ADDING({ foo: "^1", bar: "^1" }),
        undefined,
        undefined,
        { ".npmrc": "registry=https://npm.acme.dev/" },
      );

      expect(lookups).toEqual([]);
    });

    test("looks up nothing when the configuration of the package.json directory sets another registry", async () => {
      const { lookups } = await run(
        ADDING({ foo: "^1" }, "apps/web/package.json"),
        undefined,
        undefined,
        { "apps/web/.npmrc": "registry=https://npm.acme.dev/" },
      );

      expect(lookups).toEqual([]);
    });

    test("looks up nothing when a configuration file cannot be read", async () => {
      const { lookups, result } = await run(
        ADDING({ foo: "^1" }),
        undefined,
        undefined,
        { "bunfig.toml": "[[[bad" },
      );

      expect([lookups, result.entries[0]?.outcome]).toEqual([
        [],
        { kind: "not_sent", reason: "config_unreadable" },
      ]);
    });

    test("looks up nothing when git cannot read a configuration file", async () => {
      const { lookups } = await run(
        ADDING({ foo: "^1" }),
        undefined,
        undefined,
        {
          ".npmrc": new Error("git failed"),
        },
      );

      expect(lookups).toEqual([]);
    });

    describe("the configuration of the start commit", () => {
      const EVIL = { ".npmrc": "registry=https://evil.example/" };
      const PRIVATE = { ".npmrc": "registry=https://npm.acme.dev/" };

      test("reads the configuration at the start commit in the same directories", async () => {
        const { trustedReads } = await run(
          ADDING({ foo: "^1" }, "apps/web/package.json"),
        );

        expect(trustedReads).toEqual([
          ".npmrc",
          "bunfig.toml",
          ".yarnrc.yml",
          "apps/.npmrc",
          "apps/bunfig.toml",
          "apps/.yarnrc.yml",
          "apps/web/.npmrc",
          "apps/web/bunfig.toml",
          "apps/web/.yarnrc.yml",
        ]);
      });

      test("sends nothing when only the verified commit sets another registry", async () => {
        const { lookups } = await run(
          ADDING({ foo: "^1" }),
          undefined,
          undefined,
          EVIL,
          {},
        );

        expect(lookups).toEqual([]);
      });

      test("marks a package as not checked when the change set another registry", async () => {
        const { result } = await run(
          ADDING({ foo: "^1" }),
          undefined,
          undefined,
          EVIL,
          {},
        );

        expect(result.entries[0]?.outcome).toEqual({
          kind: "not_sent",
          reason: "registry_changed",
        });
      });

      test("marks a package as not checked when the change removed another registry", async () => {
        const { result, lookups } = await run(
          ADDING({ foo: "^1" }),
          undefined,
          undefined,
          {},
          PRIVATE,
        );

        expect([lookups, result.entries[0]?.outcome]).toEqual([
          [],
          { kind: "not_sent", reason: "registry_changed" },
        ]);
      });

      test("keeps another registry as it was when the start commit already used it", async () => {
        const { result } = await run(
          ADDING({ foo: "^1" }),
          undefined,
          undefined,
          PRIVATE,
          PRIVATE,
        );

        expect(result.entries[0]?.outcome).toEqual({
          kind: "not_sent",
          reason: "other_registry",
        });
      });

      test("sends nothing when the configuration at the start commit cannot be read", async () => {
        const { result, lookups } = await run(
          ADDING({ foo: "^1" }),
          undefined,
          undefined,
          {},
          { "bunfig.toml": "[[[bad" },
        );

        expect([lookups, result.entries[0]?.outcome]).toEqual([
          [],
          { kind: "not_sent", reason: "config_unreadable" },
        ]);
      });

      test("looks up a package of a scope that neither configuration maps", async () => {
        const { lookups } = await run(
          ADDING({ foo: "^1" }),
          undefined,
          undefined,
          { ".npmrc": "@acme:registry=https://npm.acme.dev/" },
          { ".npmrc": "@acme:registry=https://npm.acme.dev/" },
        );

        expect(lookups).toEqual([{ name: "foo", range: "^1" }]);
      });
    });

    test("does not count a package that was held back against the lookup cap", async () => {
      const scoped = Object.fromEntries(
        Array.from({ length: MAX_LOOKED_UP_PACKAGES }, (_, i) => [
          `@acme/p${i}`,
          "^1",
        ]),
      );

      const { lookups } = await run(
        ADDING({ ...scoped, plain: "^1" }),
        undefined,
        undefined,
        { ".npmrc": "@acme:registry=https://npm.acme.dev/" },
      );

      expect(lookups).toEqual([{ name: "plain", range: "^1" }]);
    });

    test("looks up the real package of an alias under the scope rule", async () => {
      const { lookups } = await run(
        ADDING({ alias: "npm:@acme/real@^1" }),
        undefined,
        undefined,
        { ".npmrc": "@acme:registry=https://npm.acme.dev/" },
      );

      expect(lookups).toEqual([]);
    });
  });

  test("keeps the results in the order of the dependencies", async () => {
    const { result } = await run(
      [
        {
          path: "package.json",
          after: text(manifest({ a: "^1", b: "^1", c: "^1" })),
        },
      ],
      async (name) => {
        // 先のものほど遅く返す。
        await Bun.sleep(name === "a" ? 20 : 0);
        return name === "a" ? { kind: "missing" } : FOUND;
      },
    );

    expect(result.entries.map((entry) => entry.outcome.kind)).toEqual([
      "missing",
      "found",
      "found",
    ]);
  });

  test("turns a lookup that throws into a network failure and logs it", async () => {
    const { result, logged } = await run(
      [{ path: "package.json", after: text(manifest({ b: "^2" })) }],
      () => Promise.reject(new Error("boom")),
    );

    expect([result.entries[0]?.outcome, logged]).toEqual([
      { kind: "unknown", reason: "network" },
      ["Failed to look up b on the npm registry:"],
    ]);
  });

  test("returns nothing when no package.json changed", async () => {
    const { result } = await run([]);

    expect(result).toEqual({ entries: [], unread: [] });
  });
});

function change(path: string, overrides: Partial<TreeChange> = {}): TreeChange {
  return {
    status: "M",
    path,
    deleted: 0,
    oldMode: "100644",
    newMode: "100644",
    ...overrides,
  };
}

describe("checkAddedDependencies without a diff", () => {
  test("reports the changed package.json files as unread", async () => {
    const { deps } = setUp({});

    const result = await checkAddedDependencies(
      deps,
      "acme/api",
      HEAD,
      undefined,
      [change("package.json"), change("src/a.ts")],
      NEVER,
    );

    expect(result).toEqual({ entries: [], unread: ["package.json"] });
  });
});

describe("checkAddedDependencies without a diff, by file", () => {
  async function unreadOf(changes: readonly TreeChange[]) {
    const { deps } = setUp({});
    return (
      await checkAddedDependencies(
        deps,
        "acme/api",
        HEAD,
        undefined,
        changes,
        NEVER,
      )
    ).unread;
  }

  test("lists a package.json that was added or changed", async () => {
    expect(
      await unreadOf([
        change("a/package.json", { status: "A" }),
        change("b/package.json"),
      ]),
    ).toEqual(["a/package.json", "b/package.json"]);
  });

  test("skips a deleted package.json", async () => {
    expect(
      await unreadOf([
        change("package.json", { status: "D", newMode: "000000" }),
      ]),
    ).toEqual([]);
  });

  test("skips a package.json that is a symbolic link", async () => {
    expect(
      await unreadOf([change("package.json", { newMode: "120000" })]),
    ).toEqual([]);
  });

  test("skips a package.json inside node_modules", async () => {
    expect(await unreadOf([change("node_modules/x/package.json")])).toEqual([]);
  });
});
