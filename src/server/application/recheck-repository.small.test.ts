import { describe, expect, test } from "bun:test";

import type { RepositoryCheckOutcome } from "@/server/application/check-repository";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import { createRecheckRepository } from "@/server/application/recheck-repository";
import { createRepositoryConfigs } from "@/server/application/repository-configs";
import type { ConfigCheckOutcome } from "@/server/application/repository-configs";
import type { Product } from "@/server/domain/product";

const NOW = new Date("2026-12-07T09:00:00.000Z");
const WEB = { id: "r1", fullName: "acme/web", githubId: "R_1" };
const PRODUCT: Product = {
  id: "product-1",
  name: "ストア",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [WEB],
  extension: null,
  issueLabelPrefix: null,
  workItemCount: 0,
};
const ALLOWED: RepositoryCheckOutcome = {
  kind: "allowed",
  fullName: "acme/web",
  githubId: "R_1",
};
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

function setUp(options: {
  readonly checked?: RepositoryCheckOutcome;
  readonly outcome?: ConfigCheckOutcome;
}) {
  const calls: string[] = [];
  const checkOptions: unknown[] = [];
  const recheck = createRecheckRepository({
    products: { findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined) },
    checkRepository: async (productId, fullName, checkedWith) => {
      calls.push(`check ${productId} ${fullName}`);
      checkOptions.push(checkedWith);
      return options.checked ?? ALLOWED;
    },
    configs: {
      beginRound: () => ({
        check: async (name, { throttle }) => {
          calls.push(`read ${name} ${throttle}`);
          return (
            options.outcome ?? {
              kind: "checked",
              sha: "a".repeat(40),
              read: PRESENT,
            }
          );
        },
      }),
    },
    blocks: {
      clearAccess: (name) => {
        calls.push(`clear access ${name}`);
      },
      clearConfig: (name) => {
        calls.push(`clear config ${name}`);
      },
    },
    gitTurn: (task) => {
      calls.push("turn");
      return task();
    },
    onMayStart: () => {
      calls.push("start");
    },
  });
  return { recheck, calls, checkOptions };
}

describe("createRecheckRepository", () => {
  test("asks GitHub without using the remembered answer", async () => {
    const { recheck, checkOptions } = setUp({});

    await recheck("product-1", "r1");

    expect(checkOptions).toEqual([{ reuse: false }]);
  });

  test("clears the marks and reads the config again once the repository may be used", async () => {
    const { recheck, calls } = setUp({});

    expect(await recheck("product-1", "r1")).toEqual({ ok: true });
    expect(calls).toEqual([
      "check product-1 acme/web",
      "clear access acme/web",
      "turn",
      "read acme/web false",
      "clear config acme/web",
      "start",
    ]);
  });

  test("looks for marks under the old name too after a rename", async () => {
    const { recheck, calls } = setUp({
      checked: { kind: "allowed", fullName: "acme/shop", githubId: "R_1" },
    });

    await recheck("product-1", "r1");

    expect(calls).toEqual([
      "check product-1 acme/web",
      "clear access acme/web",
      "clear access acme/shop",
      "turn",
      "read acme/shop false",
      "clear config acme/shop",
      "start",
    ]);
  });

  test.each([
    ["missing", { kind: "missing" }],
    ["invalid", { kind: "invalid", issues: { items: [], omitted: 0 } }],
  ] as const)(
    "keeps the config marks when the config file is %s",
    async (_case, read) => {
      const { recheck, calls } = setUp({
        outcome: { kind: "checked", sha: "a".repeat(40), read },
      });

      await recheck("product-1", "r1");

      expect(calls).not.toContain("clear config acme/web");
    },
  );

  test("keeps the config marks when the config file could not be fetched", async () => {
    const { recheck, calls } = setUp({ outcome: { kind: "unsynced" } });

    await recheck("product-1", "r1");

    expect(calls).not.toContain("clear config acme/web");
  });

  test("answers ok and asks for a start check when the repository may not be used", async () => {
    const { recheck, calls } = setUp({
      checked: { kind: "denied", reason: "no_push" },
    });

    expect(await recheck("product-1", "r1")).toEqual({ ok: true });
    expect(calls).toEqual(["check product-1 acme/web", "start"]);
  });

  test("changes nothing when gh cannot answer", async () => {
    const { recheck, calls } = setUp({
      checked: { kind: "failed", failure: "gh_unauthenticated" },
    });

    expect(await recheck("product-1", "r1")).toEqual({
      ok: false,
      reason: "unavailable",
      failure: "gh_unauthenticated",
    });
    expect(calls).toEqual(["check product-1 acme/web"]);
  });

  test("answers not_found for an unknown repository row", async () => {
    const { recheck } = setUp({});

    expect(await recheck("product-1", "unknown")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("answers not_found for an unknown product", async () => {
    const { recheck } = setUp({});

    expect(await recheck("unknown", "r1")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});

describe("createRecheckRepository with the real config memory", () => {
  const INVALID: RepoConfigRead = {
    kind: "invalid",
    issues: { items: [{ kind: "json" }], omitted: 0 },
  };

  // 取り込みの答えを選べる、設定のファイルの記憶。最初に壊れているファイルを読んでおく。
  async function readFirst(
    sync: () => Promise<
      | { ok: true; sha: string; defaultBranch: string }
      | { ok: false; detail: string }
    >,
  ) {
    const configs = createRepositoryConfigs({
      git: { sync, readFile: async () => "{}" },
      parseRepoConfig: () => INVALID,
      clock: { now: () => NOW },
      onError: () => undefined,
    });
    await configs.beginRound().check("acme/web", { throttle: false });
    return configs;
  }

  const OK_SYNC = async () =>
    ({ ok: true, sha: "a".repeat(40), defaultBranch: "main" }) as const;

  function recheckWith(
    configs: Awaited<ReturnType<typeof readFirst>>,
    gitTurn: <T>(task: () => Promise<T>) => Promise<T>,
  ) {
    return createRecheckRepository({
      products: { findById: () => PRODUCT },
      checkRepository: async () => ALLOWED,
      configs,
      blocks: { clearAccess: () => undefined, clearConfig: () => undefined },
      gitTurn,
      onMayStart: () => undefined,
    });
  }

  test("keeps the remembered config while it waits for the git lock", async () => {
    const configs = await readFirst(OK_SYNC);
    const release = Promise.withResolvers<void>();
    const recheck = recheckWith(configs, async (task) => {
      await release.promise;
      return task();
    });

    const done = recheck("product-1", "r1");
    await Promise.resolve();
    const during = configs.last("acme/web")?.read.kind;
    release.resolve();
    await done;

    expect(during).toBe("invalid");
  });

  test("keeps the remembered config when the repository cannot be fetched", async () => {
    let fail = false;
    const configs = await readFirst(async () =>
      fail ? { ok: false, detail: "offline" } : OK_SYNC(),
    );
    fail = true;

    await recheckWith(configs, (task) => task())("product-1", "r1");

    expect(configs.last("acme/web")?.read.kind).toBe("invalid");
  });
});
