import { describe, expect, test } from "bun:test";

import type {
  ChangeRequest,
  ChangeRequestEntry,
  GithubEntryOrigin,
} from "@/server/domain/change-request";
import { humanRequestsOf } from "@/server/domain/origin-request";

const FIRST = new Date("2026-12-01T09:00:00.000Z");
const SECOND = new Date("2026-12-02T09:00:00.000Z");

function entry(overrides: Partial<ChangeRequestEntry>): ChangeRequestEntry {
  return {
    id: "entry-1",
    kind: "screen",
    body: "Rename the button.",
    github: null,
    reply: null,
    ...overrides,
  };
}

function comment(nodeId: string, path: string | null): GithubEntryOrigin {
  return {
    nodeId,
    databaseId: 1,
    threadNodeId: null,
    path,
    line: 12,
    originalLine: 12,
    startLine: null,
    diffHunk: null,
    commitOid: null,
    outdated: false,
    inForeignThread: false,
    commentedAt: FIRST,
  };
}

function request(
  entries: readonly ChangeRequestEntry[],
  overrides: Partial<ChangeRequest> = {},
): ChangeRequest {
  return {
    id: "request-1",
    workItemId: "origin",
    originRunId: "run-1",
    entries,
    requestedAt: FIRST,
    runId: "run-2",
    withdrawnAt: null,
    ...overrides,
  };
}

describe("humanRequestsOf", () => {
  test("keeps the source, the text, the time, and the answer", () => {
    expect(
      humanRequestsOf([
        request([
          entry({
            reply: { kind: "decline", body: "No.", repliedAt: SECOND },
          }),
        ]),
      ]),
    ).toEqual([
      {
        kind: "screen",
        body: "Rename the button.",
        location: null,
        inForeignThread: false,
        requestedAt: FIRST,
        answer: { kind: "decline", body: "No." },
      },
    ]);
  });

  test("puts the newest first, inside a request too", () => {
    expect(
      humanRequestsOf([
        request([entry({ body: "third" }), entry({ body: "fourth" })], {
          requestedAt: SECOND,
        }),
        request([entry({ body: "first" }), entry({ body: "second" })]),
      ]).map(({ body }) => body),
    ).toEqual(["fourth", "third", "second", "first"]);
  });

  test("leaves out what the factory queued and the fixed text of a conflict", () => {
    expect(
      humanRequestsOf([
        request([
          entry({ kind: "conflict" }),
          entry({ kind: "auto_conflict" }),
          entry({ kind: "review_finding" }),
        ]),
      ]),
    ).toEqual([]);
  });

  test("leaves out a withdrawn request", () => {
    expect(
      humanRequestsOf([request([entry({})], { withdrawnAt: SECOND })]),
    ).toEqual([]);
  });

  test("tells the place of a comment on the diff", () => {
    expect(
      humanRequestsOf([
        request([
          entry({ kind: "issue_comment", github: comment("C_2", null) }),
          entry({ kind: "review_comment", github: comment("C_1", "src/a.ts") }),
        ]),
      ]).map(({ location }) => location),
    ).toEqual(["src/a.ts:12", null]);
  });

  test("tells a reply in a thread that someone else wrote in", () => {
    const github = { ...comment("C_1", "src/a.ts"), inForeignThread: true };

    expect(
      humanRequestsOf([request([entry({ kind: "review_comment", github })])]),
    ).toMatchObject([{ inForeignThread: true }]);
  });

  test("keeps a comment that was carried over only once, from the newest request", () => {
    const carried = entry({ kind: "review", github: comment("C_1", null) });

    expect(
      humanRequestsOf([
        request([carried], { requestedAt: SECOND }),
        request([carried]),
      ]).map(({ requestedAt }) => requestedAt),
    ).toEqual([SECOND]);
  });
});
