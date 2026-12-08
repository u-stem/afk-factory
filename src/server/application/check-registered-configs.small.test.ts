import { describe, expect, test } from "bun:test";

import { createCheckRegisteredConfigs } from "@/server/application/check-registered-configs";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import type { ConfigRound } from "@/server/application/repository-configs";
import type { StoredRepository } from "@/server/domain/repository-identity";

function row(id: string, fullName: string): StoredRepository {
  return { id, productId: "product-a", fullName, githubId: null };
}

const WEB = row("repository-web", "acme/web");
const API = row("repository-api", "acme/api");

const PRESENT: RepoConfigRead = {
  kind: "present",
  config: {
    setup: [],
    checks: [{ name: "test", run: "bun test" }],
    prTemplate: null,
    protectedPaths: [],
    workflowChanges: "hold",
  },
};

// 確かめた名前と、取り込みの間隔を守るかを記録する回。
function setUp(options: {
  readonly registered: readonly StoredRepository[];
  /** 最後に読んだ結果。鍵はリポジトリの名前。省いたリポジトリは、まだ読んでいない。 */
  readonly reads?: Readonly<Record<string, RepoConfigRead>>;
}) {
  const checked: (readonly [string, boolean])[] = [];
  const round: ConfigRound = {
    check: async (repository, { throttle }) => {
      checked.push([repository, throttle]);
      return { kind: "throttled" };
    },
  };
  const check = createCheckRegisteredConfigs({
    products: { listRegisteredRepositories: () => options.registered },
    configs: {
      last: (repository) => {
        const read = options.reads?.[repository];
        return read === undefined ? undefined : { sha: "a".repeat(40), read };
      },
    },
  });
  return { check: () => check(round), checked };
}

describe("createCheckRegisteredConfigs", () => {
  test("checks every registered repository in order, within the re-check interval", async () => {
    const { check, checked } = setUp({ registered: [WEB, API] });

    await check();

    expect(checked).toEqual([
      ["acme/web", true],
      ["acme/api", true],
    ]);
  });

  test.each<[string, RepoConfigRead]>([
    ["missing", { kind: "missing" }],
    ["invalid", { kind: "invalid", issues: { items: [], omitted: 0 } }],
  ])(
    "checks a repository whose config file was last read as %s",
    async (_case, read) => {
      const { check, checked } = setUp({
        registered: [WEB],
        reads: { "acme/web": read },
      });

      await check();

      expect(checked).toEqual([["acme/web", true]]);
    },
  );

  test("leaves a repository whose config file is present until a work item starts", async () => {
    const { check, checked } = setUp({
      registered: [WEB, API],
      reads: { "acme/web": PRESENT },
    });

    await check();

    expect(checked).toEqual([["acme/api", true]]);
  });

  test("same repository registered twice is checked once", async () => {
    const { check, checked } = setUp({
      registered: [WEB, { ...WEB, id: "repository-web-2", productId: "b" }],
    });

    await check();

    expect(checked).toEqual([["acme/web", true]]);
  });

  test("checks a renamed alias of the same repository once", async () => {
    const { check, checked } = setUp({
      registered: [
        { ...WEB, githubId: "R_1" },
        { ...WEB, id: "repository-old", fullName: "acme/old", githubId: "R_1" },
      ],
    });

    await check();

    expect(checked).toEqual([["acme/web", true]]);
  });

  test("checks nothing without registered repositories", async () => {
    const { check, checked } = setUp({ registered: [] });

    await check();

    expect(checked).toEqual([]);
  });
});
