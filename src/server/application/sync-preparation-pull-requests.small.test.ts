import { describe, expect, test } from "bun:test";

import type { PreparationChange } from "@/server/application/ports/preparation-records";
import type { PullRequestState } from "@/server/application/ports/pull-request-host";
import { createSyncPreparationPullRequests } from "@/server/application/sync-preparation-pull-requests";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

const NOW = new Date("2026-12-07T09:00:00.000Z");

function inReview(
  id: string,
  overrides: Partial<Preparation> = {},
): Preparation {
  return {
    ...newAttempt({
      id,
      repository: { githubId: "R_1", fullName: "acme/web" },
      trigger: "auto",
      baseSha: "a".repeat(40),
      now: NOW,
    }),
    state: "in_review",
    branch: "chore/afk-config",
    prNumber: 7,
    prUrl: "https://github.com/acme/web/pull/7",
    ...overrides,
  };
}

type Options = {
  readonly rows?: readonly Preparation[];
  /** 番号ごとの PR の状態。ない番号は、読めなかったものとする。 */
  readonly states?: Readonly<Record<number, PullRequestState>>;
  /** 書き換えを断る試みの ID。ほかの操作が先に状態を変えた場合の偽物。 */
  readonly rejectedUpdates?: readonly string[];
};

function setUp(options: Options = {}) {
  const read: [string, number][] = [];
  const updates: [string, string, PreparationChange][] = [];
  const forgotten: string[] = [];
  const cleared: string[] = [];
  const asked = { count: 0 };
  const sync = createSyncPreparationPullRequests({
    preparations: {
      list: () => options.rows ?? [inReview("p1")],
      update: (id, from, change) => {
        updates.push([id, from, change]);
        return !options.rejectedUpdates?.includes(id);
      },
    },
    pullRequests: {
      state: async (fullName, number) => {
        read.push([fullName, number]);
        return options.states?.[number];
      },
    },
    configs: {
      forget: (repository) => {
        forgotten.push(repository);
      },
    },
    blocks: {
      clearConfig: (repository) => {
        cleared.push(repository);
      },
    },
    clock: { now: () => NOW },
    onMayStart: () => {
      asked.count += 1;
    },
  });
  return { sync, read, updates, forgotten, cleared, asked };
}

const MERGED: Options = { states: { 7: "merged" } };
const CLOSED: Options = { states: { 7: "closed" } };

describe("createSyncPreparationPullRequests", () => {
  test("reads the pull request of each attempt in review", async () => {
    const { sync, read } = setUp({
      rows: [
        inReview("p1"),
        inReview("p2", { state: "awaiting_approval", prNumber: null }),
        inReview("p3", { fullName: "acme/api", prNumber: 9 }),
      ],
    });

    await sync();

    expect(read).toEqual([
      ["acme/web", 7],
      ["acme/api", 9],
    ]);
  });

  test("skips an attempt in review without a pull request number", async () => {
    const { sync, read } = setUp({
      rows: [inReview("p1", { prNumber: null })],
    });

    await sync();

    expect(read).toEqual([]);
  });

  test("marks the attempt done when the pull request was merged", async () => {
    const { sync, updates } = setUp(MERGED);

    await sync();

    expect(updates).toEqual([
      ["p1", "in_review", { state: "done", finishedAt: NOW, updatedAt: NOW }],
    ]);
  });

  test("forgets the config read of the repository when merged", async () => {
    const { sync, forgotten } = setUp(MERGED);

    await sync();

    expect(forgotten).toEqual(["acme/web"]);
  });

  test("clears the config marks of the repository when merged", async () => {
    const { sync, cleared } = setUp(MERGED);

    await sync();

    expect(cleared).toEqual(["acme/web"]);
  });

  test("asks for a start check when merged", async () => {
    const { sync, asked } = setUp(MERGED);

    await sync();

    expect(asked.count).toBe(1);
  });

  test("dismisses the attempt when the pull request was closed", async () => {
    const { sync, updates } = setUp(CLOSED);

    await sync();

    expect(updates).toEqual([
      [
        "p1",
        "in_review",
        { state: "dismissed", finishedAt: NOW, updatedAt: NOW },
      ],
    ]);
  });

  test("keeps the config read and the marks when closed", async () => {
    const { sync, forgotten, cleared, asked } = setUp(CLOSED);

    await sync();

    expect({ forgotten, cleared, asked: asked.count }).toEqual({
      forgotten: [],
      cleared: [],
      asked: 0,
    });
  });

  test.each<[string, Options]>([
    ["open", { states: { 7: "open" } }],
    ["unreadable", { states: {} }],
  ])(
    "leaves the attempt as it is when the pull request is %s",
    async (_case, options) => {
      const { sync, updates } = setUp(options);

      await sync();

      expect(updates).toEqual([]);
    },
  );

  test("does nothing more when another operation changed the attempt first", async () => {
    const { sync, forgotten, cleared, asked } = setUp({
      ...MERGED,
      rejectedUpdates: ["p1"],
    });

    await sync();

    expect({ forgotten, cleared, asked: asked.count }).toEqual({
      forgotten: [],
      cleared: [],
      asked: 0,
    });
  });
});
