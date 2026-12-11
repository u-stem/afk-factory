import { beforeEach, describe, expect, test } from "bun:test";

import { createCloseIssues } from "@/server/application/close-issues";
import type {
  CloseAnswer,
  GithubIssues,
  IssueState,
} from "@/server/application/ports/github-issues";
import type { WriteAnswer } from "@/server/application/ports/github-replies";
import type { PendingClosure } from "@/server/application/ports/issue-closure-store";
import {
  MAX_WRITES_PER_ROUND,
  WRITE_PAUSE_MS,
} from "@/server/application/post-github-replies";
import {
  CLOSE_ISSUE_EXPIRY_MS,
  issueClosingNoticeText,
} from "@/server/domain/issue-closure";

const NOW = new Date("2026-12-11T13:00:00.000Z");
const POSTED: WriteAnswer = {
  ok: true,
  comment: { nodeId: "IC_1", url: "https://github.com/acme/blog/issues/7" },
};

function closure(
  id: string,
  overrides: Partial<PendingClosure> = {},
): PendingClosure {
  return {
    issueId: id,
    repository: "acme/blog",
    number: 7,
    workItemNumber: 3,
    requestedAt: new Date(NOW.getTime() - 60_000),
    commentedAt: null,
    ...overrides,
  };
}

let pending: PendingClosure[];
let commented: string[];
let closed: string[];
let gaveUp: string[];
let comments: { issueId: string; body: string }[];
let closes: string[];
let reads: string[];
let pauses: number[];
let logs: string[];
let errors: unknown[];
let states: (id: string) => IssueState | undefined;
let readFailure: "gh_rate_limited" | "gh_network" | undefined;
let commentAnswer: (id: string) => WriteAnswer;
let closeAnswer: (id: string) => CloseAnswer;
let gaveUpFails: boolean;

beforeEach(() => {
  pending = [];
  commented = [];
  closed = [];
  gaveUp = [];
  comments = [];
  closes = [];
  reads = [];
  pauses = [];
  logs = [];
  errors = [];
  states = () => "open";
  readFailure = undefined;
  commentAnswer = () => POSTED;
  closeAnswer = () => ({ ok: true });
  gaveUpFails = false;
});

function round() {
  const github: Pick<
    GithubIssues,
    "readIssueStates" | "commentOnIssue" | "closeIssue"
  > = {
    readIssueStates: async (ids) => {
      reads.push(...ids);
      if (readFailure !== undefined) return { ok: false, failure: readFailure };
      const map = new Map<string, IssueState>();
      for (const id of ids) {
        const state = states(id);
        if (state !== undefined) map.set(id, state);
      }
      return { ok: true, value: map };
    },
    commentOnIssue: async ({ issueId, body }) => {
      comments.push({ issueId, body });
      return commentAnswer(issueId);
    },
    closeIssue: async (issueId) => {
      closes.push(issueId);
      return closeAnswer(issueId);
    },
  };
  return createCloseIssues({
    store: {
      findByWorkItem: () => undefined,
      listPending: () => pending,
      markCommented: (id) => {
        commented.push(id);
        pending = pending.map((c) =>
          c.issueId === id ? { ...c, commentedAt: NOW } : c,
        );
      },
      markClosed: (id) => {
        closed.push(id);
        pending = pending.filter((c) => c.issueId !== id);
      },
      markGaveUp: (id) => {
        if (gaveUpFails) throw new Error("write failed");
        gaveUp.push(id);
        pending = pending.filter((c) => c.issueId !== id);
      },
    },
    github,
    clock: { now: () => NOW },
    pause: async (ms) => {
      pauses.push(ms);
    },
    log: (message) => logs.push(message),
    onError: (error) => errors.push(error),
  });
}

describe("createCloseIssues", () => {
  test("writes the fixed comment, then closes the Issue, and records both", async () => {
    pending = [closure("I_1")];

    await round()();

    expect([comments, closes, commented, closed]).toEqual([
      [{ issueId: "I_1", body: issueClosingNoticeText(3) }],
      ["I_1"],
      ["I_1"],
      ["I_1"],
    ]);
  });

  test("does nothing without a pending closure", async () => {
    await round()();

    expect([reads, comments, closes]).toEqual([[], [], []]);
  });

  test("neither comments nor closes an Issue that is already closed, and records it as closed", async () => {
    pending = [closure("I_1")];
    states = () => "closed";

    await round()();

    expect([comments, closes, commented, closed]).toEqual([
      [],
      [],
      [],
      ["I_1"],
    ]);
  });

  test("does not write the comment again when only the close is left", async () => {
    pending = [closure("I_1", { commentedAt: NOW })];

    await round()();

    expect([comments, closes]).toEqual([[], ["I_1"]]);
  });

  test("does not write to an Issue whose state it cannot read, and tries again later", async () => {
    pending = [closure("I_1")];
    states = () => undefined;

    await round()();

    expect([comments, closes, closed]).toEqual([[], [], []]);
  });

  test("ends the round when reading the state hits the rate limit", async () => {
    pending = [closure("I_1"), closure("I_2")];
    readFailure = "gh_rate_limited";

    await round()();

    expect(reads).toEqual(["I_1"]);
  });

  test("goes on to the next closure when reading the state fails otherwise", async () => {
    pending = [closure("I_1"), closure("I_2")];
    readFailure = "gh_network";

    await round()();

    expect(reads).toEqual(["I_1", "I_2"]);
  });

  describe("the comment", () => {
    test("is not closed over when GitHub refuses it, and is tried again later", async () => {
      pending = [closure("I_1")];
      commentAnswer = () => ({ ok: false, outcome: "rejected" });

      await round()();

      expect([closes, commented, closed]).toEqual([[], [], []]);
    });

    test("ends the round when it hits the rate limit", async () => {
      pending = [closure("I_1"), closure("I_2")];
      commentAnswer = () => ({ ok: false, outcome: "rate_limited" });

      await round()();

      expect(comments.length).toBe(1);
    });

    test("counts as written when it is not known whether it was, and the close goes on", async () => {
      pending = [closure("I_1")];
      commentAnswer = () => ({ ok: false, outcome: "unknown" });

      await round()();

      expect([commented, closes]).toEqual([["I_1"], ["I_1"]]);
    });
  });

  describe("the close", () => {
    test("is tried again in the next round when GitHub refuses it, without writing the comment again", async () => {
      pending = [closure("I_1")];
      closeAnswer = () => ({ ok: false, outcome: "rejected" });
      const run = round();

      await run();
      await run();

      expect([comments.length, closes.length]).toEqual([1, 2]);
    });

    test("is tried again when it is not known whether it happened", async () => {
      pending = [closure("I_1")];
      closeAnswer = () => ({ ok: false, outcome: "unknown" });

      await round()();

      expect(closed).toEqual([]);
    });

    test("ends the round when it hits the rate limit", async () => {
      pending = [closure("I_1"), closure("I_2")];
      closeAnswer = () => ({ ok: false, outcome: "rate_limited" });

      await round()();

      expect(closes.length).toBe(1);
    });

    test("records as closed in a later round when the Issue turned out to be closed", async () => {
      pending = [closure("I_1")];
      closeAnswer = () => ({ ok: false, outcome: "unknown" });
      const run = round();
      await run();
      states = () => "closed";

      await run();

      expect([comments.length, closes.length, closed]).toEqual([1, 1, ["I_1"]]);
    });
  });

  describe("the expiry", () => {
    const OLD = new Date(NOW.getTime() - CLOSE_ISSUE_EXPIRY_MS - 1);

    test("gives up an old closure without writing anything", async () => {
      pending = [closure("I_1", { requestedAt: OLD })];

      await round()();

      expect([gaveUp, reads, comments, closes]).toEqual([["I_1"], [], [], []]);
    });

    test("does not count the closure that gave up against the writes of the round", async () => {
      pending = [closure("I_old", { requestedAt: OLD }), closure("I_1")];

      await round()();

      expect([closes, pauses]).toEqual([["I_1"], []]);
    });
  });

  describe("the limits of a round", () => {
    test("does at most the number of writes of a round, with a pause between", async () => {
      pending = Array.from({ length: MAX_WRITES_PER_ROUND + 2 }, (_, i) =>
        closure(`I_${i}`),
      );

      await round()();

      expect([closes.length, pauses]).toEqual([
        MAX_WRITES_PER_ROUND,
        Array.from({ length: MAX_WRITES_PER_ROUND - 1 }, () => WRITE_PAUSE_MS),
      ]);
    });

    test("tries a closure that it has not tried before the ones that were refused", async () => {
      pending = Array.from({ length: MAX_WRITES_PER_ROUND }, (_, i) =>
        closure(`I_${i}`),
      );
      closeAnswer = () => ({ ok: false, outcome: "rejected" });
      const run = round();
      await run();
      pending = [...pending, closure("I_new")];
      closes = [];

      await run();

      expect(closes[0]).toBe("I_new");
    });
  });

  describe("the log", () => {
    test("writes a refused attempt once, and not the body", async () => {
      pending = [closure("I_1")];
      closeAnswer = () => ({ ok: false, outcome: "rejected" });
      const run = round();

      await run();
      await run();

      expect(logs.filter((line) => line.includes("Could not close"))).toEqual([
        "Could not close the Issue acme/blog#7: it is tried again in a later round",
      ]);
    });

    test("never writes the text of the comment", async () => {
      pending = [closure("I_1")];

      await round()();

      expect(logs.some((line) => line.includes("afk-factory が"))).toBe(false);
    });
  });

  test("passes an exception of one closure to onError and goes on", async () => {
    pending = [closure("I_1"), closure("I_2")];
    commentAnswer = (id) => {
      if (id === "I_1") throw new Error("boom");
      return POSTED;
    };

    await round()();

    expect([errors.length, closes]).toEqual([1, ["I_2"]]);
  });

  test("passes an exception of the record of giving up to onError and goes on", async () => {
    pending = [
      closure("I_old", {
        requestedAt: new Date(NOW.getTime() - CLOSE_ISSUE_EXPIRY_MS - 1),
      }),
      closure("I_1"),
    ];
    gaveUpFails = true;

    await round()();

    expect([errors.length, closes]).toEqual([1, ["I_1"]]);
  });
});
