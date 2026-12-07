import { describe, expect, test } from "bun:test";

import {
  createCheckPushTarget,
  type PushTargetOutcome,
} from "@/server/application/check-push-target";
import type { RepositoryCheckOutcome } from "@/server/application/check-repository";
import type {
  FoundRepository,
  GithubAnswer,
} from "@/server/application/ports/github-repositories";
import { createRunControl, RunStopped } from "@/server/application/run-control";
import type { GithubRepository } from "@/server/domain/repository-access";
import type { StoredRepository } from "@/server/domain/repository-identity";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

const PREPARATION: Preparation = newAttempt({
  id: "p1",
  repository: { githubId: "R_1", fullName: "acme/web" },
  trigger: "auto",
  baseSha: "b".repeat(40),
  now: new Date("2026-12-07T09:00:00.000Z"),
});

const STORE: StoredRepository = {
  id: "r1",
  productId: "store",
  fullName: "acme/web",
  githubId: "R_1",
};
// 名前は変わる前のものだが、ID で同じリポジトリと分かる行。
const DOCS: StoredRepository = {
  id: "r3",
  productId: "docs",
  fullName: "acme/old-web",
  githubId: "R_1",
};
const OTHER: StoredRepository = {
  id: "r2",
  productId: "blog",
  fullName: "acme/api",
  githubId: "R_2",
};
// ID を持たずに登録した行。名前が同じなので、同じリポジトリとみなされる。
const LEGACY: StoredRepository = {
  id: "r0",
  productId: "legacy",
  fullName: "acme/web",
  githubId: null,
};

const allowed = (
  fullName: string,
  githubId: string | null,
): RepositoryCheckOutcome => ({ kind: "allowed", fullName, githubId });

function found(githubId: string): GithubAnswer<FoundRepository> {
  const repository: GithubRepository = {
    githubId,
    fullName: "acme/web",
    isPrivate: false,
    isArchived: false,
    permission: "WRITE",
    owner: { kind: "user", login: "me" },
  };
  return { ok: true, value: { viewerLogin: "me", repository } };
}

type Options = {
  readonly registered?: readonly StoredRepository[];
  /** 製品の ID ごとの答え。省くと、試みと同じリポジトリで `allowed`。 */
  readonly answers?: Readonly<Record<string, RepositoryCheckOutcome>>;
  /** 試みの名前で引いた答え。省くと、試みと同じ ID。 */
  readonly named?: GithubAnswer<FoundRepository>;
  readonly preparation?: Preparation;
  /** 指定した手順の中で、止める合図を出す。 */
  readonly stopDuring?: "check" | "name";
};

function setUp(options: Options = {}) {
  const checks: {
    productId: string | null;
    fullName: string;
    reuse: unknown;
  }[] = [];
  const lookups: string[] = [];
  const control = createRunControl();
  const stop = control.begin("p1");
  const check = createCheckPushTarget({
    products: {
      listRegisteredRepositories: () =>
        options.registered ?? [STORE, OTHER, DOCS],
    },
    checkRepository: async (productId, fullName, checkOptions) => {
      checks.push({ productId, fullName, reuse: checkOptions?.reuse });
      if (options.stopDuring === "check") control.stop("p1");
      return (
        options.answers?.[productId ?? "none"] ?? allowed("acme/web", "R_1")
      );
    },
    github: {
      findByName: async (fullName) => {
        lookups.push(fullName);
        if (options.stopDuring === "name") control.stop("p1");
        return options.named ?? found("R_1");
      },
    },
  });
  const run = () => check(options.preparation ?? PREPARATION, stop);
  return { run, checks, lookups };
}

const refused = (
  reason: Extract<PushTargetOutcome, { kind: "refused" }>["reason"],
  detail: string | null = null,
): PushTargetOutcome => ({ kind: "refused", reason, detail });

async function thrown(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe("createCheckPushTarget", () => {
  test("confirms the repository with its name, ID and products", async () => {
    const { run } = setUp();
    expect(await run()).toEqual({
      kind: "confirmed",
      target: {
        fullName: "acme/web",
        githubId: "R_1",
        productIds: ["store", "docs"],
      },
    });
  });

  test("checks every live product that registers the repository, in order, without a remembered answer", async () => {
    const { run, checks } = setUp();
    await run();
    expect(checks).toEqual([
      { productId: "store", fullName: "acme/web", reuse: false },
      { productId: "docs", fullName: "acme/old-web", reuse: false },
    ]);
  });

  test("checks the name of the attempt without a product when no product registers the repository", async () => {
    const { run, checks } = setUp({ registered: [OTHER] });
    await run();
    expect(checks).toEqual([
      { productId: null, fullName: "acme/web", reuse: false },
    ]);
  });

  test("confirms without a product when no product registers the repository", async () => {
    const { run } = setUp({ registered: [OTHER] });
    expect(await run()).toMatchObject({
      target: { productIds: [null] },
    });
  });

  test.each([
    ["not_found", "access_not_found"],
    ["owner_outside", "access_owner_outside"],
    ["no_push", "access_no_push"],
    ["archived", "access_archived"],
  ] as const)("refuses a repository that is %s", async (reason, expected) => {
    const { run } = setUp({
      answers: { store: { kind: "denied", reason } },
    });
    expect(await run()).toEqual(refused(expected));
  });

  test("stops at the first product that is refused", async () => {
    const { run, checks } = setUp({
      answers: { store: { kind: "denied", reason: "no_push" } },
    });
    await run();
    expect(checks).toHaveLength(1);
  });

  test("refuses with the failure of gh when the repository cannot be checked", async () => {
    const { run } = setUp({
      answers: { docs: { kind: "failed", failure: "gh_network" } },
    });
    expect(await run()).toEqual(refused("access_unchecked", "gh_network"));
  });

  describe("identity", () => {
    test("refuses an answer without an ID", async () => {
      const { run } = setUp({
        answers: { store: allowed("acme/web", null) },
      });
      expect(await run()).toEqual(refused("access_renamed"));
    });

    test("refuses an ID that differs from the ID of the attempt", async () => {
      const { run } = setUp({
        answers: { store: allowed("acme/web", "R_9") },
      });
      expect(await run()).toEqual(refused("access_renamed"));
    });

    test("refuses a row without an ID that is sorted first and answers another repository", async () => {
      const { run } = setUp({
        registered: [LEGACY, STORE],
        answers: { legacy: allowed("acme/web", "R_9") },
      });
      expect(await run()).toEqual(refused("access_renamed"));
    });

    test("refuses a lookup without a product that answers another repository", async () => {
      const { run } = setUp({
        registered: [OTHER],
        answers: { none: allowed("acme/web", "R_9") },
      });
      expect(await run()).toEqual(refused("access_renamed"));
    });

    test("refuses products that answer different IDs", async () => {
      const { run } = setUp({
        answers: { docs: allowed("acme/web", "R_2") },
      });
      expect(await run()).toEqual(refused("access_renamed"));
    });

    test("refuses products that answer different names", async () => {
      const { run } = setUp({
        answers: { docs: allowed("acme/web-renamed", "R_1") },
      });
      expect(await run()).toEqual(refused("access_renamed"));
    });

    test("takes the ID of the answers when the attempt has none", async () => {
      const { run } = setUp({
        preparation: { ...PREPARATION, githubId: null },
        registered: [LEGACY],
        answers: { legacy: allowed("acme/web", "R_1") },
      });
      expect(await run()).toMatchObject({ target: { githubId: "R_1" } });
    });

    test("refuses an answer without an ID even when the attempt has none", async () => {
      const { run } = setUp({
        preparation: { ...PREPARATION, githubId: null },
        registered: [LEGACY],
        answers: { legacy: allowed("acme/web", null) },
      });
      expect(await run()).toEqual(refused("access_renamed"));
    });
  });

  describe("when the repository was renamed", () => {
    const RENAMED = {
      answers: {
        store: allowed("acme/web-renamed", "R_1"),
        docs: allowed("acme/web-renamed", "R_1"),
      },
    };

    test("confirms the current name when the old name still points at the repository", async () => {
      const { run } = setUp(RENAMED);
      expect(await run()).toMatchObject({
        kind: "confirmed",
        target: { fullName: "acme/web-renamed", githubId: "R_1" },
      });
    });

    test("asks GitHub for the name of the attempt once however many products register the repository", async () => {
      const { run, lookups } = setUp(RENAMED);
      await run();
      expect(lookups).toEqual(["acme/web"]);
    });

    test("asks GitHub nothing when the names are the same", async () => {
      const { run, lookups } = setUp();
      await run();
      expect(lookups).toEqual([]);
    });

    test.each<[string, GithubAnswer<FoundRepository>, PushTargetOutcome]>([
      [
        "the old name was taken by another repository",
        found("R_9"),
        refused("access_renamed"),
      ],
      [
        "the old name points at nothing",
        { ok: true, value: { viewerLogin: "me", repository: null } },
        refused("access_renamed"),
      ],
      [
        "GitHub cannot be asked",
        { ok: false, failure: "gh_timeout" },
        refused("access_unchecked", "gh_timeout"),
      ],
    ])("refuses when %s", async (_case, named, expected) => {
      const { run } = setUp({ ...RENAMED, named });
      expect(await run()).toEqual(expected);
    });
  });

  test.each(["check", "name"] as const)(
    "throws RunStopped when stopped during %s",
    async (stopDuring) => {
      const { run } = setUp({
        stopDuring,
        answers: {
          store: allowed("acme/web-renamed", "R_1"),
          docs: allowed("acme/web-renamed", "R_1"),
        },
      });
      expect(await thrown(run())).toBeInstanceOf(RunStopped);
    },
  );
});
