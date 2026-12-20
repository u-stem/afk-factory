import { describe, expect, test } from "bun:test";

import {
  createGithubIntakeStatus,
  createReadGithubNow,
  type IntakeReadOutcome,
} from "@/server/application/github-intake-status";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";

const NOW = new Date("2026-12-18T09:00:00.000Z");

function settingsOf(issueIntake: boolean, pullRequestReview: boolean) {
  return {
    get: () => ({
      ...DEFAULT_FACTORY_SETTINGS,
      issueIntake,
      pullRequestReview,
    }),
  };
}

function statusOf(issueIntake = true, pullRequestReview = true) {
  return createGithubIntakeStatus({
    settings: settingsOf(issueIntake, pullRequestReview),
    clock: { now: () => NOW },
  });
}

// 外から終えられる、読む1回。
function deferred() {
  let finish: (outcome: IntakeReadOutcome) => void = () => {};
  const promise = new Promise<IntakeReadOutcome>((resolve) => {
    finish = resolve;
  });
  return { read: () => promise, finish };
}

describe("createGithubIntakeStatus", () => {
  test("has not read anything before the first round", () => {
    expect(statusOf(true, false).view()).toEqual({
      issues: {
        enabled: true,
        reading: false,
        lastReadAt: null,
        failed: false,
      },
      pullRequests: {
        enabled: false,
        reading: false,
        lastReadAt: null,
        failed: false,
      },
    });
  });

  test("reads as reading from the request until the round ends", async () => {
    const status = statusOf();
    const round = deferred();
    const run = status.track("issues", round.read);

    status.requested("issues");
    expect(status.view().issues.reading).toBe(true);
    const done = run();
    expect(status.view().issues.reading).toBe(true);
    round.finish("read");
    await done;

    expect(status.view().issues).toEqual({
      enabled: true,
      reading: false,
      lastReadAt: NOW,
      failed: false,
    });
    expect(status.view().pullRequests.lastReadAt).toBeNull();
  });

  test("keeps a request that came while a round runs", async () => {
    const status = statusOf();
    const round = deferred();
    const done = status.track("pullRequests", round.read)();

    status.requested("pullRequests");
    round.finish("read");
    await done;

    expect(status.view().pullRequests.reading).toBe(true);
  });

  test("marks a round that could not read a repository", async () => {
    const status = statusOf();
    await status.track("pullRequests", async () => "failed")();

    expect(status.view().pullRequests).toMatchObject({
      lastReadAt: NOW,
      failed: true,
    });
  });

  test("clears the failure after a round that read everything", async () => {
    const status = statusOf();
    await status.track("issues", async () => "failed")();
    await status.track("issues", async () => "read")();

    expect(status.view().issues.failed).toBe(false);
  });

  test("keeps the last read when the setting was off", async () => {
    const status = statusOf();
    await status.track("issues", async () => "failed")();
    status.requested("issues");
    await status.track("issues", async () => "off")();

    expect(status.view().issues).toEqual({
      enabled: true,
      reading: false,
      lastReadAt: NOW,
      failed: true,
    });
  });

  test("marks a round that threw and throws again", async () => {
    const status = statusOf();
    const error = new Error("boom");

    expect(
      status.track("issues", async () => {
        throw error;
      })(),
    ).rejects.toBe(error);
    await Bun.sleep(0);

    expect(status.view().issues).toMatchObject({
      reading: false,
      lastReadAt: NOW,
      failed: true,
    });
  });
});

describe("createReadGithubNow", () => {
  function setUp(issueIntake: boolean, pullRequestReview: boolean) {
    const settings = settingsOf(issueIntake, pullRequestReview);
    const status = createGithubIntakeStatus({
      settings,
      clock: { now: () => NOW },
    });
    const asked: string[] = [];
    const readNow = createReadGithubNow({
      settings,
      status,
      requestIssues: () => asked.push("issues"),
      requestPullRequests: () => asked.push("pullRequests"),
    });
    return { readNow, asked };
  }

  test("asks both watchers when both are on", () => {
    const { readNow, asked } = setUp(true, true);

    const view = readNow();

    expect(asked).toEqual(["issues", "pullRequests"]);
    expect(view.issues.reading).toBe(true);
    expect(view.pullRequests.reading).toBe(true);
  });

  test("does not ask for what the settings turned off", () => {
    const { readNow, asked } = setUp(false, true);

    const view = readNow();

    expect(asked).toEqual(["pullRequests"]);
    expect(view.issues).toEqual({
      enabled: false,
      reading: false,
      lastReadAt: null,
      failed: false,
    });
  });

  test("asks nothing when both are off", () => {
    const { readNow, asked } = setUp(false, false);

    readNow();

    expect(asked).toEqual([]);
  });
});
