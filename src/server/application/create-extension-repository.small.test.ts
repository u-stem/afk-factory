import { describe, expect, test } from "bun:test";

import { createCreateExtensionRepository } from "@/server/application/create-extension-repository";
import { loggableError } from "@/server/application/loggable-error";
import { failedQuery } from "@/server/application/loggable-error.test-support";
import type { CreateRepositoryAnswer } from "@/server/application/ports/extension-repository-creator";
import type { TemplatePushAnswer } from "@/server/application/ports/extension-template";
import type {
  FoundRepository,
  GithubAnswer,
} from "@/server/application/ports/github-repositories";
import type { SetProductExtension } from "@/server/application/set-product-extension";
import {
  EXTENSION_REPOSITORY_CREATION_LIMIT,
  EXTENSION_REPOSITORY_WINDOW_MS,
} from "@/server/domain/extension-repository";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { GitIdentity } from "@/server/domain/git-identity";
import type { Product } from "@/server/domain/product";
import type { GithubRepository } from "@/server/domain/repository-access";

const NOW = new Date("2026-12-10T09:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [],
  extension: null,
  workItemCount: 0,
};

const IDENTITY: GitIdentity = { name: "Reviewer", email: "r@example.com" };

const CREATED: GithubRepository = {
  githubId: "R_created",
  fullName: "kumo-labs/blog-extension",
  isPrivate: true,
  isArchived: false,
  permission: "ADMIN",
  owner: { kind: "user", login: "kumo-labs" },
};

function found(
  repository: GithubRepository | null,
): GithubAnswer<FoundRepository> {
  return { ok: true, value: { viewerLogin: "kumo-labs", repository } };
}

type Options = {
  stored?: Product | undefined;
  created?: CreateRepositoryAnswer;
  pushed?: TemplatePushAnswer;
  byName?: GithubAnswer<FoundRepository>;
  linked?: Awaited<ReturnType<SetProductExtension>>;
  /** 利用者の git の名前とメールアドレス。`Error` を渡すと、読めない。 */
  identity?: GitIdentity | Error;
  /** 読めないテンプレートの理由。渡すと、テンプレートを読めない。 */
  unreadable?: string;
  /** 例外を投げる手順が投げる値。省くと、手順の名前を持つ例外。 */
  failure?: Error;
  /** 例外を投げる手順。 */
  throws?: readonly ("prepare" | "create" | "push" | "lookup" | "link")[];
  /** 渡すと、作る gh は、これが解けるまで答えない。同時に届く要求を作るため。 */
  gate?: Promise<void>;
  /** 新しい作業の開始を止めているか。テストが `active` を書き換えると、途中で止める頼みが来たことになる。 */
  hold?: { active: boolean };
  /** 既定と違う設定。 */
  settings?: Partial<FactorySettings>;
  /** 利用者の git の名前を読んだときに呼ぶ。読む間に、止める頼みが来るなどを起こす。 */
  onIdentity?: () => void;
};

// プロダクト、gh の答え、push の結果、結んだ結果を決めて組み立てる。呼ばれた順と引数を記録する。
// `stored` に undefined を明示したときは、プロダクトがないことにする。既定値の構文では、undefined が既定値に替わるため。
function setUp(options: Options = {}) {
  const {
    created = { ok: true, fullName: "kumo-labs/blog-extension" },
    pushed = { ok: true },
    byName = found(CREATED),
    linked = { ok: true },
    throws = [],
  } = options;
  const stored = "stored" in options ? options.stored : PRODUCT;
  const { identity = IDENTITY } = options;
  const events: string[] = [];
  // 利用者の名前を読むことと、gh で作ることの、前後を確かめるための記録。
  const order: string[] = [];
  const authors: GitIdentity[] = [];
  const signatures: string[] = [];
  const logs: string[] = [];
  const linkCalls: Parameters<SetProductExtension>[] = [];
  const state = { now: NOW };
  const run = createCreateExtensionRepository({
    logError: (message, error) => {
      logs.push(`${message} ${String(loggableError(error))}`);
    },
    products: { findById: () => stored },
    hold: { active: () => options.hold?.active === true },
    creator: {
      createPrivate: async (argument) => {
        events.push(`create ${argument}`);
        order.push("create");
        await options.gate;
        if (throws.includes("create"))
          throw options.failure ?? new Error("create boom");
        return created;
      },
    },
    github: {
      findByName: async (fullName) => {
        events.push(`find ${fullName}`);
        if (throws.includes("lookup"))
          throw options.failure ?? new Error("lookup boom");
        return byName;
      },
    },
    git: {
      readIdentity: async () => {
        order.push("read identity");
        options.onIdentity?.();
        if (identity instanceof Error) throw identity;
        return identity;
      },
    },
    template: {
      prepare: (author, signature) => {
        signatures.push(signature);
        if (throws.includes("prepare"))
          throw options.failure ?? new Error("prepare boom");
        authors.push(author);
        if (options.unreadable !== undefined) {
          return { ok: false, detail: options.unreadable };
        }
        return {
          ok: true,
          push: async (fullName) => {
            events.push(`push ${fullName}`);
            if (throws.includes("push")) throw new Error("push boom");
            return pushed;
          },
        };
      },
    },
    settings: {
      get: () => ({ ...DEFAULT_FACTORY_SETTINGS, ...options.settings }),
    },
    link: async (...call) => {
      events.push("link");
      if (throws.includes("link"))
        throw options.failure ?? new Error("link boom");
      linkCalls.push(call);
      return linked;
    },
    clock: { now: () => state.now },
    log: (message) => logs.push(message),
  });
  return { run, events, order, authors, signatures, logs, linkCalls, state };
}

describe("createCreateExtensionRepository with a changed signature", () => {
  test("signs the template commit with the signature of the settings", async () => {
    const { run, signatures } = setUp({
      settings: { commitSignature: "By: the setting" },
    });

    await run("product-a", { name: "blog-extension" });

    expect(signatures).toEqual(["By: the setting"]);
  });
});

describe("createCreateExtensionRepository while the factory holds new work", () => {
  test("refuses with factory_held", async () => {
    const { run } = setUp({ hold: { active: true } });

    expect(await run("product-a", { name: "blog-extension" })).toEqual({
      ok: false,
      reason: "factory_held",
    });
  });

  test("creates nothing", async () => {
    const { run, events } = setUp({ hold: { active: true } });

    await run("product-a", { name: "blog-extension" });

    expect(events).toEqual([]);
  });

  test("reads no identity of the user", async () => {
    const { run, order } = setUp({ hold: { active: true } });

    await run("product-a", { name: "blog-extension" });

    expect(order).toEqual([]);
  });

  test("creates nothing when the hold begins while it reads the identity", async () => {
    const hold = { active: false };
    const { run, events } = setUp({
      hold,
      onIdentity: () => {
        hold.active = true;
      },
    });

    await run("product-a", { name: "blog-extension" });

    expect(events).toEqual([]);
  });

  test("refuses with factory_held when the hold begins while it reads the identity", async () => {
    const hold = { active: false };
    const { run } = setUp({
      hold,
      onIdentity: () => {
        hold.active = true;
      },
    });

    expect(await run("product-a", { name: "blog-extension" })).toEqual({
      ok: false,
      reason: "factory_held",
    });
  });

  test("does not take a slot of the hour when the hold begins while it reads the identity", async () => {
    const hold = { active: false };
    let begun = false;
    const { run } = setUp({
      hold,
      onIdentity: () => {
        // 1回目の読み出しの間だけ、止める頼みが来る。
        hold.active = !begun;
        begun = true;
      },
    });
    await run("product-a", { name: "blog-extension" });
    hold.active = false;

    expect(await run("product-a", { name: "blog-extension" })).toMatchObject({
      ok: true,
    });
  });

  test("creates once the hold is over", async () => {
    const hold = { active: true };
    const { run } = setUp({ hold });
    await run("product-a", { name: "blog-extension" });
    hold.active = false;

    expect(await run("product-a", { name: "blog-extension" })).toMatchObject({
      ok: true,
    });
  });
});

describe("createCreateExtensionRepository", () => {
  test("creates, pushes the template and links, in that order", async () => {
    const { run, events } = setUp();

    await run("product-a", { name: "blog-extension" });

    expect(events).toEqual([
      "create blog-extension",
      "push kumo-labs/blog-extension",
      "find kumo-labs/blog-extension",
      "link",
    ]);
  });

  test("returns the canonical name of the created repository", async () => {
    const { run } = setUp();

    expect(await run("product-a", { name: "blog-extension" })).toEqual({
      ok: true,
      fullName: "kumo-labs/blog-extension",
      templatePushed: true,
    });
  });

  test("passes the owner given by the user to gh", async () => {
    const { run, events } = setUp();

    await run("product-a", { name: " acme/blog-extension " });

    expect(events[0]).toBe("create acme/blog-extension");
  });

  test("links by the node id, only when the product has no extension", async () => {
    const { run, linkCalls } = setUp();

    await run("product-a", { name: "blog-extension" });

    expect(linkCalls).toEqual([
      ["product-a", { githubId: "R_created", ifEmpty: true }],
    ]);
  });

  test("refuses an unknown product without creating anything", async () => {
    const { run, events } = setUp({ stored: undefined });

    const result = await run("product-a", { name: "blog-extension" });

    expect([result, events]).toEqual([{ ok: false, reason: "not_found" }, []]);
  });

  test("refuses a product that already has an extension without creating anything", async () => {
    const { run, events } = setUp({
      stored: {
        ...PRODUCT,
        extension: { fullName: "acme/kit", githubId: "R_kit" },
      },
    });

    const result = await run("product-a", { name: "blog-extension" });

    expect([result, events]).toEqual([{ ok: false, reason: "occupied" }, []]);
  });

  test("refuses an invalid name without creating anything", async () => {
    const { run, events } = setUp();

    const result = await run("product-a", { name: "--private" });

    expect([result, events]).toEqual([
      {
        ok: false,
        reason: "invalid",
        errors: [{ field: "name", code: "invalid_name" }],
      },
      [],
    ]);
  });

  test("carries the limit of a name that is too long", async () => {
    const { run } = setUp();

    const result = await run("product-a", { name: "a".repeat(101) });

    expect(result).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "name", code: "too_long", max: 100 }],
    });
  });

  test.each(["name_taken", "owner_denied", "rejected"] as const)(
    "reports a refusal by GitHub (%s) as a field error",
    async (code) => {
      const { run } = setUp({
        created: { ok: false, outcome: "refused", code },
      });

      expect(await run("product-a", { name: "blog-extension" })).toEqual({
        ok: false,
        reason: "invalid",
        errors: [{ field: "name", code }],
      });
    },
  );

  test("reports a gh failure as unavailable", async () => {
    const { run } = setUp({
      created: { ok: false, outcome: "refused", code: "gh_unauthenticated" },
    });

    expect(await run("product-a", { name: "blog-extension" })).toEqual({
      ok: false,
      reason: "unavailable",
      errors: [{ field: "name", code: "gh_unauthenticated" }],
    });
  });

  test("does not push or link after a refusal", async () => {
    const { run, events } = setUp({
      created: { ok: false, outcome: "refused", code: "name_taken" },
    });

    await run("product-a", { name: "blog-extension" });

    expect(events).toEqual(["create blog-extension"]);
  });

  test("says it is unconfirmed when gh does not say whether it created", async () => {
    const { run, events } = setUp({
      created: { ok: false, outcome: "unknown" },
    });

    const result = await run("product-a", { name: "blog-extension" });

    expect([result, events]).toEqual([
      { ok: false, reason: "unconfirmed" },
      ["create blog-extension"],
    ]);
  });

  test("keeps and links the repository when the template push fails", async () => {
    const { run, events } = setUp({ pushed: { ok: false, detail: "denied" } });

    const result = await run("product-a", { name: "blog-extension" });

    expect([result, events.at(-1)]).toEqual([
      { ok: true, fullName: "kumo-labs/blog-extension", templatePushed: false },
      "link",
    ]);
  });

  test("logs the reason the template push failed", async () => {
    const { run, logs } = setUp({ pushed: { ok: false, detail: "denied" } });

    await run("product-a", { name: "blog-extension" });

    expect(logs).toEqual([
      "Failed to push the template to kumo-labs/blog-extension: denied",
    ]);
  });

  test("names the created repository when linking fails", async () => {
    const { run } = setUp({ linked: { ok: false, reason: "occupied" } });

    expect(await run("product-a", { name: "blog-extension" })).toEqual({
      ok: false,
      reason: "not_linked",
      fullName: "kumo-labs/blog-extension",
      templatePushed: true,
    });
  });

  test("names the created repository when it cannot be found by name", async () => {
    const { run, events } = setUp({ byName: found(null) });

    const result = await run("product-a", { name: "blog-extension" });

    expect([result, events.includes("link")]).toEqual([
      {
        ok: false,
        reason: "not_linked",
        fullName: "kumo-labs/blog-extension",
        templatePushed: true,
      },
      false,
    ]);
  });

  test("names the created repository when gh fails after creating", async () => {
    const { run } = setUp({ byName: { ok: false, failure: "gh_timeout" } });

    expect(await run("product-a", { name: "blog-extension" })).toEqual({
      ok: false,
      reason: "not_linked",
      fullName: "kumo-labs/blog-extension",
      templatePushed: true,
    });
  });

  test("still reports whether the template was pushed when linking fails", async () => {
    const { run } = setUp({
      pushed: { ok: false, detail: "denied" },
      linked: { ok: false, reason: "not_found" },
    });

    expect(await run("product-a", { name: "blog-extension" })).toEqual({
      ok: false,
      reason: "not_linked",
      fullName: "kumo-labs/blog-extension",
      templatePushed: false,
    });
  });

  test("logs why a created repository was not linked", async () => {
    const { run, logs } = setUp({
      linked: { ok: false, reason: "occupied" },
    });

    await run("product-a", { name: "blog-extension" });

    expect(logs).toEqual([
      "Created kumo-labs/blog-extension but could not link it: occupied",
    ]);
  });
});

describe("when the bundled template cannot be read", () => {
  test("creates nothing and says so", async () => {
    const { run, events } = setUp({ unreadable: "missing" });

    const result = await run("product-a", { name: "blog-extension" });

    expect([result, events]).toEqual([
      { ok: false, reason: "template_unreadable" },
      [],
    ]);
  });

  test("logs the detail", async () => {
    const { run, logs } = setUp({ unreadable: "missing" });

    await run("product-a", { name: "blog-extension" });

    expect(logs).toEqual(["Cannot read the bundled template: missing"]);
  });

  test("does not take a slot of the hourly bound", async () => {
    const { run } = setUp({ unreadable: "missing" });
    for (let index = 0; index < 10; index += 1) {
      await run("product-a", { name: `repo-${index}` });
    }
    // 読めない間に数えていれば、ここで上限に当たる。

    expect(await run("product-a", { name: "one-more" })).toEqual({
      ok: false,
      reason: "template_unreadable",
    });
  });

  test("treats a template that throws on reading as unreadable", async () => {
    const { run, events, logs } = setUp({ throws: ["prepare"] });

    const result = await run("product-a", { name: "blog-extension" });

    expect([result, events, logs]).toEqual([
      { ok: false, reason: "template_unreadable" },
      [],
      ["Cannot read the bundled template: Error: prepare boom"],
    ]);
  });
});

describe("the identity of the commit of the template", () => {
  test("is the git name and email of the user", async () => {
    const { run, authors } = setUp();

    await run("product-a", { name: "blog-extension" });

    expect(authors).toEqual([IDENTITY]);
  });

  test("is read before gh creates the repository", async () => {
    const { run, order } = setUp();

    await run("product-a", { name: "blog-extension" });

    expect(order).toEqual(["read identity", "create"]);
  });

  test("is not read for a product that is gone", async () => {
    const { run, order } = setUp({ stored: undefined });

    await run("product-a", { name: "blog-extension" });

    expect(order).toEqual([]);
  });

  test("is not read for a name that is invalid", async () => {
    const { run, order } = setUp();

    await run("product-a", { name: "--private" });

    expect(order).toEqual([]);
  });
});

describe("when the git name or email of the user is not usable", () => {
  const MISSING = new Error("the git name or email of the user is not set");

  test("creates nothing and says so", async () => {
    const { run, events } = setUp({ identity: MISSING });

    const result = await run("product-a", { name: "blog-extension" });

    expect([result, events]).toEqual([
      { ok: false, reason: "git_identity_unusable" },
      [],
    ]);
  });

  test("does not call gh", async () => {
    const { run, order } = setUp({ identity: MISSING });

    await run("product-a", { name: "blog-extension" });

    expect(order).toEqual(["read identity"]);
  });

  test("does not read the template", async () => {
    const { run, authors } = setUp({ identity: MISSING });

    await run("product-a", { name: "blog-extension" });

    expect(authors).toEqual([]);
  });

  test("logs the reason", async () => {
    const { run, logs } = setUp({ identity: MISSING });

    await run("product-a", { name: "blog-extension" });

    expect(logs).toEqual([
      "Cannot read the git identity of the user: Error: the git name or email of the user is not set",
    ]);
  });

  test("does not take a slot of the hourly bound", async () => {
    const { run } = setUp({ identity: MISSING });
    for (let index = 0; index < 10; index += 1) {
      await run("product-a", { name: `repo-${index}` });
    }
    // 読めない間に数えていれば、ここで上限に当たる。

    expect(await run("product-a", { name: "one-more" })).toEqual({
      ok: false,
      reason: "git_identity_unusable",
    });
  });
});

describe("when a step after creating the repository throws", () => {
  test.each([
    ["the push of the template", "push", false],
    ["the lookup by name", "lookup", true],
    ["the link", "link", true],
  ] as const)(
    "names the created repository when %s throws",
    async (_case, step, templatePushed) => {
      const { run } = setUp({ throws: [step] });

      expect(await run("product-a", { name: "blog-extension" })).toEqual({
        ok: false,
        reason: "not_linked",
        fullName: "kumo-labs/blog-extension",
        templatePushed,
      });
    },
  );

  test("logs the raw error", async () => {
    const { run, logs } = setUp({ throws: ["link"] });

    await run("product-a", { name: "blog-extension" });

    expect(logs).toEqual([
      "Created kumo-labs/blog-extension but a step after creating it threw: Error: link boom",
    ]);
  });

  test("names the repository by the canonical name when only the link threw", async () => {
    const { run } = setUp({
      created: { ok: true, fullName: "kumo-labs/Blog-Extension" },
      throws: ["link"],
    });

    expect(await run("product-a", { name: "blog-extension" })).toMatchObject({
      fullName: "kumo-labs/blog-extension",
    });
  });

  test("keeps the slot, because the repository exists", async () => {
    const { run } = setUp({ throws: ["link"] });
    for (
      let index = 0;
      index < EXTENSION_REPOSITORY_CREATION_LIMIT;
      index += 1
    ) {
      await run("product-a", { name: `repo-${index}` });
    }

    expect(await run("product-a", { name: "one-more" })).toMatchObject({
      reason: "rate_limited",
    });
  });

  test("says it is unconfirmed when the creation itself throws", async () => {
    const { run, logs } = setUp({ throws: ["create"] });

    const result = await run("product-a", { name: "blog-extension" });

    expect([result, logs]).toEqual([
      { ok: false, reason: "unconfirmed" },
      ["gh repo create threw: Error: create boom"],
    ]);
  });
});

describe("two requests for the same product", () => {
  test("create one repository, and the second one is told it is occupied", async () => {
    const release = Promise.withResolvers<void>();
    const { run, events } = setUp({ gate: release.promise });

    const first = run("product-a", { name: "first" });
    const second = await run("product-a", { name: "second" });
    release.resolve();
    await first;

    expect([
      second,
      events.filter((event) => event.startsWith("create")),
    ]).toEqual([{ ok: false, reason: "occupied" }, ["create first"]]);
  });

  test("can create again once the first one has finished", async () => {
    const { run } = setUp({
      created: { ok: false, outcome: "refused", code: "name_taken" },
    });
    await run("product-a", { name: "first" });

    expect(await run("product-a", { name: "second" })).toMatchObject({
      reason: "invalid",
    });
  });

  test("do not wait for each other when they are for different products", async () => {
    const release = Promise.withResolvers<void>();
    const { run, events } = setUp({ gate: release.promise });

    const first = run("product-a", { name: "first" });
    const second = run("product-b", { name: "second" });
    release.resolve();
    await Promise.all([first, second]);

    expect(events.filter((event) => event.startsWith("create"))).toEqual([
      "create first",
      "create second",
    ]);
  });

  test("lets the next request in even when the first one threw", async () => {
    const { run, events } = setUp({ throws: ["link"] });
    await run("product-a", { name: "first" });
    await run("product-a", { name: "second" });

    expect(events.filter((event) => event.startsWith("create"))).toEqual([
      "create first",
      "create second",
    ]);
  });
});

describe("the hourly bound on creations", () => {
  async function createMany(
    run: ReturnType<typeof setUp>["run"],
    times: number,
  ) {
    for (let index = 0; index < times; index += 1) {
      await run("product-a", { name: `repo-${index}` });
    }
  }

  test("refuses a creation over the limit without calling gh", async () => {
    const { run, events } = setUp();
    await createMany(run, EXTENSION_REPOSITORY_CREATION_LIMIT);
    events.length = 0;

    const result = await run("product-a", { name: "one-more" });

    expect([result, events]).toEqual([
      { ok: false, reason: "rate_limited", limit: 5 },
      [],
    ]);
  });

  test("allows creations again once the oldest has left the hour", async () => {
    const { run, state } = setUp();
    await createMany(run, EXTENSION_REPOSITORY_CREATION_LIMIT);
    state.now = new Date(NOW.getTime() + EXTENSION_REPOSITORY_WINDOW_MS);

    const result = await run("product-a", { name: "one-more" });

    expect(result.ok).toBe(true);
  });

  test("still refuses just before the oldest leaves the hour", async () => {
    const { run, state } = setUp();
    await createMany(run, EXTENSION_REPOSITORY_CREATION_LIMIT);
    state.now = new Date(NOW.getTime() + EXTENSION_REPOSITORY_WINDOW_MS - 1);

    const result = await run("product-a", { name: "one-more" });

    expect(result.ok).toBe(false);
  });

  test("does not count attempts that GitHub refused", async () => {
    const { run } = setUp({
      created: { ok: false, outcome: "refused", code: "name_taken" },
    });
    await createMany(run, EXTENSION_REPOSITORY_CREATION_LIMIT * 2);

    const result = await run("product-a", { name: "one-more" });

    expect(result).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "name", code: "name_taken" }],
    });
  });

  test("counts attempts whose outcome is unknown", async () => {
    const { run } = setUp({ created: { ok: false, outcome: "unknown" } });
    await createMany(run, EXTENSION_REPOSITORY_CREATION_LIMIT);

    const result = await run("product-a", { name: "one-more" });

    expect(result).toEqual({ ok: false, reason: "rate_limited", limit: 5 });
  });

  test("does not count requests refused before gh is called", async () => {
    const { run } = setUp();
    for (let index = 0; index < 10; index += 1) {
      await run("product-a", { name: "-bad" });
    }

    const result = await run("product-a", { name: "fine" });

    expect(result.ok).toBe(true);
  });

  test("counts requests that run at the same time", async () => {
    const { run } = setUp();

    const results = await Promise.all(
      Array.from({ length: EXTENSION_REPOSITORY_CREATION_LIMIT + 2 }, (_, i) =>
        run(`product-${i}`, { name: `repo-${i}` }),
      ),
    );

    expect(results.filter((result) => result.ok)).toHaveLength(
      EXTENSION_REPOSITORY_CREATION_LIMIT,
    );
  });
});

describe("the log of a failed query", () => {
  test.each([
    ["reading the identity", { identity: failedQuery() }],
    [
      "reading the template",
      { throws: ["prepare"] as const, failure: failedQuery() },
    ],
    [
      "creating the repository",
      { throws: ["create"] as const, failure: failedQuery() },
    ],
    [
      "linking the repository",
      { throws: ["link"] as const, failure: failedQuery() },
    ],
  ])("keeps its values out when %s throws it", async (_step, options) => {
    const { run, logs } = setUp(options);

    await run("product-a", { name: "blog-extension" });

    expect(logs.join("\n")).not.toContain("SECRET");
  });
});
