import { beforeEach, describe, expect, test } from "bun:test";

import type { GithubIssues } from "@/server/application/ports/github-issues";
import type { WriteAnswer } from "@/server/application/ports/github-replies";
import type {
  IssueIntakeStore,
  PendingNotice,
} from "@/server/application/ports/issue-intake-store";
import {
  MAX_WRITES_PER_ROUND,
  WRITE_PAUSE_MS,
} from "@/server/application/post-github-replies";
import { createPostIssueNotices } from "@/server/application/post-issue-notices";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import {
  addedNoticeText,
  declineNoticeText,
  NOTICE_EXPIRY_MS,
} from "@/server/domain/issue-notice";

const NOW = new Date("2026-12-09T13:00:00.000Z");
const POSTED: WriteAnswer = {
  ok: true,
  comment: { nodeId: "IC_1", url: "https://github.com/acme/blog/issues/7" },
};

// 決めたのは、今の少し前。古くなっていない。
const DECIDED = new Date(NOW.getTime() - 60_000);

function added(
  id: string,
  workItemNumber = 1,
  decidedAt = DECIDED,
): PendingNotice {
  return {
    kind: "added",
    issueId: id,
    repository: "acme/blog",
    number: workItemNumber + 6,
    workItemId: `item-${workItemNumber}`,
    workItemNumber,
    decidedAt,
  };
}

// 文を持つ理由の全文。
function noticeOf(reason: DeclineReason): string {
  const text = declineNoticeText(reason);
  if (text === undefined) throw new Error(`no text for ${reason}`);
  return text;
}

type DeclineReason = Extract<PendingNotice, { kind: "declined" }>["reason"];

function declined(
  id: string,
  reason: DeclineReason,
  decidedAt = DECIDED,
): PendingNotice {
  return {
    kind: "declined",
    issueId: id,
    repository: "acme/blog",
    number: 7,
    reason,
    decidedAt,
  };
}

let pending: PendingNotice[];
let noticed: string[];
let skipped: string[];
let posts: { issueId: string; body: string }[];
let pauses: number[];
let logs: string[];
let errors: unknown[];
let on: boolean;
let answer: (issueId: string) => WriteAnswer;
let storeFails: boolean;
let closedItems: string[];

beforeEach(() => {
  pending = [];
  noticed = [];
  skipped = [];
  posts = [];
  pauses = [];
  logs = [];
  errors = [];
  on = true;
  answer = () => POSTED;
  storeFails = false;
  closedItems = [];
});

function round() {
  const store: Pick<
    IssueIntakeStore,
    | "listPendingNotices"
    | "markNoticed"
    | "markSkipped"
    | "wasCanceledForClosedIssue"
  > = {
    wasCanceledForClosedIssue: (workItemId) => closedItems.includes(workItemId),
    listPendingNotices: () =>
      pending.filter(
        (notice) =>
          !noticed.includes(notice.issueId) &&
          !skipped.includes(notice.issueId),
      ),
    markNoticed: (notice) => {
      if (storeFails) throw new Error("store failed");
      noticed.push(notice.issueId);
    },
    markSkipped: (notice) => {
      if (storeFails) throw new Error("store failed");
      skipped.push(notice.issueId);
    },
  };
  const github: Pick<GithubIssues, "commentOnIssue"> = {
    commentOnIssue: async ({ issueId, body }) => {
      posts.push({ issueId, body });
      return answer(issueId);
    },
  };
  return createPostIssueNotices({
    settings: { get: () => ({ ...DEFAULT_FACTORY_SETTINGS, issueIntake: on }) },
    store,
    github,
    clock: { now: () => NOW },
    pause: async (ms) => {
      pauses.push(ms);
    },
    log: (message) => logs.push(message),
    onError: (error) => errors.push(error),
  });
}

describe("createPostIssueNotices", () => {
  test("writes the notice of an added Issue on that Issue", async () => {
    pending = [added("I_1", 27)];

    await round()();

    expect(posts).toEqual([{ issueId: "I_1", body: addedNoticeText(27) }]);
  });

  test("writes the reason of a declined Issue on that Issue", async () => {
    pending = [declined("I_1", "edited_just_before")];

    await round()();

    expect(posts).toEqual([
      { issueId: "I_1", body: noticeOf("edited_just_before") },
    ]);
  });

  test("tries two reasons of the same Issue as two notices", async () => {
    pending = [
      declined("I_1", "title_empty"),
      declined("I_1", "title_too_long"),
    ];
    answer = () => ({ ok: false, outcome: "rejected" });
    const run = round();
    await run();
    posts = [];
    pending = [
      declined("I_1", "title_too_long"),
      declined("I_1", "title_empty"),
    ];

    await run();

    expect(posts.map((post) => post.body)).toEqual([
      noticeOf("title_too_long"),
      noticeOf("title_empty"),
    ]);
  });

  test("writes nothing for a reason that has no text", async () => {
    pending = [declined("I_1", "labeled_by_other")];

    await round()();

    expect(posts).toEqual([]);
  });

  test("skips a reason that has no text so that it is not listed again", async () => {
    pending = [declined("I_1", "labeled_by_other")];

    await round()();

    expect({ noticed, skipped }).toEqual({ noticed: [], skipped: ["I_1"] });
  });

  test("records that the notice was written", async () => {
    pending = [added("I_1")];

    await round()();

    expect(noticed).toEqual(["I_1"]);
  });

  test("does nothing while the intake of Issues is off", async () => {
    pending = [added("I_1")];
    on = false;

    await round()();

    expect(posts).toEqual([]);
  });

  test("does not record a notice that GitHub refused", async () => {
    pending = [added("I_1")];
    answer = () => ({ ok: false, outcome: "rejected" });

    await round()();

    expect(noticed).toEqual([]);
  });

  test("tries a refused notice again in the next round", async () => {
    pending = [added("I_1")];
    answer = () => ({ ok: false, outcome: "rejected" });
    const run = round();

    await run();
    await run();

    expect(posts).toHaveLength(2);
  });

  test("tries a notice only once in a round", async () => {
    pending = [added("I_1")];
    answer = () => ({ ok: false, outcome: "rejected" });

    await round()();

    expect(posts).toHaveLength(1);
  });

  test("does not repeat the log of a refused notice every round", async () => {
    pending = [added("I_1")];
    answer = () => ({ ok: false, outcome: "rejected" });
    const run = round();

    await run();
    await run();

    expect(logs).toHaveLength(1);
  });

  test("stops trying a notice whose result is not known", async () => {
    pending = [added("I_1")];
    answer = () => ({ ok: false, outcome: "unknown" });
    const run = round();

    await run();
    await run();

    expect(posts).toHaveLength(1);
  });

  test("stops the round at a rate limit and keeps the notices", async () => {
    pending = [added("I_1"), added("I_2", 2)];
    answer = () => ({ ok: false, outcome: "rate_limited" });

    await round()();

    expect(posts.map((post) => post.issueId)).toEqual(["I_1"]);
  });

  test("writes at most the number of writes of a round", async () => {
    pending = Array.from({ length: MAX_WRITES_PER_ROUND + 3 }, (_, index) =>
      added(`I_${index}`, index + 1),
    );

    await round()();

    expect(posts).toHaveLength(MAX_WRITES_PER_ROUND);
  });

  test("tries the notices that were not tried before the ones that failed", async () => {
    pending = Array.from({ length: MAX_WRITES_PER_ROUND + 1 }, (_, index) =>
      added(`I_${index}`, index + 1),
    );
    answer = (issueId) =>
      issueId === "I_0" ? { ok: false, outcome: "rejected" } : POSTED;
    const run = round();
    await run();
    posts = [];

    await run();

    expect(posts.map((post) => post.issueId)).toEqual([
      `I_${MAX_WRITES_PER_ROUND}`,
      "I_0",
    ]);
  });

  test("waits between two writes and not before the first", async () => {
    pending = [added("I_1"), added("I_2", 2)];

    await round()();

    expect(pauses).toEqual([WRITE_PAUSE_MS]);
  });

  test("stops when the intake is turned off while it waits", async () => {
    pending = [added("I_1"), added("I_2", 2)];
    const run = round();
    answer = () => {
      on = false;
      return POSTED;
    };

    await run();

    expect(posts.map((post) => post.issueId)).toEqual(["I_1"]);
  });

  test("reports an error of the store", async () => {
    pending = [added("I_1"), added("I_2", 2)];
    storeFails = true;

    await round()();

    expect(errors).toHaveLength(2);
  });

  test("goes on with the next notice after an error of the store", async () => {
    pending = [added("I_1"), added("I_2", 2)];
    storeFails = true;

    await round()();

    expect(posts).toHaveLength(2);
  });

  test("does not log the body of a notice", async () => {
    pending = [added("I_1", 27)];

    await round()();

    expect(logs.join("\n")).not.toContain("作業項目");
  });
});

describe("a notice that is not written", () => {
  const OLD = new Date(NOW.getTime() - NOTICE_EXPIRY_MS - 1);

  test("is skipped without a post when it is older than the limit", async () => {
    pending = [added("I_1", 1, OLD)];

    await round()();

    expect({ posts: posts.length, noticed, skipped }).toEqual({
      posts: 0,
      noticed: [],
      skipped: ["I_1"],
    });
  });

  test("is written when it is exactly at the limit", async () => {
    pending = [added("I_1", 1, new Date(NOW.getTime() - NOTICE_EXPIRY_MS))];

    await round()();

    expect(posts).toHaveLength(1);
  });

  test("is skipped without a post for a reason of a decline that is old", async () => {
    pending = [declined("I_1", "edited_by_other", OLD)];

    await round()();

    expect({ posts: posts.length, noticed, skipped }).toEqual({
      posts: 0,
      noticed: [],
      skipped: ["I_1"],
    });
  });

  test("does not use up the writes of the round", async () => {
    pending = [
      ...Array.from({ length: MAX_WRITES_PER_ROUND }, (_, index) =>
        added(`I_old${index}`, index + 1, OLD),
      ),
      added("I_new", 99),
    ];

    await round()();

    expect(posts.map((post) => post.issueId)).toEqual(["I_new"]);
  });

  test("is skipped without a post when the work item was canceled because its Issue is closed", async () => {
    pending = [added("I_1", 5)];
    closedItems = ["item-5"];

    await round()();

    expect({ posts: posts.length, noticed, skipped }).toEqual({
      posts: 0,
      noticed: [],
      skipped: ["I_1"],
    });
  });

  test("is not held back for a decline when the work item has the same ID as a closed one", async () => {
    pending = [declined("I_1", "edited_by_other")];
    closedItems = ["item-1"];

    await round()();

    expect(posts).toHaveLength(1);
  });

  test("logs why it was not written, without the text", async () => {
    pending = [added("I_1", 1, OLD)];

    await round()();

    expect(logs).toEqual([
      "Did not write the added comment on the Issue acme/blog#7: it is older than a day",
    ]);
  });

  test("goes on with the next notice when the store failed", async () => {
    pending = [added("I_1", 1, OLD), added("I_2", 2)];
    storeFails = true;

    await round()();

    expect(posts.map((post) => post.issueId)).toEqual(["I_2"]);
  });
});
