import { describe, expect, test } from "bun:test";

import { createRestoreRepository } from "@/server/application/restore-repository";
import type { GithubRepository } from "@/server/domain/repository-access";

const NOW = new Date("2026-12-05T09:00:00.000Z");

const REPOSITORY: GithubRepository = {
  githubId: "R_1",
  fullName: "acme/blog-web",
  isPrivate: false,
  isArchived: false,
  permission: "WRITE",
  owner: { kind: "organization", login: "acme", viewerIsMember: true },
};

function setUp(repository: GithubRepository | null = REPOSITORY) {
  const asked: string[] = [];
  // CI を確かめたリポジトリの名前。
  const ciChecked: string[] = [];
  // 着手の確かめを頼んだ回数。
  const mayStart = { count: 0 };
  const answer = {
    ok: true,
    value: { viewerLogin: "me", repository },
  } as const;
  const restoreRepository = createRestoreRepository({
    repository: {
      findById: () => ({
        id: "product-a",
        name: "ブログ",
        createdAt: NOW,
        updatedAt: NOW,
        repositories: [],
        workItemCount: 0,
      }),
      addRepository: () => "added",
    },
    github: {
      findById: async (githubId) => {
        asked.push(`id:${githubId}`);
        return answer;
      },
      findByName: async (fullName) => {
        asked.push(`name:${fullName}`);
        return answer;
      },
    },
    checkCiExposure: async (target) => {
      ciChecked.push(target.fullName);
      return { kind: "clear" };
    },
    clock: { now: () => NOW },
    idGenerator: { generate: () => "repository-b" },
    onMayStart: () => {
      mayStart.count += 1;
    },
  });
  return { restoreRepository, asked, ciChecked, mayStart };
}

describe("createRestoreRepository", () => {
  test("returns ok after registering it again", async () => {
    const { restoreRepository } = setUp();

    expect(await restoreRepository("product-a", { githubId: "R_1" })).toEqual({
      ok: true,
    });
  });

  test.each([
    ["by id", { githubId: "R_1" }, "id:R_1"],
    [
      "by name for a row without an id",
      { fullName: "acme/blog-web" },
      "name:acme/blog-web",
    ],
  ])(
    "checks GitHub again before restoring (%s)",
    async (_case, input, call) => {
      const { restoreRepository, asked } = setUp();

      await restoreRepository("product-a", input);

      expect(asked).toEqual([call]);
    },
  );

  test("refuses a repository that is gone since it was removed", async () => {
    const { restoreRepository } = setUp(null);

    expect(await restoreRepository("product-a", { githubId: "R_1" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "repository", code: "not_found" }],
    });
  });

  test("checks the CI of the restored repository", async () => {
    const { restoreRepository, ciChecked } = setUp();

    await restoreRepository("product-a", { githubId: "R_1" });

    expect(ciChecked).toEqual(["acme/blog-web"]);
  });

  test("asks for a start check after registering it again", async () => {
    const { restoreRepository, mayStart } = setUp();

    await restoreRepository("product-a", { githubId: "R_1" });

    expect(mayStart.count).toBe(1);
  });

  test("does not ask for a start check when it cannot register it again", async () => {
    const { restoreRepository, mayStart } = setUp(null);

    await restoreRepository("product-a", { githubId: "R_1" });

    expect(mayStart.count).toBe(0);
  });
});
