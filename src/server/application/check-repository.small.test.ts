import { describe, expect, test } from "bun:test";

import { createCheckRepository } from "@/server/application/check-repository";
import type {
  FoundRepository,
  GithubAnswer,
} from "@/server/application/ports/github-repositories";
import type { RepositoryRow } from "@/server/application/ports/product-repository";
import type { RepositoryCheck } from "@/server/domain/github-cache";
import type { GithubRepository } from "@/server/domain/repository-access";

const NOW = new Date("2026-12-05T09:00:00.000Z");
const FIVE_MINUTES_AGO = new Date(NOW.getTime() - 5 * 60_000);
const ELEVEN_MINUTES_AGO = new Date(NOW.getTime() - 11 * 60_000);

const ROW: RepositoryRow = {
  id: "row",
  productId: "p",
  fullName: "acme/old",
  githubId: "R_1",
  lastCheck: null,
};

const REPOSITORY: GithubRepository = {
  githubId: "R_1",
  fullName: "acme/new",
  isPrivate: false,
  isArchived: false,
  permission: "WRITE",
  owner: { kind: "organization", login: "acme", viewerIsMember: true },
};

function found(
  repository: GithubRepository | null,
): GithubAnswer<FoundRepository> {
  return { ok: true, value: { viewerLogin: "kumo-labs", repository } };
}

// 保存した行と GitHub の答えを決めて組み立て、問い合わせと書き込みを記録する。
// `row` に undefined を渡すと、保存した行がないことになる。分割代入の既定値は undefined でも効くので、キーの有無で見分ける。
function setUp(
  options: {
    row?: RepositoryRow | undefined;
    answer?: GithubAnswer<FoundRepository>;
  } = {},
) {
  const row = "row" in options ? options.row : ROW;
  const answer = options.answer ?? found(REPOSITORY);
  const asked: string[] = [];
  const recorded: unknown[] = [];
  const check = createCheckRepository({
    products: {
      findRepository: () => row,
      recordRepositoryCheck: (id, record) => {
        recorded.push([id, record]);
      },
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
    clock: { now: () => NOW },
  });
  return { check, asked, recorded };
}

function withCheck(lastCheck: RepositoryCheck): RepositoryRow {
  return { ...ROW, lastCheck };
}

describe("createCheckRepository", () => {
  test("uses a fresh ok result without asking GitHub", async () => {
    const world = setUp({
      row: withCheck({ result: "ok", checkedAt: FIVE_MINUTES_AGO }),
    });

    await world.check("p", "acme/old");

    expect(world.asked).toEqual([]);
  });

  test("answers the stored name for a fresh ok result", async () => {
    const world = setUp({
      row: withCheck({ result: "ok", checkedAt: FIVE_MINUTES_AGO }),
    });

    expect(await world.check("p", "acme/old")).toEqual({
      kind: "allowed",
      fullName: "acme/old",
      githubId: "R_1",
    });
  });

  test("asks GitHub despite a fresh ok result when told not to reuse it", async () => {
    const world = setUp({
      row: withCheck({ result: "ok", checkedAt: FIVE_MINUTES_AGO }),
    });

    await world.check("p", "acme/old", { reuse: false });

    expect(world.asked).toEqual(["id:R_1"]);
  });

  test.each<[string, RepositoryCheck]>([
    ["stale ok", { result: "ok", checkedAt: ELEVEN_MINUTES_AGO }],
    ["fresh denial", { result: "no_push", checkedAt: FIVE_MINUTES_AGO }],
  ])("asks GitHub again (%s)", async (_case, lastCheck) => {
    const world = setUp({ row: withCheck(lastCheck) });

    await world.check("p", "acme/old");

    expect(world.asked).toEqual(["id:R_1"]);
  });

  test.each<[string, string | null, RepositoryRow | undefined]>([
    ["row without an id", "p", { ...ROW, githubId: null }],
    ["unknown row", "p", undefined],
    ["item without a product", null, undefined],
  ])("asks GitHub by name (%s)", async (_case, productId, row) => {
    const world = setUp({ row });

    await world.check(productId, "acme/old");

    expect(world.asked).toEqual(["name:acme/old"]);
  });

  test("answers GitHub's current name for an allowed repository", async () => {
    const world = setUp();

    expect(await world.check("p", "acme/old")).toEqual({
      kind: "allowed",
      fullName: "acme/new",
      githubId: "R_1",
    });
  });

  test("records the ok result with the id and the current name", async () => {
    const world = setUp();

    await world.check("p", "acme/old");

    expect(world.recorded).toEqual([
      [
        "row",
        {
          check: { result: "ok", checkedAt: NOW },
          identity: { githubId: "R_1", fullName: "acme/new" },
        },
      ],
    ]);
  });

  test("answers the reason for a repository the rule denies", async () => {
    const world = setUp({ answer: found({ ...REPOSITORY, isArchived: true }) });

    expect(await world.check("p", "acme/old")).toEqual({
      kind: "denied",
      reason: "archived",
    });
  });

  test("records a denial without the identity", async () => {
    const world = setUp({
      answer: found({ ...REPOSITORY, permission: "READ" }),
    });

    await world.check("p", "acme/old");

    expect(world.recorded).toEqual([
      ["row", { check: { result: "no_push", checkedAt: NOW }, identity: null }],
    ]);
  });

  test("answers not found for a repository GitHub does not know", async () => {
    const world = setUp({ answer: found(null) });

    expect(await world.check("p", "acme/old")).toEqual({
      kind: "denied",
      reason: "not_found",
    });
  });

  test("records not found", async () => {
    const world = setUp({ answer: found(null) });

    await world.check("p", "acme/old");

    expect(world.recorded).toEqual([
      [
        "row",
        { check: { result: "not_found", checkedAt: NOW }, identity: null },
      ],
    ]);
  });

  test("records nothing without a stored row", async () => {
    const world = setUp({ row: undefined });

    await world.check("p", "acme/old");

    expect(world.recorded).toEqual([]);
  });

  test("answers the gh failure", async () => {
    const world = setUp({ answer: { ok: false, failure: "gh_timeout" } });

    expect(await world.check("p", "acme/old")).toEqual({
      kind: "failed",
      failure: "gh_timeout",
    });
  });

  test("records nothing when gh fails", async () => {
    const world = setUp({ answer: { ok: false, failure: "gh_timeout" } });

    await world.check("p", "acme/old");

    expect(world.recorded).toEqual([]);
  });
});
