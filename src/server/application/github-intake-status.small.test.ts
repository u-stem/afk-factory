import { describe, expect, test } from "bun:test";

import {
  createGithubIntakeStatus,
  createReadGithubNow,
  type IntakeFailure,
  type IntakeReadOutcome,
} from "@/server/application/github-intake-status";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";

const NOW = new Date("2026-12-18T09:00:00.000Z");

const READ: IntakeReadOutcome = { kind: "read", failures: [] };

const NETWORK: IntakeFailure = {
  target: "repository",
  name: "acme/blog",
  reason: "gh_network",
};

const FAILED: IntakeReadOutcome = { kind: "read", failures: [NETWORK] };

function settingsOf(issueIntake: boolean, pullRequestReview: boolean) {
  return {
    get: () => ({
      ...DEFAULT_FACTORY_SETTINGS,
      issueIntake,
      pullRequestReview,
    }),
  };
}

function statusOf(
  issueIntake = true,
  pullRequestReview = true,
  held: () => boolean = () => false,
) {
  return createGithubIntakeStatus({
    settings: settingsOf(issueIntake, pullRequestReview),
    clock: { now: () => NOW },
    held,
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
        held: false,
        lastReadAt: null,
        failed: false,
        failures: [],
      },
      pullRequests: {
        enabled: false,
        reading: false,
        held: false,
        lastReadAt: null,
        failed: false,
        failures: [],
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
    round.finish(READ);
    await done;

    expect(status.view().issues).toEqual({
      enabled: true,
      reading: false,
      held: false,
      lastReadAt: NOW,
      failed: false,
      failures: [],
    });
    expect(status.view().pullRequests.lastReadAt).toBeNull();
  });

  test("keeps a request that came while a round runs", async () => {
    const status = statusOf();
    const round = deferred();
    const done = status.track("pullRequests", round.read)();

    status.requested("pullRequests");
    round.finish(READ);
    await done;

    expect(status.view().pullRequests.reading).toBe(true);
  });

  test("marks a round that could not read a repository, with what and why", async () => {
    const status = statusOf();
    await status.track("pullRequests", async () => FAILED)();

    expect(status.view().pullRequests).toEqual(
      expect.objectContaining({
        lastReadAt: NOW,
        failed: true,
        failures: [NETWORK],
      }),
    );
  });

  test("clears the failure after a round that read everything", async () => {
    const status = statusOf();
    await status.track("issues", async () => FAILED)();
    await status.track("issues", async () => READ)();

    expect(status.view().issues).toMatchObject({ failed: false, failures: [] });
  });

  test("keeps the last read when the setting was off", async () => {
    const status = statusOf();
    await status.track("issues", async () => FAILED)();
    status.requested("issues");
    await status.track("issues", async () => ({ kind: "off" }))();

    expect(status.view().issues).toEqual({
      enabled: true,
      reading: false,
      held: false,
      lastReadAt: NOW,
      failed: true,
      failures: [NETWORK],
    });
  });

  test("marks a round that threw and throws again", async () => {
    const status = statusOf();
    const error = new Error("boom");

    await expect(
      status.track("issues", async () => {
        throw error;
      })(),
    ).rejects.toBe(error);

    expect(status.view().issues).toEqual(
      expect.objectContaining({
        reading: false,
        held: false,
        lastReadAt: NOW,
        failed: true,
        failures: [{ target: "round", reason: "unexpected_error" }],
      }),
    );
  });
});

describe("while the factory holds new work", () => {
  test("does not read a request as reading until the hold ends", async () => {
    let held = true;
    const status = statusOf(true, true, () => held);
    status.requested("issues");

    expect(status.view().issues).toMatchObject({
      reading: false,
      held: true,
    });

    held = false;
    expect(status.view().issues).toMatchObject({
      reading: true,
      held: false,
    });

    const round = deferred();
    const run = status.track("issues", round.read)();
    round.finish(READ);
    await run;
    expect(status.view().issues).toEqual(
      expect.objectContaining({
        reading: false,
        held: false,
        lastReadAt: NOW,
      }),
    );
  });

  test("reads a running round as reading, then waits for the hold", async () => {
    const status = statusOf(true, true, () => true);
    const round = deferred();
    const run = status.track("issues", round.read)();
    // 回の間に来た頼みは、見張りが回の直後に流そうとし、止めている間は覚えるだけになる。
    status.requested("issues");

    expect(status.view().issues).toMatchObject({
      reading: true,
      held: false,
    });

    round.finish(READ);
    await run;
    expect(status.view().issues).toMatchObject({
      reading: false,
      held: true,
    });
  });

  test("does not mark a kind without a request as held", () => {
    expect(statusOf(true, true, () => true).view().issues.held).toBe(false);
  });
});

describe("createReadGithubNow", () => {
  function setUp(issueIntake: boolean, pullRequestReview: boolean) {
    const settings = settingsOf(issueIntake, pullRequestReview);
    const status = createGithubIntakeStatus({
      settings,
      clock: { now: () => NOW },
      held: () => false,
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
      held: false,
      lastReadAt: null,
      failed: false,
      failures: [],
    });
  });

  test("asks nothing when both are off", () => {
    const { readNow, asked } = setUp(false, false);

    readNow();

    expect(asked).toEqual([]);
  });
});
