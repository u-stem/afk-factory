import { describe, expect, test } from "bun:test";

import {
  githubSyncAvailable,
  githubSyncFailureToast,
  githubSyncProgress,
  githubSyncPullText,
  githubSyncSummary,
  githubSyncTooltip,
  githubSyncWait,
  TOOLTIP_FAILURE_LIMIT,
} from "@/client/features/factory/lib/github-sync";
import type { GithubIntake } from "@/shared/api-types";

const NOW = Date.parse("2026-12-18T11:10:00.000Z");

function read(overrides: Partial<GithubIntake["issues"]> = {}) {
  return {
    enabled: true,
    reading: false,
    held: false,
    lastReadAt: "2026-12-18T11:05:00.000Z",
    failed: false,
    failures: [],
    ...overrides,
  };
}

type Failure = GithubIntake["issues"]["failures"][number];

function repo(name: string, reason: Failure["reason"] = "gh_network"): Failure {
  return { target: "repository", name, reason };
}

// 読めなかった種類。`failed` と `failures` を、サーバーと同じく揃える。
function failedRead(
  failures: readonly Failure[],
  overrides: Partial<GithubIntake["issues"]> = {},
) {
  return read({ failed: true, failures: [...failures], ...overrides });
}

const BLOG = repo("acme/blog");

const BOTH = { issues: true, pullRequests: true };

describe("githubSyncAvailable", () => {
  test("is available while either setting is on", () => {
    expect(githubSyncAvailable({ issues: true, pullRequests: false })).toBe(
      true,
    );
    expect(githubSyncAvailable({ issues: false, pullRequests: true })).toBe(
      true,
    );
  });

  test("is not available while both settings are off", () => {
    expect(githubSyncAvailable({ issues: false, pullRequests: false })).toBe(
      false,
    );
  });
});

describe("githubSyncSummary", () => {
  test("takes the older time of the two kinds", () => {
    const summary = githubSyncSummary(
      {
        issues: read({ lastReadAt: "2026-12-18T11:07:00.000Z" }),
        pullRequests: read({ lastReadAt: "2026-12-18T11:05:00.000Z" }),
      },
      BOTH,
    );
    expect(summary).toEqual({
      reading: false,
      held: false,
      lastSyncedAt: "2026-12-18T11:05:00.000Z",
      failures: [],
    });
  });

  test("has no time while a kind that is on has not been read yet", () => {
    const summary = githubSyncSummary(
      { issues: read(), pullRequests: read({ lastReadAt: null }) },
      BOTH,
    );
    expect(summary.lastSyncedAt).toBeNull();
  });

  test("leaves out the kinds that are off", () => {
    const summary = githubSyncSummary(
      {
        issues: read(),
        pullRequests: failedRead([BLOG], {
          reading: true,
          held: true,
          lastReadAt: null,
        }),
      },
      { issues: true, pullRequests: false },
    );
    expect(summary).toEqual({
      reading: false,
      held: false,
      lastSyncedAt: "2026-12-18T11:05:00.000Z",
      failures: [],
    });
  });

  test("has nothing to tell while both kinds are off", () => {
    const summary = githubSyncSummary(
      {
        issues: failedRead([BLOG], { reading: true, held: true }),
        pullRequests: failedRead([BLOG], { reading: true, held: true }),
      },
      { issues: false, pullRequests: false },
    );
    expect(summary).toEqual({
      reading: false,
      held: false,
      lastSyncedAt: null,
      failures: [],
    });
  });

  test("tells a read in progress and a failed round of a kind that is on", () => {
    const summary = githubSyncSummary(
      { issues: read({ reading: true }), pullRequests: failedRead([BLOG]) },
      BOTH,
    );
    expect(summary.reading).toBe(true);
    expect(summary.failures).toEqual([BLOG]);
  });

  test("puts together what the two kinds could not read, once each", () => {
    const shop = repo("acme/shop", "repository_unreadable");
    const product: Failure = {
      target: "product",
      name: "Blog",
      reason: "label_prefix_invalid",
    };
    const summary = githubSyncSummary(
      {
        issues: failedRead([product, BLOG]),
        pullRequests: failedRead([product, BLOG, shop]),
      },
      BOTH,
    );
    expect(summary.failures).toEqual([product, BLOG, shop]);
  });

  test("tells a kind that waits for the hold to end", () => {
    const summary = githubSyncSummary(
      { issues: read({ held: true }), pullRequests: read() },
      BOTH,
    );
    expect(summary.held).toBe(true);
    expect(summary.reading).toBe(false);
  });
});

describe("githubSyncPullText", () => {
  const summary = {
    reading: false,
    held: false,
    lastSyncedAt: "2026-12-18T11:07:00.000Z",
    failures: [],
  };

  test.each([
    ["the last sync", summary, false, "最後の同期: 3分前"],
    [
      "that there was none yet",
      { ...summary, lastSyncedAt: null },
      false,
      "まだ同期していません",
    ],
    ["the sync that goes on", summary, true, "同期しています"],
    [
      "that a pull does not read while the work is held",
      { ...summary, held: true },
      false,
      "新しい作業を止めているので、止めが解けてから同期します",
    ],
    [
      "the sync that goes on while one kind is held",
      { ...summary, held: true },
      true,
      "同期しています",
    ],
  ])("tells %s", (_name, given, syncing, expected) => {
    expect(githubSyncPullText(given, syncing, NOW)).toBe(expected);
  });
});

describe("githubSyncTooltip", () => {
  const summary = {
    reading: false,
    held: false,
    lastSyncedAt: "2026-12-18T11:07:00.000Z",
    failures: [],
  };

  test("tells the last sync in minutes ago", () => {
    expect(githubSyncTooltip(summary, false, NOW)).toEqual([
      "最後の同期: 3分前",
    ]);
  });

  test("tells a sync under a minute ago as just now", () => {
    expect(
      githubSyncTooltip(
        { ...summary, lastSyncedAt: "2026-12-18T11:09:30.000Z" },
        false,
        NOW,
      ),
    ).toEqual(["最後の同期: たった今"]);
  });

  test("tells that it has not synced yet", () => {
    expect(
      githubSyncTooltip({ ...summary, lastSyncedAt: null }, false, NOW),
    ).toEqual(["まだ同期していません"]);
  });

  test("tells a pressed sync in progress", () => {
    expect(githubSyncTooltip(summary, true, NOW)).toEqual(["同期しています"]);
  });

  test("tells what it could not read and why", () => {
    expect(
      githubSyncTooltip(
        {
          ...summary,
          failures: [
            BLOG,
            {
              target: "product",
              name: "Blog",
              reason: "label_prefix_invalid",
            },
          ],
        },
        false,
        NOW,
      ),
    ).toEqual([
      "最後の同期: 3分前",
      "同期できなかったものが2件あります",
      "acme/blog: GitHub に接続できません",
      "プロダクト「Blog」: ラベルの接頭辞が決まりに合わないので、読んでいません",
    ]);
  });

  test("shows the first three and counts the rest", () => {
    const failures = ["a", "b", "c", "d", "e"].map((name) =>
      repo(`acme/${name}`, "not_reached"),
    );
    expect(githubSyncTooltip({ ...summary, failures }, false, NOW)).toEqual([
      "最後の同期: 3分前",
      "同期できなかったものが5件あります",
      "acme/a: 問い合わせの回数が上限に達したので、この回は読んでいません",
      "acme/b: 問い合わせの回数が上限に達したので、この回は読んでいません",
      "acme/c: 問い合わせの回数が上限に達したので、この回は読んでいません",
      "ほか2件",
    ]);
  });

  test("shows every line without counting the rest when there are as many as the limit", () => {
    const failures = Array.from({ length: TOOLTIP_FAILURE_LIMIT }, (_, index) =>
      repo(`acme/r${index}`),
    );
    const lines = githubSyncTooltip({ ...summary, failures }, false, NOW);
    expect(lines).toHaveLength(2 + TOOLTIP_FAILURE_LIMIT);
    expect(lines.at(-1)).toBe(
      `acme/r${TOOLTIP_FAILURE_LIMIT - 1}: GitHub に接続できません`,
    );
  });

  test("adds a line while the hold keeps the sync waiting", () => {
    expect(
      githubSyncTooltip(
        { ...summary, held: true, failures: [BLOG] },
        false,
        NOW,
      ),
    ).toEqual([
      "最後の同期: 3分前",
      "新しい作業を止めているので、止めが解けてから同期します",
      "同期できなかったものが1件あります",
      "acme/blog: GitHub に接続できません",
    ]);
  });
});

describe("githubSyncFailureToast", () => {
  test("says that something could not be read without a count and points at the tooltip", () => {
    expect(githubSyncFailureToast([BLOG, repo("acme/shop")], false)).toBe(
      "同期できなかったものがあります。どこが、なぜ読めなかったかは、「同期」のツールチップに出ます。",
    );
  });

  // スマホの幅では、ツールチップが出ない。
  test.each([
    [
      "one",
      [BLOG],
      "同期できなかったものがあります。acme/blog: GitHub に接続できません",
    ],
    [
      "more",
      [BLOG, repo("acme/shop"), repo("acme/docs")],
      "同期できなかったものがあります。acme/blog: GitHub に接続できません、ほか2件",
    ],
  ])("tells the reason itself on a phone for %s", (_, failures, expected) => {
    expect(githubSyncFailureToast(failures, true)).toBe(expected);
  });

  test.each([true, false])(
    "says nothing when everything was read (phone: %p)",
    (phone) => {
      expect(githubSyncFailureToast([], phone)).toBeNull();
    },
  );
});

describe("githubSyncWait", () => {
  test("waits for the kinds that the answer reads, from the time it answered", () => {
    expect(
      githubSyncWait({
        issues: read({ reading: true }),
        pullRequests: read({ reading: true, lastReadAt: null }),
      }),
    ).toEqual({ issues: "2026-12-18T11:05:00.000Z", pullRequests: null });
  });

  test("does not wait for a kind that is off, waits for the hold, or is not read", () => {
    expect(
      githubSyncWait({
        issues: read({ enabled: false, reading: true }),
        pullRequests: read({ held: true }),
      }),
    ).toEqual({});
  });
});

describe("githubSyncProgress", () => {
  const WAIT = { issues: "2026-12-18T11:05:00.000Z" };
  const LATER = "2026-12-18T11:06:00.000Z";

  test("is done once a waited kind has read after the answer", () => {
    expect(
      githubSyncProgress(WAIT, {
        issues: read({ lastReadAt: LATER }),
        pullRequests: failedRead([BLOG], { reading: true }),
      }),
    ).toEqual({ done: true, failures: [] });
  });

  test("tells a failure of the read after the answer", () => {
    expect(
      githubSyncProgress(WAIT, {
        issues: failedRead([BLOG], { lastReadAt: LATER }),
        pullRequests: read(),
      }),
    ).toEqual({ done: true, failures: [BLOG] });
  });

  test("is not done while the state is from before the answer", () => {
    expect(
      githubSyncProgress(WAIT, {
        issues: failedRead([BLOG]),
        pullRequests: read(),
      }),
    ).toEqual({ done: false, failures: [] });
    expect(
      githubSyncProgress(WAIT, {
        issues: read({ lastReadAt: "2026-12-18T11:00:00.000Z" }),
        pullRequests: read(),
      }),
    ).toEqual({ done: false, failures: [] });
  });

  test("is not done while the kind is still reading", () => {
    expect(
      githubSyncProgress(WAIT, {
        issues: read({ reading: true, lastReadAt: LATER }),
        pullRequests: read(),
      }),
    ).toEqual({ done: false, failures: [] });
  });

  test("waits for the first read of a kind that had not been read", () => {
    const wait = { pullRequests: null };
    expect(
      githubSyncProgress(wait, {
        issues: read(),
        pullRequests: read({ lastReadAt: null }),
      }).done,
    ).toBe(false);
    expect(
      githubSyncProgress(wait, { issues: read(), pullRequests: read() }).done,
    ).toBe(true);
  });

  test("stops waiting for a kind that was turned off or waits for the hold", () => {
    expect(
      githubSyncProgress(
        { issues: WAIT.issues, pullRequests: null },
        {
          issues: failedRead([BLOG], { enabled: false }),
          pullRequests: read({ held: true, lastReadAt: null }),
        },
      ),
    ).toEqual({ done: true, failures: [] });
  });
});
