import { describe, expect, test } from "bun:test";

import {
  githubSyncAvailable,
  githubSyncProgress,
  githubSyncSummary,
  githubSyncTooltip,
  githubSyncWait,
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
    ...overrides,
  };
}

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
      failed: false,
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
        pullRequests: read({
          reading: true,
          held: true,
          lastReadAt: null,
          failed: true,
        }),
      },
      { issues: true, pullRequests: false },
    );
    expect(summary).toEqual({
      reading: false,
      held: false,
      lastSyncedAt: "2026-12-18T11:05:00.000Z",
      failed: false,
    });
  });

  test("has nothing to tell while both kinds are off", () => {
    const summary = githubSyncSummary(
      {
        issues: read({ reading: true, held: true, failed: true }),
        pullRequests: read({ reading: true, held: true, failed: true }),
      },
      { issues: false, pullRequests: false },
    );
    expect(summary).toEqual({
      reading: false,
      held: false,
      lastSyncedAt: null,
      failed: false,
    });
  });

  test("tells a read in progress and a failed round of a kind that is on", () => {
    const summary = githubSyncSummary(
      { issues: read({ reading: true }), pullRequests: read({ failed: true }) },
      BOTH,
    );
    expect(summary.reading).toBe(true);
    expect(summary.failed).toBe(true);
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

describe("githubSyncTooltip", () => {
  const summary = {
    reading: false,
    held: false,
    lastSyncedAt: "2026-12-18T11:07:00.000Z",
    failed: false,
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

  test("adds a line for the repositories it could not read", () => {
    expect(githubSyncTooltip({ ...summary, failed: true }, false, NOW)).toEqual(
      [
        "最後の同期: 3分前",
        "同期できなかったリポジトリがあります。理由はサーバーのログにあります。",
      ],
    );
  });

  test("adds a line while the hold keeps the sync waiting", () => {
    expect(
      githubSyncTooltip({ ...summary, held: true, failed: true }, false, NOW),
    ).toEqual([
      "最後の同期: 3分前",
      "新しい作業を止めているので、止めが解けてから同期します",
      "同期できなかったリポジトリがあります。理由はサーバーのログにあります。",
    ]);
  });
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
        pullRequests: read({ reading: true, failed: true }),
      }),
    ).toEqual({ done: true, failed: false });
  });

  test("tells a failure of the read after the answer", () => {
    expect(
      githubSyncProgress(WAIT, {
        issues: read({ lastReadAt: LATER, failed: true }),
        pullRequests: read(),
      }),
    ).toEqual({ done: true, failed: true });
  });

  test("is not done while the state is from before the answer", () => {
    expect(
      githubSyncProgress(WAIT, {
        issues: read({ failed: true }),
        pullRequests: read(),
      }),
    ).toEqual({ done: false, failed: false });
    expect(
      githubSyncProgress(WAIT, {
        issues: read({ lastReadAt: "2026-12-18T11:00:00.000Z" }),
        pullRequests: read(),
      }),
    ).toEqual({ done: false, failed: false });
  });

  test("is not done while the kind is still reading", () => {
    expect(
      githubSyncProgress(WAIT, {
        issues: read({ reading: true, lastReadAt: LATER }),
        pullRequests: read(),
      }),
    ).toEqual({ done: false, failed: false });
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
          issues: read({ enabled: false, failed: true }),
          pullRequests: read({ held: true, lastReadAt: null }),
        },
      ),
    ).toEqual({ done: true, failed: false });
  });
});
