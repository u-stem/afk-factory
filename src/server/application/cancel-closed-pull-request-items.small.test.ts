import { beforeEach, describe, expect, test } from "bun:test";

import { createCancelClosedPullRequestItems } from "@/server/application/cancel-closed-pull-request-items";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { GithubReviewPullRequests } from "@/server/application/ports/github-review-pull-requests";
import type {
  PullRequestIntakeStore,
  UnstartedReviewItem,
} from "@/server/application/ports/pull-request-intake-store";
import type {
  StatusChange,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { PullRequestState } from "@/server/domain/pull-request-intake";

const NOW = new Date("2026-12-09T13:00:00.000Z");

function unstarted(
  n: number,
  status: UnstartedReviewItem["status"] = "todo",
): UnstartedReviewItem {
  return {
    pullRequestId: `PR_${n}`,
    repository: "acme/blog",
    number: n,
    workItemId: `item-${n}`,
    status,
  };
}

let lists: (readonly UnstartedReviewItem[])[];
let reads: (readonly string[])[];
let canceled: { id: string; from: string; to: string; change: StatusChange }[];
let logs: string[];
let errors: unknown[];
let on: boolean;
let answer: GithubAnswer<ReadonlyMap<string, PullRequestState>>;
let finishResult: (id: string) => boolean;
let afterRead: () => void;

beforeEach(() => {
  lists = [];
  reads = [];
  canceled = [];
  logs = [];
  errors = [];
  on = true;
  answer = { ok: true, value: new Map() };
  finishResult = () => true;
  afterRead = () => undefined;
});

// `lists` の先頭から順に答える。尽きたら、最後の答えを返し続ける。
function round() {
  let call = 0;
  const store: Pick<PullRequestIntakeStore, "listUnstartedItems"> = {
    listUnstartedItems: () => {
      const listed = lists[Math.min(call, lists.length - 1)] ?? [];
      call += 1;
      return listed;
    },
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
      canceled.push({ id, from, to, change });
      if (id === "item-boom") throw new Error("store failed");
      return finishResult(id);
    },
  };
  return createCancelClosedPullRequestItems({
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

describe("createCancelClosedPullRequestItems", () => {
  test("cancels a work item whose pull request is closed", async () => {
    lists = [[unstarted(1)]];
    states([["PR_1", "closed"]]);

    await round()();

    expect(canceled).toEqual([
      {
        id: "item-1",
        from: "todo",
        to: "canceled",
        change: {
          at: NOW,
          actor: "factory",
          reason: "pr_closed",
          runId: null,
        },
      },
    ]);
  });

  test("cancels a work item whose pull request was merged", async () => {
    lists = [[unstarted(1)]];
    states([["PR_1", "merged"]]);

    await round()();

    expect(canceled.map((entry) => entry.id)).toEqual(["item-1"]);
  });

  test("cancels a work item on hold from that state", async () => {
    lists = [[unstarted(1, "on_hold")]];
    states([["PR_1", "closed"]]);

    await round()();

    expect(canceled.map((entry) => entry.from)).toEqual(["on_hold"]);
  });

  test("keeps a work item whose pull request is open", async () => {
    lists = [[unstarted(1)]];
    states([["PR_1", "open"]]);

    await round()();

    expect(canceled).toEqual([]);
  });

  test("keeps a work item whose pull request state is not known", async () => {
    lists = [[unstarted(1)]];
    states([]);

    await round()();

    expect(canceled).toEqual([]);
  });

  test("asks for the state of the pull requests of all the work items at once", async () => {
    lists = [[unstarted(1), unstarted(2)]];

    await round()();

    expect(reads).toEqual([["PR_1", "PR_2"]]);
  });

  test("does nothing while the pull request review is off", async () => {
    lists = [[unstarted(1)]];
    states([["PR_1", "closed"]]);
    on = false;

    await round()();

    expect(reads).toEqual([]);
  });

  test("does not ask GitHub when no work item is waiting", async () => {
    lists = [[]];

    await round()();

    expect(reads).toEqual([]);
  });

  test("changes nothing when the states could not be read", async () => {
    lists = [[unstarted(1)]];
    answer = { ok: false, failure: "gh_network" };

    await round()();

    expect(canceled).toEqual([]);
  });

  test("logs that the states could not be read", async () => {
    lists = [[unstarted(1)]];
    answer = { ok: false, failure: "gh_network" };

    await round()();

    expect(logs).toEqual([
      "Could not read the state of the pull requests of the waiting review items (gh_network)",
    ]);
  });

  test("does not repeat the same log every round", async () => {
    lists = [[unstarted(1)]];
    answer = { ok: false, failure: "gh_network" };
    const run = round();

    await run();
    await run();

    expect(logs).toHaveLength(1);
  });

  test("logs a different failure", async () => {
    lists = [[unstarted(1)]];
    answer = { ok: false, failure: "gh_network" };
    const run = round();
    await run();
    answer = { ok: false, failure: "gh_timeout" };

    await run();

    expect(logs).toHaveLength(2);
  });

  test("logs the same failure again after a round that read the states", async () => {
    lists = [[unstarted(1)]];
    answer = { ok: false, failure: "gh_network" };
    const run = round();
    await run();
    states([]);
    await run();
    answer = { ok: false, failure: "gh_network" };

    await run();

    expect(logs).toHaveLength(2);
  });

  test("does not cancel when the intake is turned off while it reads", async () => {
    lists = [[unstarted(1)]];
    states([["PR_1", "closed"]]);
    afterRead = () => {
      on = false;
    };

    await round()();

    expect(canceled).toEqual([]);
  });

  test("does not cancel a work item that started while it read", async () => {
    lists = [[unstarted(1)], []];
    states([["PR_1", "closed"]]);

    await round()();

    expect(canceled).toEqual([]);
  });

  test("logs a work item that it canceled, without the title", async () => {
    lists = [[unstarted(1)]];
    states([["PR_1", "closed"]]);

    await round()();

    expect(logs).toEqual([
      "Canceled the review item of the pull request acme/blog#1: the pull request is closed",
    ]);
  });

  test("does not log a work item that moved before it was canceled", async () => {
    lists = [[unstarted(1)]];
    states([["PR_1", "closed"]]);
    finishResult = () => false;

    await round()();

    expect(logs).toEqual([]);
  });

  test("reports an error and goes on with the next work item", async () => {
    lists = [[{ ...unstarted(1), workItemId: "item-boom" }, unstarted(2)]];
    states([
      ["PR_1", "closed"],
      ["PR_2", "closed"],
    ]);

    await round()();

    expect(canceled.map((entry) => entry.id)).toEqual(["item-boom", "item-2"]);
  });

  test("hands the error of a work item to onError", async () => {
    lists = [[{ ...unstarted(1), workItemId: "item-boom" }]];
    states([["PR_1", "closed"]]);

    await round()();

    expect(errors).toHaveLength(1);
  });
});
