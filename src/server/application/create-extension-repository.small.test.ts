import { describe, expect, test } from "bun:test";

import { createCreateExtensionRepository } from "@/server/application/create-extension-repository";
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
};

// プロダクト、gh の答え、push の結果、結んだ結果を決めて組み立てる。呼ばれた順と引数を記録する。
// `stored` に undefined を明示したときは、プロダクトがないことにする。既定値の構文では、undefined が既定値に替わるため。
function setUp(options: Options = {}) {
  const {
    created = { ok: true, fullName: "kumo-labs/blog-extension" },
    pushed = { ok: true },
    byName = found(CREATED),
    linked = { ok: true },
  } = options;
  const stored = "stored" in options ? options.stored : PRODUCT;
  const events: string[] = [];
  const logs: string[] = [];
  const linkCalls: Parameters<SetProductExtension>[] = [];
  const state = { now: NOW };
  const run = createCreateExtensionRepository({
    products: { findById: () => stored },
    creator: {
      createPrivate: async (argument) => {
        events.push(`create ${argument}`);
        return created;
      },
    },
    github: {
      findByName: async (fullName) => {
        events.push(`find ${fullName}`);
        return byName;
      },
    },
    template: {
      push: async (fullName) => {
        events.push(`push ${fullName}`);
        return pushed;
      },
    },
    link: async (...call) => {
      events.push("link");
      linkCalls.push(call);
      return linked;
    },
    clock: { now: () => state.now },
    log: (message) => logs.push(message),
  });
  return { run, events, logs, linkCalls, state };
}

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
        run("product-a", { name: `repo-${i}` }),
      ),
    );

    expect(results.filter((result) => result.ok)).toHaveLength(
      EXTENSION_REPOSITORY_CREATION_LIMIT,
    );
  });
});
