import { beforeEach, describe, expect, test } from "bun:test";

import { createFinishClosedPullRequestItems } from "@/server/application/finish-closed-pull-request-items";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { GithubReviewPullRequests } from "@/server/application/ports/github-review-pull-requests";
import type {
  PullRequestIntakeStore,
  ReportedReviewItem,
} from "@/server/application/ports/pull-request-intake-store";
import type {
  StatusChange,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { PullRequestState } from "@/server/domain/pull-request-intake";

const NOW = new Date("2026-12-09T13:00:00.000Z");

function reported(
  n: number,
  status: ReportedReviewItem["status"] = "reported",
): ReportedReviewItem {
  return {
    pullRequestId: `PR_${n}`,
    repository: "acme/blog",
    number: n,
    workItemId: `item-${n}`,
    status,
  };
}

let listed: readonly ReportedReviewItem[];
let reads: (readonly string[])[];
let finished: { id: string; from: string; to: string; change: StatusChange }[];
let logs: string[];
let errors: unknown[];
let on: boolean;
let answer: GithubAnswer<ReadonlyMap<string, PullRequestState>>;
let finishResult: boolean;
let afterRead: () => void;

beforeEach(() => {
  listed = [];
  reads = [];
  finished = [];
  logs = [];
  errors = [];
  on = true;
  answer = { ok: true, value: new Map() };
  finishResult = true;
  afterRead = () => undefined;
});

function round() {
  const store: Pick<PullRequestIntakeStore, "listReportedItems"> = {
    listReportedItems: () => listed,
  };
  const github: Pick<GithubReviewPullRequests, "readPullRequestStates"> = {
    readPullRequestStates: async (ids) => {
      reads.push(ids);
      afterRead();
      return answer;
    },
  };
  const workItems: Pick<WorkItemRepository, "finish"> = {
    finish: (id, from, to, change) => {
      finished.push({ id, from, to, change });
      if (id === "item-boom") throw new Error("store failed");
      return finishResult;
    },
  };
  return createFinishClosedPullRequestItems({
    settings: {
      get: () => ({ ...DEFAULT_FACTORY_SETTINGS, pullRequestReview: on }),
    },
    store,
    github,
    workItems,
    clock: { now: () => NOW },
    log: (message) => logs.push(message),
    onError: (error) => errors.push(error),
  });
}

function states(entries: readonly (readonly [string, PullRequestState])[]) {
  answer = { ok: true, value: new Map(entries) };
}

describe("createFinishClosedPullRequestItems", () => {
  test("finishes a reported item whose pull request was merged, with the reason pr_merged", async () => {
    listed = [reported(1)];
    states([["PR_1", "merged"]]);

    await round()();

    expect(finished).toEqual([
      {
        id: "item-1",
        from: "reported",
        to: "done",
        change: {
          at: NOW,
          actor: "factory",
          reason: "pr_merged",
          runId: null,
        },
      },
    ]);
  });

  test("finishes a reported item whose pull request was closed, with the reason pr_closed", async () => {
    listed = [reported(1)];
    states([["PR_1", "closed"]]);

    await round()();

    expect(finished.map((entry) => entry.change.reason)).toEqual(["pr_closed"]);
  });

  test.each(["todo", "on_hold"] as const)(
    "finishes an item that waits for a re-review as %s, from the state that it was read in",
    async (status) => {
      listed = [reported(1, status)];
      states([["PR_1", "merged"]]);

      await round()();

      expect(finished.map((entry) => [entry.from, entry.to])).toEqual([
        [status, "done"],
      ]);
    },
  );

  test("leaves an item whose pull request is open", async () => {
    listed = [reported(1)];
    states([["PR_1", "open"]]);

    await round()();

    expect(finished).toEqual([]);
  });

  test("leaves an item whose pull request state is not known", async () => {
    listed = [reported(1)];
    states([]);

    await round()();

    expect(finished).toEqual([]);
  });

  test("reads the states of all the items in one call", async () => {
    listed = [reported(1), reported(2)];
    states([]);

    await round()();

    expect(reads).toEqual([["PR_1", "PR_2"]]);
  });

  test("says in one line, with the place only, that it finished an item", async () => {
    listed = [reported(1)];
    states([["PR_1", "merged"]]);

    await round()();

    expect(logs).toEqual([
      "Finished the review item of the pull request acme/blog#1: the pull request is merged",
    ]);
  });

  test("says nothing when the item moved before it was finished", async () => {
    listed = [reported(1)];
    states([["PR_1", "closed"]]);
    finishResult = false;

    await round()();

    expect(logs).toEqual([]);
  });

  test("does not call GitHub when there is no reported item", async () => {
    await round()();

    expect(reads).toEqual([]);
  });

  test("does not call GitHub when the review of pull requests is off", async () => {
    on = false;
    listed = [reported(1)];

    await round()();

    expect(reads).toEqual([]);
  });

  test("changes nothing when the review is turned off while the states are read", async () => {
    listed = [reported(1)];
    states([["PR_1", "closed"]]);
    afterRead = () => {
      on = false;
    };

    await round()();

    expect(finished).toEqual([]);
  });

  test("changes nothing and says once when the states cannot be read", async () => {
    listed = [reported(1)];
    answer = { ok: false, failure: "gh_network" };
    const run = round();

    await run();
    await run();

    expect([finished, logs]).toEqual([
      [],
      [
        "Could not read the state of the pull requests of the reported review items (gh_network)",
      ],
    ]);
  });

  test("says again after the states could be read once", async () => {
    listed = [reported(1)];
    const run = round();
    answer = { ok: false, failure: "gh_network" };
    await run();
    states([]);
    await run();
    answer = { ok: false, failure: "gh_network" };

    await run();

    expect(logs).toHaveLength(2);
  });

  test("hands the error of one item to the handler and goes on to the next", async () => {
    listed = [{ ...reported(1), workItemId: "item-boom" }, reported(2)];
    states([
      ["PR_1", "closed"],
      ["PR_2", "closed"],
    ]);

    await round()();

    expect([errors.length, finished.map((entry) => entry.id)]).toEqual([
      1,
      ["item-boom", "item-2"],
    ]);
  });
});
