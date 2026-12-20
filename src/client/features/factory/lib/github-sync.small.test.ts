import { describe, expect, test } from "bun:test";

import {
  githubSyncAvailable,
  githubSyncSummary,
  githubSyncTooltip,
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
