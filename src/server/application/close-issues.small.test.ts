import { beforeEach, describe, expect, test } from "bun:test";

import { createCloseIssues } from "@/server/application/close-issues";
import {
  MAX_WRITES_PER_ROUND,
  WRITE_PAUSE_MS,
} from "@/server/application/github-write-round";
import type {
  CloseAnswer,
  GithubIssues,
  IssueState,
} from "@/server/application/ports/github-issues";
import type { WriteAnswer } from "@/server/application/ports/github-replies";
import type { PendingClosure } from "@/server/application/ports/issue-closure-store";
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
    closedAt: null,
    commentedAt: null,
    reason: "no_change_needed",
    inTrash: false,
    ...overrides,
  };
}

let pending: PendingClosure[];
let commented: string[];
let closed: string[];
let closedByOther: string[];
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
let commentedFails: number;
let events: string[];

beforeEach(() => {
  pending = [];
  commented = [];
  closed = [];
  closedByOther = [];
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
  commentedFails = 0;
  events = [];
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
      events.push("comment");
      return commentAnswer(issueId);
    },
    closeIssue: async (issueId) => {
      closes.push(issueId);
      events.push("close");
      return closeAnswer(issueId);
    },
  };
  return createCloseIssues({
    store: {
      findByWorkItem: () => undefined,
      listPending: () => pending,
      markCommented: (id) => {
        if (commentedFails > 0) {
          commentedFails -= 1;
          throw new Error("write failed");
        }
        commented.push(id);
        pending = pending.filter((c) => c.issueId !== id);
      },
      markClosed: (id) => {
        closed.push(id);
        pending = pending.map((c) =>
          c.issueId === id ? { ...c, closedAt: NOW } : c,
        );
      },
      markClosedByOther: (id) => {
        closedByOther.push(id);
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
  test("closes the Issue first, then writes the fixed comment, and records both", async () => {
    pending = [closure("I_1")];

    await round()();

    expect([events, comments, closed, commented]).toEqual([
      ["close", "comment"],
      [{ issueId: "I_1", body: issueClosingNoticeText(3) }],
      ["I_1"],
      ["I_1"],
    ]);
  });

  test("writes the comment for a parent whose children are all done", async () => {
    pending = [closure("I_1", { reason: "children_done" })];

    await round()();

    expect(comments).toEqual([
      { issueId: "I_1", body: issueClosingNoticeText(3, "children_done") },
    ]);
  });

  test("does nothing without a pending closure", async () => {
    await round()();

    expect([reads, comments, closes]).toEqual([[], [], []]);
  });

  test("neither comments nor closes an Issue that was closed from the start, and records it as closed by another", async () => {
    pending = [closure("I_1")];
    states = () => "closed";

    await round()();

    expect([comments, closes, closed, closedByOther]).toEqual([
      [],
      [],
      [],
      ["I_1"],
    ]);
  });

  test("writes the comment on an Issue that it closed in an earlier round, even though the Issue is closed now", async () => {
    pending = [closure("I_1", { closedAt: NOW })];
    states = () => "closed";

    await round()();

    expect([closes, comments.length, commented]).toEqual([[], 1, ["I_1"]]);
  });

  test("does not read the state of an Issue that it closed in an earlier round", async () => {
    pending = [closure("I_1", { closedAt: NOW })];

    await round()();

    expect(reads).toEqual([]);
  });

  test("closes an Issue whose comment was recorded before it, and does not write the comment", async () => {
    pending = [closure("I_1", { commentedAt: NOW })];

    await round()();

    expect([closes, comments]).toEqual([["I_1"], []]);
  });

  test("does not write the comment again when it was written", async () => {
    pending = [closure("I_1", { closedAt: NOW, commentedAt: NOW })];

    await round()();

    expect([comments, closes]).toEqual([[], []]);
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

  describe("the close", () => {
    test("writes nothing while GitHub refuses it", async () => {
      pending = [closure("I_1")];
      closeAnswer = () => ({ ok: false, outcome: "rejected" });

      await round()();

      expect([comments, commented, closed]).toEqual([[], [], []]);
    });

    test("is tried again in the next round when GitHub refuses it", async () => {
      pending = [closure("I_1")];
      closeAnswer = () => ({ ok: false, outcome: "rejected" });
      const run = round();

      await run();
      await run();

      expect([comments.length, closes.length]).toEqual([0, 2]);
    });

    test("is tried again when it is not known whether it happened, and writes nothing", async () => {
      pending = [closure("I_1")];
      closeAnswer = () => ({ ok: false, outcome: "unknown" });

      await round()();

      expect([closed, comments]).toEqual([[], []]);
    });

    test("ends the round when it hits the rate limit", async () => {
      pending = [closure("I_1"), closure("I_2")];
      closeAnswer = () => ({ ok: false, outcome: "rate_limited" });

      await round()();

      expect(closes.length).toBe(1);
    });

    test("is recorded as closed by another when a later round finds the Issue closed after an unknown answer", async () => {
      pending = [closure("I_1")];
      closeAnswer = () => ({ ok: false, outcome: "unknown" });
      const run = round();
      await run();
      states = () => "closed";

      await run();

      expect([comments.length, closes.length, closedByOther]).toEqual([
        0,
        1,
        ["I_1"],
      ]);
    });
  });

  describe("the comment", () => {
    test("is tried again in the next round when GitHub refuses it, without closing again", async () => {
      pending = [closure("I_1")];
      commentAnswer = () => ({ ok: false, outcome: "rejected" });
      const run = round();

      await run();
      await run();

      expect([closes.length, comments.length, commented]).toEqual([1, 2, []]);
    });

    test("ends the round when it hits the rate limit", async () => {
      pending = [closure("I_1"), closure("I_2")];
      commentAnswer = () => ({ ok: false, outcome: "rate_limited" });

      await round()();

      expect(comments.length).toBe(1);
    });

    test("counts as written when it is not known whether it was", async () => {
      pending = [closure("I_1")];
      commentAnswer = () => ({ ok: false, outcome: "unknown" });

      await round()();

      expect([closed, commented]).toEqual([["I_1"], ["I_1"]]);
    });

    test("is not written again in the same run when the record of it failed", async () => {
      pending = [closure("I_1")];
      commentedFails = 1;
      const run = round();

      await run();
      await run();

      expect([comments.length, commented]).toEqual([1, ["I_1"]]);
    });

    test("is not written again in the same run when the record of it failed, and the close is not repeated either", async () => {
      pending = [closure("I_1")];
      commentedFails = 1;
      const run = round();

      await run();
      await run();

      expect(closes.length).toBe(1);
    });
  });

  describe("the expiry", () => {
    const OLD = new Date(NOW.getTime() - CLOSE_ISSUE_EXPIRY_MS - 1);

    test("gives up an old closure without writing anything", async () => {
      pending = [closure("I_1", { requestedAt: OLD })];

      await round()();

      expect([gaveUp, reads, comments, closes]).toEqual([["I_1"], [], [], []]);
    });

    test("gives up the comment of an Issue that is closed, without writing it", async () => {
      pending = [closure("I_1", { requestedAt: OLD, closedAt: NOW })];

      await round()();

      expect([gaveUp, comments]).toEqual([["I_1"], []]);
    });

    test("gives up a closure of an item in the trash that is old, and does not try the others of the trash", async () => {
      pending = [
        closure("I_old", { requestedAt: OLD, inTrash: true }),
        closure("I_trash", { inTrash: true }),
      ];

      await round()();

      expect([gaveUp, reads, closes]).toEqual([["I_old"], [], []]);
    });

    test("gives up a closure of a work item that was purged and is old, and does not try the others", async () => {
      pending = [
        closure("I_old", { requestedAt: OLD, workItemNumber: null }),
        closure("I_purged", { workItemNumber: null }),
      ];

      await round()();

      expect([gaveUp, reads, closes]).toEqual([["I_old"], [], []]);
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

    test("writes a refused close after an unreadable state was written", async () => {
      pending = [closure("I_1")];
      readFailure = "gh_network";
      const run = round();
      await run();
      readFailure = undefined;
      closeAnswer = () => ({ ok: false, outcome: "rejected" });

      await run();

      expect(logs.filter((line) => line.includes("Could not"))).toEqual([
        "Could not read the state of the Issue acme/blog#7: it is tried again in a later round",
        "Could not close the Issue acme/blog#7: it is tried again in a later round",
      ]);
    });

    test("writes a refused comment once, apart from the close", async () => {
      pending = [closure("I_1")];
      commentAnswer = () => ({ ok: false, outcome: "rejected" });
      const run = round();

      await run();
      await run();

      expect(
        logs.filter((line) => line.includes("Could not write the comment")),
      ).toEqual([
        "Could not write the comment on the Issue acme/blog#7: it is tried again in a later round",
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
    closeAnswer = (id) => {
      if (id === "I_1") throw new Error("boom");
      return { ok: true };
    };

    await round()();

    expect([errors.length, closes]).toEqual([1, ["I_1", "I_2"]]);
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
