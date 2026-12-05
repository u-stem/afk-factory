import { describe, expect, test } from "bun:test";

import { createListRepositoryCandidates } from "@/server/application/list-repository-candidates";
import type {
  GithubAnswer,
  ViewerRepositories,
} from "@/server/application/ports/github-repositories";
import type { CachedCandidates } from "@/server/application/ports/repository-candidate-cache";
import type { GithubRepository } from "@/server/domain/repository-access";

const NOW = new Date("2026-12-05T09:00:00.000Z");
const TEN_MINUTES_MS = 10 * 60 * 1000;

const WEB: GithubRepository = {
  githubId: "R_1",
  fullName: "acme/web",
  isPrivate: true,
  isArchived: false,
  permission: "WRITE",
  owner: { kind: "organization", login: "acme", viewerIsMember: true },
};

const READ_ONLY: GithubRepository = {
  ...WEB,
  githubId: "R_2",
  fullName: "acme/docs",
  permission: "READ",
};

const CACHED_CANDIDATES = [
  { githubId: "R_9", fullName: "acme/old", isPrivate: false },
];

function cachedAgo(ms: number): CachedCandidates {
  return {
    fetchedAt: new Date(NOW.getTime() - ms),
    candidates: CACHED_CANDIDATES,
  };
}

function setUp({
  cached,
  answer = {
    ok: true,
    value: {
      viewerLogin: "kumo-labs",
      repositories: [WEB, READ_ONLY],
      truncated: false,
    },
  },
}: {
  cached?: CachedCandidates | undefined;
  answer?: GithubAnswer<ViewerRepositories>;
} = {}) {
  const written: CachedCandidates[] = [];
  const errors: unknown[] = [];
  const asked = { count: 0 };
  const list = createListRepositoryCandidates({
    cache: {
      read: () => cached,
      write: (value) => {
        written.push(value);
      },
    },
    github: {
      listViewerRepositories: async () => {
        asked.count += 1;
        return answer;
      },
    },
    clock: { now: () => NOW },
    onError: (error) => {
      errors.push(error);
    },
  });
  return { list, written, errors, asked };
}

const FRESH = {
  ok: true,
  value: { viewerLogin: "kumo-labs", repositories: [WEB], truncated: false },
} as const;

describe("createListRepositoryCandidates", () => {
  test("returns the cached list while it is younger than ten minutes", async () => {
    const world = setUp({ cached: cachedAgo(TEN_MINUTES_MS - 1) });

    expect(await world.list({ refresh: false })).toEqual({
      ok: true,
      value: cachedAgo(TEN_MINUTES_MS - 1),
    });
  });

  test("does not ask GitHub for a fresh cached list", async () => {
    const world = setUp({ cached: cachedAgo(0) });

    await world.list({ refresh: false });

    expect(world.asked.count).toBe(0);
  });

  test.each<[string, CachedCandidates | undefined, boolean]>([
    ["nothing cached", undefined, false],
    ["exactly ten minutes old", cachedAgo(TEN_MINUTES_MS), false],
    ["refresh requested", cachedAgo(0), true],
  ])("asks GitHub again (%s)", async (_case, cached, refresh) => {
    const world = setUp({ cached, answer: FRESH });

    await world.list({ refresh });

    expect(world.asked.count).toBe(1);
  });

  test("keeps only the repositories the rule allows, with the time it read them", async () => {
    const world = setUp();

    expect(await world.list({ refresh: false })).toEqual({
      ok: true,
      value: {
        fetchedAt: NOW,
        candidates: [
          { githubId: "R_1", fullName: "acme/web", isPrivate: true },
        ],
      },
    });
  });

  test("replaces the cached list with what it read", async () => {
    const world = setUp({ cached: cachedAgo(0), answer: FRESH });

    await world.list({ refresh: true });

    expect(world.written).toEqual([
      {
        fetchedAt: NOW,
        candidates: [
          { githubId: "R_1", fullName: "acme/web", isPrivate: true },
        ],
      },
    ]);
  });

  test("returns the gh failure", async () => {
    const world = setUp({ answer: { ok: false, failure: "gh_network" } });

    expect(await world.list({ refresh: false })).toEqual({
      ok: false,
      failure: "gh_network",
    });
  });

  test("keeps the cached list when gh fails", async () => {
    const world = setUp({
      cached: cachedAgo(TEN_MINUTES_MS),
      answer: { ok: false, failure: "gh_network" },
    });

    await world.list({ refresh: false });

    expect(world.written).toEqual([]);
  });

  test("logs that the list was cut off at the page cap", async () => {
    const world = setUp({
      answer: { ok: true, value: { ...FRESH.value, truncated: true } },
    });

    await world.list({ refresh: false });

    expect(String(world.errors[0])).toContain(
      "the repository list was cut off",
    );
  });

  test("logs nothing for a list read to the end", async () => {
    const world = setUp({ answer: FRESH });

    await world.list({ refresh: false });

    expect(world.errors).toEqual([]);
  });

  test("still returns a list that was cut off", async () => {
    const world = setUp({
      answer: { ok: true, value: { ...FRESH.value, truncated: true } },
    });

    expect(await world.list({ refresh: false })).toEqual({
      ok: true,
      value: {
        fetchedAt: NOW,
        candidates: [
          { githubId: "R_1", fullName: "acme/web", isPrivate: true },
        ],
      },
    });
  });
});
