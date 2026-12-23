import { describe, expect, test } from "bun:test";

import { createCheckLeftoverIssues } from "@/server/application/check-leftover-issues";
import type { GithubIssues } from "@/server/application/ports/github-issues";
import type { IssueLeftoverTarget } from "@/server/application/ports/issue-leftover-store";
import type { LeftoverObservation } from "@/server/domain/issue-leftover";

const NOW = new Date("2026-12-20T12:00:00.000Z");
const LONG_AGO = new Date("2026-12-01T00:00:00.000Z");

type Answer = Awaited<ReturnType<GithubIssues["readIssueStates"]>>;

function target(
  id: string,
  overrides: Partial<IssueLeftoverTarget> = {},
): IssueLeftoverTarget {
  return {
    workItemId: `item-${id}`,
    workItemNumber: 1,
    title: "Title",
    runId: `run-${id}`,
    mergedAt: LONG_AGO,
    pullRequest: {
      repository: "acme/web",
      repositoryId: "R_1",
      number: 7,
      url: "https://github.com/acme/web/pull/7",
    },
    issue: {
      id,
      repository: "acme/web",
      repositoryId: "R_1",
      number: 3,
      url: "https://github.com/acme/web/issues/3",
    },
    record: undefined,
    closure: undefined,
    ...overrides,
  };
}

function setUp(
  targets: readonly IssueLeftoverTarget[],
  answers: readonly Answer[] = [{ ok: true, value: new Map() }],
) {
  const asked: (readonly string[])[] = [];
  const recorded: [string, LeftoverObservation][][] = [];
  const logs: string[] = [];
  const check = createCheckLeftoverIssues({
    store: {
      listTargets: () => targets,
      record: (observations) => recorded.push([...observations]),
    },
    github: {
      readIssueStates: async (ids) => {
        asked.push(ids);
        return answers[asked.length - 1] ?? { ok: true, value: new Map() };
      },
    },
    clock: { now: () => NOW },
    log: (message) => logs.push(message),
  });
  return { check, asked, recorded, logs };
}

describe("createCheckLeftoverIssues", () => {
  test("records what GitHub answers, and an Issue without an answer as unreadable", async () => {
    const { check, recorded } = setUp(
      [target("I_1"), target("I_2"), target("I_3")],
      [
        {
          ok: true,
          value: new Map([
            ["I_1", "open"],
            ["I_2", "closed"],
          ]),
        },
      ],
    );

    await check();

    expect(recorded).toEqual([
      [
        ["I_1", "open"],
        ["I_2", "closed"],
        ["I_3", "unreadable"],
      ],
    ]);
  });

  test("records every Issue as unreadable when the question fails", async () => {
    const { check, recorded } = setUp(
      [target("I_1"), target("I_2")],
      [{ ok: false, failure: "gh_rate_limited" }],
    );

    await check();

    expect(recorded).toEqual([
      [
        ["I_1", "unreadable"],
        ["I_2", "unreadable"],
      ],
    ]);
  });

  test("does not read an Issue before ten minutes have passed since the merge", async () => {
    const minutesAgo = (minutes: number) =>
      new Date(NOW.getTime() - minutes * 60_000);
    const { check, asked } = setUp([
      target("I_9", { mergedAt: minutesAgo(9) }),
      target("I_10", { mergedAt: minutesAgo(10) }),
    ]);

    await check();

    expect(asked).toEqual([["I_10"]]);
  });

  test("asks nothing when only an Issue that is being closed is left", async () => {
    const { check, asked, recorded } = setUp([
      target("I_1", {
        closure: {
          requestedAt: NOW,
          commentedAt: null,
          closedAt: null,
          gaveUpAt: null,
        },
      }),
    ]);

    await check();

    expect([asked, recorded]).toEqual([[], []]);
  });

  test("logs the same failure once until a read succeeds", async () => {
    const failed: Answer = { ok: false, failure: "gh_network" };
    const { check, logs } = setUp(
      [target("I_1")],
      [failed, failed, { ok: true, value: new Map() }, failed],
    );

    for (let round = 0; round < 4; round += 1) await check();

    const message =
      "Could not read the state of the Issues of the merged work items (gh_network)";
    expect(logs).toEqual([message, message]);
  });
});
