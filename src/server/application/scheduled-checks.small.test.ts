import { describe, expect, test } from "bun:test";

import type { RepositoryCheckOutcome } from "@/server/application/check-repository";
import { createListAllScheduledChecks } from "@/server/application/list-all-scheduled-checks";
import {
  createListScheduledChecks,
  type ListedScheduledCheck,
} from "@/server/application/list-scheduled-checks";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import type { ScheduledCheckWrite } from "@/server/application/ports/scheduled-check-store";
import { createRefreshConfig } from "@/server/application/refresh-config";
import { createRefreshScheduledChecks } from "@/server/application/refresh-scheduled-checks";
import type { ConfigCheckOutcome } from "@/server/application/repository-configs";
import { createSaveScheduledCheck } from "@/server/application/save-scheduled-check";
import type { RepositoryCheck } from "@/server/domain/github-cache";
import type { Product } from "@/server/domain/product";
import type { ScheduledCheckSetting } from "@/server/domain/scheduled-check";
import type {
  ScheduledCheckProgress,
  ScheduledCheckResult,
} from "@/server/domain/scheduled-check-round";

// 一覧、読み直し、保存のユースケースは、同じ設定のファイルの読み方を分け合うので、まとめて確かめる。

// 2026-12-23 は水曜。
const NOW = new Date("2026-12-23T09:00:00.000Z");
const PRODUCT: Product = {
  id: "product-1",
  name: "ストア",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [
    { id: "r1", fullName: "acme/web", githubId: "R_1" },
    { id: "r2", fullName: "acme/api", githubId: "R_2" },
  ],
  extension: null,
  workItemCount: 0,
};
const products = {
  findById: (id: string) => (id === PRODUCT.id ? PRODUCT : undefined),
};
const SETTING: ScheduledCheckSetting = {
  id: "check-1",
  repositoryId: "r1",
  name: "audit",
  enabled: true,
  approvedCommand: "bun audit",
  schedule: { cadence: "daily", minuteOfDay: 540 },
  passGhLogin: false,
};
const LAST = { finishedAt: NOW, outcome: "passed", reason: null } as const;
const PROGRESS: ScheduledCheckProgress = {
  nextDueAt: NOW,
  activity: null,
  last: LAST,
  block: null,
};
const AUDIT = { name: "audit", run: "bun audit", prompt: "Fix it" };

function present(
  scheduledChecks: readonly (typeof AUDIT)[] | undefined,
): RepoConfigRead {
  return {
    kind: "present",
    config: {
      setup: [],
      checks: [{ name: "test", run: "bun test" }],
      prTemplate: null,
      protectedPaths: [],
      workflowChanges: "hold",
      ...(scheduledChecks === undefined ? {} : { scheduledChecks }),
    },
  };
}

function checkedAs(read: RepoConfigRead): ConfigCheckOutcome {
  return { kind: "checked", sha: "a".repeat(40), read };
}

describe("createListAllScheduledChecks", () => {
  const row = (id: string): ListedScheduledCheck => ({
    state: "unset",
    name: "audit",
    registration: AUDIT,
    setting: null,
    repository: { id, fullName: "acme/web" },
    progress: null,
    results: [],
  });

  test("puts the rows of every product in the order of the products, with the product", () => {
    // 並べる間に消えたプロダクトは、行を持たない。
    const rows: Record<string, readonly ListedScheduledCheck[]> = {
      p1: [row("r1"), row("r2")],
      p2: [row("r3")],
    };
    const listAll = createListAllScheduledChecks({
      products: {
        list: () =>
          ["p1", "gone", "p2"].map((id) => ({
            id,
            name: `name of ${id}`,
            repositories: [],
          })),
      },
      list: (productId) => rows[productId],
    });

    expect(listAll()).toEqual([
      { ...row("r1"), product: { id: "p1", name: "name of p1" } },
      { ...row("r2"), product: { id: "p1", name: "name of p1" } },
      { ...row("r3"), product: { id: "p2", name: "name of p2" } },
    ]);
  });
});

describe("createListScheduledChecks", () => {
  function listWith(options: {
    readonly read?: RepoConfigRead | undefined;
    readonly check?: RepositoryCheck["result"];
    readonly syncFailed?: boolean;
    readonly progress?: ReadonlyMap<string, ScheduledCheckProgress>;
    readonly results?: ReadonlyMap<string, readonly ScheduledCheckResult[]>;
  }) {
    const { read } = options;
    return createListScheduledChecks({
      products: {
        ...products,
        listRepositoryChecks: () =>
          new Map(
            options.check === undefined
              ? []
              : [["r1", { result: options.check, checkedAt: NOW }]],
          ),
      },
      store: { list: () => [SETTING] },
      rounds: {
        listProgress: () =>
          options.progress ?? new Map([[SETTING.id, PROGRESS]]),
        listResults: () => options.results ?? new Map(),
      },
      configs: {
        // もう1つのリポジトリは、読めていて、登録がない。
        last: (name) => {
          const last = name === "acme/web" ? read : present(undefined);
          return last && { sha: "a", read: last };
        },
        syncFailed: (name) =>
          name === "acme/web" && options.syncFailed === true,
      },
    })("product-1");
  }

  test("returns undefined for an unknown product", () => {
    const list = createListScheduledChecks({
      products: { ...products, listRepositoryChecks: () => new Map() },
      store: { list: () => [] },
      rounds: { listProgress: () => new Map(), listResults: () => new Map() },
      configs: { last: () => undefined, syncFailed: () => false },
    });

    expect(list("product-2")).toBeUndefined();
  });

  test("has a row for a repository that was not read yet and has no setting", () => {
    const list = createListScheduledChecks({
      products: { ...products, listRepositoryChecks: () => new Map() },
      store: { list: () => [] },
      rounds: { listProgress: () => new Map(), listResults: () => new Map() },
      configs: {
        last: (name) =>
          name === "acme/web"
            ? { sha: "a", read: present(undefined) }
            : undefined,
        syncFailed: () => false,
      },
    });

    expect(list("product-1")).toEqual([
      {
        state: "config_unread",
        name: null,
        registration: null,
        setting: null,
        repository: { id: "r2", fullName: "acme/api" },
        progress: null,
        results: [],
      },
    ]);
  });

  test("has no progress for a setting whose progress is unknown", () => {
    const [row] =
      listWith({ read: present([AUDIT]), progress: new Map() }) ?? [];

    expect(row?.progress).toBeNull();
  });

  test("joins the setting of the repository with its registration and its results", () => {
    const results = [{ ...LAST, id: 1, workItem: null }];
    const list = listWith({
      read: present([AUDIT]),
      check: "ok",
      results: new Map([[SETTING.id, results]]),
    });

    expect(list).toEqual([
      {
        state: "ready",
        name: "audit",
        registration: AUDIT,
        setting: SETTING,
        repository: { id: "r1", fullName: "acme/web" },
        progress: PROGRESS,
        results,
      },
    ]);
  });

  test.each<[string, Parameters<typeof listWith>[0], string]>([
    ["was not read yet", {}, "config_unread"],
    ["is missing", { read: { kind: "missing" } }, "config_unreadable"],
    [
      "has the wrong shape",
      { read: { kind: "invalid", issues: { items: [], omitted: 0 } } },
      "config_invalid",
    ],
    ["has no registrations", { read: present(undefined) }, "not_in_config"],
    [
      "could not be synced the last time",
      { read: present([AUDIT]), syncFailed: true },
      "config_unreadable",
    ],
    [
      "is in a repository that may not be used",
      { read: present([AUDIT]), check: "archived" },
      "config_unreadable",
    ],
  ])("tells when the file %s", (_case, options, state) => {
    expect(listWith(options)?.map((row) => row.state)).toEqual([
      expect.stringMatching(`^${state}$`),
    ]);
  });
});

describe("createRefreshConfig", () => {
  function setUp(options: {
    readonly checked?: RepositoryCheckOutcome;
    readonly outcome?: ConfigCheckOutcome;
  }) {
    const calls: string[] = [];
    const refresh = createRefreshConfig({
      checkRepository: async (productId, fullName) => {
        calls.push(`check ${productId} ${fullName}`);
        return (
          options.checked ?? {
            kind: "allowed",
            fullName: "acme/renamed",
            githubId: "R_1",
          }
        );
      },
      configs: {
        beginRound: () => ({
          check: async (name, { throttle }) => {
            calls.push(`read ${name} ${throttle}`);
            return options.outcome ?? checkedAs(present([]));
          },
        }),
      },
      blocks: {
        clearConfig: (name) => {
          calls.push(`clear ${name}`);
        },
      },
      gitTurn: (task) => {
        calls.push("turn");
        return task();
      },
    });
    return { refresh, calls };
  }

  test("reads the file under the name that GitHub answered, in the turn of git", async () => {
    const { refresh, calls } = setUp({});

    expect(await refresh("product-1", "acme/web")).toEqual(
      checkedAs(present([])),
    );
    expect(calls).toEqual([
      "check product-1 acme/web",
      "turn",
      "read acme/renamed false",
      "clear acme/renamed",
    ]);
  });

  test.each<[string, ConfigCheckOutcome]>([
    ["missing", checkedAs({ kind: "missing" })],
    ["not synced", { kind: "unsynced" }],
  ])("keeps the marks when the file is %s", async (_case, outcome) => {
    const { refresh, calls } = setUp({ outcome });

    expect(await refresh("product-1", "acme/web")).toEqual(outcome);
    expect(calls.at(-1)).toBe("read acme/renamed false");
  });

  test.each<[RepositoryCheckOutcome, object]>([
    [{ kind: "denied", reason: "archived" }, { kind: "denied" }],
    [
      { kind: "failed", failure: "gh_timeout" },
      { kind: "failed", failure: "gh_timeout" },
    ],
  ])("does not touch the repository after %p", async (checked, expected) => {
    const { refresh, calls } = setUp({ checked });

    expect(await refresh("product-1", "acme/web")).toEqual(
      expect.objectContaining(expected),
    );
    expect(calls).toEqual(["check product-1 acme/web"]);
  });
});

describe("createRefreshScheduledChecks", () => {
  test("reads the file of every repository, also after one that may not be used", async () => {
    const names: string[] = [];
    const refresh = createRefreshScheduledChecks({
      products,
      refreshConfig: async (_productId, fullName) => {
        names.push(fullName);
        return { kind: "denied" };
      },
    });

    expect(await refresh("product-1")).toEqual({ ok: true });
    expect(names).toEqual(["acme/web", "acme/api"]);
  });

  test("stops when GitHub cannot be asked", async () => {
    const names: string[] = [];
    const refresh = createRefreshScheduledChecks({
      products,
      refreshConfig: async (_productId, fullName) => {
        names.push(fullName);
        return { kind: "failed", failure: "gh_timeout" };
      },
    });

    expect(await refresh("product-1")).toEqual({
      ok: false,
      reason: "unavailable",
      failure: "gh_timeout",
    });
    expect(names).toEqual(["acme/web"]);
  });

  test("does not find an unknown product", async () => {
    const refresh = createRefreshScheduledChecks({
      products,
      refreshConfig: async () => ({ kind: "denied" }),
    });

    expect(await refresh("product-2")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});

describe("createSaveScheduledCheck", () => {
  const INPUT = {
    repositoryId: "r1",
    name: "audit",
    command: "bun audit",
    enabled: true,
    schedule: { cadence: "daily", minuteOfDay: 600 },
    passGhLogin: true,
  } as const;

  function setUp(
    options: {
      readonly settings?: readonly ScheduledCheckSetting[];
      readonly outcome?: Awaited<
        ReturnType<ReturnType<typeof createRefreshConfig>>
      >;
      readonly saved?: "saved" | "repository_not_found" | "scheduled_elsewhere";
    } = {},
  ) {
    const writes: ScheduledCheckWrite[] = [];
    const reads: string[] = [];
    const save = createSaveScheduledCheck({
      products,
      store: {
        list: () => options.settings ?? [],
        save: (write) => {
          writes.push(write);
          return options.saved ?? "saved";
        },
      },
      refreshConfig: async (_productId, fullName) => {
        reads.push(fullName);
        return options.outcome ?? checkedAs(present([AUDIT]));
      },
      // この Mac の時間帯を UTC とした暦。
      calendar: {
        dateOf: (at) => ({
          year: at.getUTCFullYear(),
          month: at.getUTCMonth() + 1,
          day: at.getUTCDate(),
          weekday: at.getUTCDay(),
        }),
        instantOf: ({ year, month, day }, minuteOfDay) =>
          new Date(Date.UTC(year, month - 1, day, 0, minuteOfDay)),
      },
      clock: { now: () => NOW },
      idGenerator: { generate: () => "new-id" },
    });
    return { save, writes, reads };
  }

  test("saves the command that the user saw as the approved one", async () => {
    const { save, writes, reads } = setUp();

    expect(await save("product-1", INPUT)).toEqual({ ok: true });
    expect(reads).toEqual(["acme/web"]);
    expect(writes).toEqual([
      {
        id: "new-id",
        productId: "product-1",
        repositoryId: "r1",
        name: "audit",
        enabled: true,
        approvedCommand: "bun audit",
        schedule: INPUT.schedule,
        passGhLogin: true,
        nextDueAt: new Date("2026-12-23T10:00:00.000Z"),
      },
    ]);
  });

  test("compares the command with the registration of the same name", async () => {
    const other = { ...AUDIT, name: "contract", run: "true" };
    const { save, writes } = setUp({
      outcome: checkedAs(present([other, AUDIT])),
    });

    expect(await save("product-1", INPUT)).toEqual({ ok: true });
    expect(writes).toMatchObject([{ name: "audit" }]);
  });

  test("tells why GitHub could not be asked", async () => {
    const { save, writes } = setUp({
      outcome: { kind: "failed", failure: "gh_timeout" },
    });

    expect(await save("product-1", INPUT)).toEqual({
      ok: false,
      reason: "unavailable",
      failure: "gh_timeout",
    });
    expect(writes).toEqual([]);
  });

  test("goes to the next time when the time of today is now or over", async () => {
    const { save, writes } = setUp();

    await save("product-1", {
      ...INPUT,
      schedule: { cadence: "daily", minuteOfDay: 540 },
    });

    expect(writes[0]?.nextDueAt).toEqual(new Date("2026-12-24T09:00:00.000Z"));
  });

  test.each<
    [string, NonNullable<Parameters<typeof setUp>[0]>["outcome"], string]
  >([
    [
      "the command is another one now",
      checkedAs(present([{ ...AUDIT, run: "true" }])),
      "command_changed",
    ],
    ["the file has no such name", checkedAs(present([])), "not_in_config"],
    [
      "the file has the command only under another name",
      checkedAs(present([{ ...AUDIT, name: "contract" }])),
      "not_in_config",
    ],
    ["the file has no list", checkedAs(present(undefined)), "not_in_config"],
    [
      "the file is missing",
      checkedAs({ kind: "missing" }),
      "config_unreadable",
    ],
    ["the sync failed", { kind: "unsynced" }, "config_unreadable"],
    ["the repository may not be used", { kind: "denied" }, "config_unreadable"],
  ])("refuses when %s", async (_case, outcome, reason) => {
    const { save, writes } = setUp({ ...(outcome && { outcome }) });

    expect(await save("product-1", INPUT)).toMatchObject({ ok: false, reason });
    expect(writes).toEqual([]);
  });

  test("switches an approved command off without reading the file", async () => {
    const { save, writes, reads } = setUp({ settings: [SETTING] });

    expect(await save("product-1", { ...INPUT, enabled: false })).toEqual({
      ok: true,
    });
    expect(reads).toEqual([]);
    expect(writes).toMatchObject([{ enabled: false, nextDueAt: null }]);
  });

  test.each<[string, readonly ScheduledCheckSetting[]]>([
    ["was never approved", []],
    ["replaces the approved one", [{ ...SETTING, approvedCommand: "true" }]],
    [
      "was approved in another repository",
      [{ ...SETTING, repositoryId: "r2" }],
    ],
    ["was approved under another name", [{ ...SETTING, name: "contract" }]],
  ])(
    "reads the file for a command that %s, even to keep it off",
    async (_case, settings) => {
      const { save, reads } = setUp({ settings });

      await save("product-1", { ...INPUT, enabled: false });

      expect(reads).toEqual(["acme/web"]);
    },
  );

  test("refuses a schedule out of the range before reading the file", async () => {
    const { save, reads } = setUp();
    const schedule = { cadence: "daily", minuteOfDay: 1440 } as const;

    expect(await save("product-1", { ...INPUT, schedule })).toMatchObject({
      reason: "invalid",
      errors: [{ field: "minuteOfDay" }],
    });
    expect(reads).toEqual([]);
  });

  test.each([
    ["product-2", "r1"],
    ["product-1", "r3"],
  ])("does not find %s with %s", async (productId, repositoryId) => {
    const { save } = setUp();

    expect(await save(productId, { ...INPUT, repositoryId })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each([
    ["repository_not_found", "not_found"],
    ["scheduled_elsewhere", "scheduled_elsewhere"],
  ] as const)("answers %s of the store with %s", async (saved, reason) => {
    const { save } = setUp({ saved });

    expect(await save("product-1", INPUT)).toMatchObject({ ok: false, reason });
  });
});
