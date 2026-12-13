import { beforeEach, describe, expect, test } from "bun:test";

import { createCheckIssueChanges } from "@/server/application/check-issue-changes";
import type {
  GithubIssues,
  IssueChangeFacts,
} from "@/server/application/ports/github-issues";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type {
  ChangeWatchItem,
  IssueIntakeStore,
} from "@/server/application/ports/issue-intake-store";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { IssueChanges } from "@/server/domain/issue-change";

const SINCE = new Date("2026-12-10T00:00:00.000Z");
const BEFORE = new Date("2026-12-09T12:00:00.000Z");
const AFTER = new Date("2026-12-10T08:00:00.000Z");
const LATER = new Date("2026-12-10T09:00:00.000Z");

function watched(n: number, since = SINCE): ChangeWatchItem {
  return {
    issueId: `I_${n}`,
    repository: "acme/blog",
    number: n,
    workItemId: `item-${n}`,
    since,
  };
}

let lists: (readonly ChangeWatchItem[])[];
let reads: (readonly { readonly id: string; readonly since: Date }[])[];
let recorded: { workItemId: string; changes: IssueChanges }[];
let logs: string[];
let errors: unknown[];
let on: boolean;
let answer: GithubAnswer<ReadonlyMap<string, IssueChangeFacts>>;
let afterRead: () => void;

beforeEach(() => {
  lists = [];
  reads = [];
  recorded = [];
  logs = [];
  errors = [];
  on = true;
  answer = { ok: true, value: new Map() };
  afterRead = () => undefined;
});

function facts(...entries: [string, IssueChangeFacts][]) {
  answer = { ok: true, value: new Map(entries) };
}

// `lists` の先頭から順に答える。尽きたら、最後の答えを返し続ける。
function round() {
  let call = 0;
  const store: Pick<
    IssueIntakeStore,
    "listChangeWatchItems" | "recordChanges"
  > = {
    listChangeWatchItems: () => {
      const listed = lists[Math.min(call, lists.length - 1)] ?? [];
      call += 1;
      return listed;
    },
    recordChanges: (workItemId, changes) => {
      if (workItemId === "item-boom") throw new Error("store failed");
      recorded.push({ workItemId, changes });
    },
  };
  const github: Pick<GithubIssues, "readIssueChanges"> = {
    readIssueChanges: async (requests) => {
      reads.push(requests);
      afterRead();
      return answer;
    },
  };
  return createCheckIssueChanges({
    settings: {
      get: () => ({ ...DEFAULT_FACTORY_SETTINGS, issueIntake: on }),
    },
    store,
    github,
    log: (message) => logs.push(message),
    onError: (error) => errors.push(error),
  });
}

describe("createCheckIssueChanges", () => {
  test("does not ask GitHub when the Issue intake is off", async () => {
    on = false;
    lists = [[watched(1)]];

    await round()();

    expect(reads).toEqual([]);
  });

  test("does not ask GitHub when no work item is watched", async () => {
    lists = [[]];

    await round()();

    expect(reads).toEqual([]);
  });

  test("asks for all the Issues in one call", async () => {
    lists = [[watched(1), watched(2)]];

    await round()();

    expect(reads.map((request) => request.map((one) => one.id))).toEqual([
      ["I_1", "I_2"],
    ]);
  });

  test("asks with the starting point of each Issue", async () => {
    lists = [[watched(1, SINCE), watched(2, LATER)]];

    await round()();

    expect(reads[0]?.map((request) => request.since)).toEqual([SINCE, LATER]);
  });

  test("records an edit of the body after the starting point", async () => {
    lists = [[watched(1)]];
    facts(["I_1", { bodyEditedAt: AFTER, commentTimes: [] }]);

    await round()();

    expect(recorded).toEqual([
      {
        workItemId: "item-1",
        changes: { bodyEditedAt: AFTER, newComments: 0, latestCommentAt: null },
      },
    ]);
  });

  test("clears an edit of the body before the starting point", async () => {
    lists = [[watched(1)]];
    facts(["I_1", { bodyEditedAt: BEFORE, commentTimes: [] }]);

    await round()();

    expect(recorded[0]?.changes.bodyEditedAt).toBeNull();
  });

  test("counts the comments after the starting point", async () => {
    lists = [[watched(1)]];
    facts([
      "I_1",
      { bodyEditedAt: null, commentTimes: [BEFORE, AFTER, LATER] },
    ]);

    await round()();

    expect(recorded[0]?.changes).toEqual({
      bodyEditedAt: null,
      newComments: 2,
      latestCommentAt: LATER,
    });
  });

  test("judges each work item from its own starting point", async () => {
    lists = [[watched(1, SINCE), watched(2, LATER)]];
    const same: IssueChangeFacts = {
      bodyEditedAt: null,
      commentTimes: [AFTER],
    };
    facts(["I_1", same], ["I_2", same]);

    await round()();

    expect(recorded.map((entry) => entry.changes.newComments)).toEqual([1, 0]);
  });

  test("overwrites what it recorded before, so a second round gives the same", async () => {
    lists = [[watched(1)]];
    facts(["I_1", { bodyEditedAt: AFTER, commentTimes: [AFTER] }]);
    const check = round();

    await check();
    await check();

    expect(recorded[0]).toEqual(recorded[1]);
  });

  test("leaves a work item as it is when GitHub did not answer for its Issue", async () => {
    lists = [[watched(1)]];
    facts();

    await round()();

    expect(recorded).toEqual([]);
  });

  test("records nothing when the Issue intake was switched off while it read", async () => {
    lists = [[watched(1)]];
    facts(["I_1", { bodyEditedAt: AFTER, commentTimes: [] }]);
    afterRead = () => {
      on = false;
    };

    await round()();

    expect(recorded).toEqual([]);
  });

  test("leaves out a work item that finished while it read", async () => {
    lists = [[watched(1), watched(2)], [watched(2)]];
    const edited: IssueChangeFacts = { bodyEditedAt: AFTER, commentTimes: [] };
    facts(["I_1", edited], ["I_2", edited]);

    await round()();

    expect(recorded.map((entry) => entry.workItemId)).toEqual(["item-2"]);
  });

  test("judges from the starting point that it reads again after the wait", async () => {
    lists = [[watched(1, SINCE)], [watched(1, LATER)]];
    facts(["I_1", { bodyEditedAt: AFTER, commentTimes: [] }]);

    await round()();

    expect(recorded[0]?.changes.bodyEditedAt).toBeNull();
  });

  test("logs a failure to read, and records nothing", async () => {
    lists = [[watched(1)]];
    answer = { ok: false, failure: "gh_timeout" };

    await round()();

    expect(logs).toEqual([
      "Could not read the changes of the Issues of the work items (gh_timeout)",
    ]);
  });

  test("does not log the same failure twice in a row", async () => {
    lists = [[watched(1)]];
    answer = { ok: false, failure: "gh_timeout" };
    const check = round();

    await check();
    await check();

    expect(logs).toHaveLength(1);
  });

  test("logs a failure again after a round that read well", async () => {
    lists = [[watched(1)]];
    const check = round();
    answer = { ok: false, failure: "gh_timeout" };
    await check();
    answer = { ok: true, value: new Map() };
    await check();
    answer = { ok: false, failure: "gh_timeout" };

    await check();

    expect(logs).toHaveLength(2);
  });

  test("logs a different failure", async () => {
    lists = [[watched(1)]];
    const check = round();
    answer = { ok: false, failure: "gh_timeout" };
    await check();
    answer = { ok: false, failure: "gh_rate_limited" };

    await check();

    expect(logs).toHaveLength(2);
  });

  test("hands the error of one work item to onError and goes on", async () => {
    lists = [
      [watched(1), { ...watched(2), workItemId: "item-boom" }, watched(3)],
    ];
    const edited: IssueChangeFacts = { bodyEditedAt: AFTER, commentTimes: [] };
    facts(["I_1", edited], ["I_2", edited], ["I_3", edited]);

    await round()();

    expect(recorded.map((entry) => entry.workItemId)).toEqual([
      "item-1",
      "item-3",
    ]);
  });

  test("hands the error to onError", async () => {
    lists = [[{ ...watched(2), workItemId: "item-boom" }]];
    facts(["I_2", { bodyEditedAt: AFTER, commentTimes: [] }]);

    await round()();

    expect(errors).toHaveLength(1);
  });
});
