import { describe, expect, test } from "bun:test";

import { createDecideLeftoverIssue } from "@/server/application/decide-leftover-issue";
import type { IssueLeftoverTarget } from "@/server/application/ports/issue-leftover-store";
import {
  type LeftoverClosableDeps,
  readIssueLeftover,
} from "@/server/application/read-issue-leftover";
import type { IssueClosureRecord } from "@/server/domain/issue-closure";
import type { LeftoverIssueAction } from "@/server/domain/issue-leftover";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-20T12:00:00.000Z");
const READ_AT = new Date("2026-12-20T10:00:00.000Z");

const ISSUE = {
  id: "I_1",
  repository: "acme/web",
  repositoryId: "R_1",
  number: 3,
  url: "https://github.com/acme/web/issues/3",
};
const ITEM: WorkItem = {
  id: "item-1",
  number: 12,
  position: 1,
  effectiveProductId: "product-1",
  title: "Add search",
  kind: "feature",
  description: "",
  // 選んだプロダクトはなく、リポジトリから決まるタスク。登録した行は、効いているプロダクトで引く。
  productId: null,
  repository: "acme/web",
  pattern: null,
  patternJudgedAt: null,
  patternChosenBy: null,
  patternReason: null,
  source: "github_issue",
  status: "done",
  startAfter: null,
  createdAt: READ_AT,
  updatedAt: READ_AT,
};
const PENDING: IssueClosureRecord = {
  requestedAt: READ_AT,
  commentedAt: null,
  closedAt: null,
  gaveUpAt: null,
};

function setUp(
  overrides: {
    readonly target?: Partial<IssueLeftoverTarget> | null;
    readonly issue?: Partial<typeof ISSUE> | null;
    /** 登録したリポジトリの行の、GitHub の ID。 */
    readonly registeredId?: string | null;
  } = {},
) {
  const { target = {}, issue = {}, registeredId = "R_1" } = overrides;
  const calls: unknown[][] = [];
  const linked = issue === null ? undefined : { ...ISSUE, ...issue };
  const found: IssueLeftoverTarget = {
    workItemId: ITEM.id,
    workItemNumber: ITEM.number,
    title: ITEM.title,
    runId: "run-1",
    mergedAt: READ_AT,
    pullRequest: {
      repository: "acme/web",
      repositoryId: "R_1",
      number: 7,
      url: "https://github.com/acme/web/pull/7",
    },
    issue: linked ?? ISSUE,
    record: {
      openSeenAt: READ_AT,
      unreadableAt: null,
      closedSeenAt: null,
      keptAt: null,
    },
    closure: undefined,
    ...target,
  };
  const deps: LeftoverClosableDeps = {
    workItems: { findById: (id) => (id === ITEM.id ? ITEM : undefined) },
    issues: { findByWorkItem: () => linked },
    splits: { findParentOf: () => undefined },
    products: {
      findRepository: (productId, fullName) =>
        productId === ITEM.effectiveProductId
          ? {
              id: "repository-1",
              productId,
              fullName,
              githubId: registeredId,
              createdAt: READ_AT,
              lastCheck: null,
            }
          : undefined,
    },
  };
  const decide = createDecideLeftoverIssue({
    ...deps,
    leftovers: {
      findTarget: () => (target === null ? undefined : found),
      keep: (...args) => calls.push(["keep", ...args]),
    },
    closures: { request: (...args) => calls.push(["request", ...args]) },
    clock: { now: () => NOW },
    onMayClose: () => calls.push(["round"]),
  });
  // 知らせが、閉じてよいと言うか。
  const shownClosable = () =>
    readIssueLeftover(found, { ...deps, runs: { prBodies: () => [] } })
      ?.closable;
  return { decide, calls, shownClosable };
}

const REQUESTED = [
  ["request", "I_1", "left_open_after_merge", NOW, "screen"],
  ["round"],
];

describe("createDecideLeftoverIssue", () => {
  test("plans to close the Issue and asks for a round", () => {
    const { decide, calls } = setUp();

    expect([
      decide("item-1", { action: "close", entry: "screen" }),
      calls,
    ]).toEqual([{ ok: true }, REQUESTED]);
  });

  test("keeps the Issue without asking for a round", () => {
    const { decide, calls } = setUp();

    expect([
      decide("item-1", { action: "keep", entry: "screen" }),
      calls,
    ]).toEqual([{ ok: true }, [["keep", "I_1", NOW, "screen"]]]);
  });

  test.each([
    ["close", "request"],
    ["keep", "keep"],
  ] as const)("records the entry that chose to %s", (action, written) => {
    const { decide, calls } = setUp();

    decide("item-1", { action, entry: "mcp" });

    expect([calls[0]?.[0], calls[0]?.at(-1)]).toEqual([written, "mcp"]);
  });

  test.each(["close", "keep"] as const)(
    "answers that an unknown item is not found (%s)",
    (action) => {
      const { decide, calls } = setUp();

      expect([decide("item-2", { action, entry: "screen" }), calls]).toEqual([
        { ok: false, reason: "not_found" },
        [],
      ]);
    },
  );

  const undecidable: readonly [string, Partial<IssueLeftoverTarget> | null][] =
    [
      ["is not a target", null],
      ["was never read", { record: undefined }],
      ["is being closed", { closure: PENDING }],
      ["was closed", { closure: { ...PENDING, closedAt: READ_AT } }],
    ];
  test.each(
    undecidable.flatMap(([name, target]) =>
      (["close", "keep"] as const).map(
        (action) => [name, action, target] as const,
      ),
    ),
  )(
    "refuses an item whose Issue %s (%s)",
    (_name, action: LeftoverIssueAction, target) => {
      const { decide, calls } = setUp({ target });

      expect([decide("item-1", { action, entry: "screen" }), calls]).toEqual([
        { ok: false, reason: "issue_not_decidable" },
        [],
      ]);
    },
  );

  test("plans again after an earlier plan gave up", () => {
    const { decide, calls } = setUp({
      target: { closure: { ...PENDING, gaveUpAt: READ_AT } },
    });

    decide("item-1", { action: "close", entry: "screen" });

    expect(calls).toEqual(REQUESTED);
  });

  describe("for an Issue in another repository", () => {
    const OTHER = { issue: { repository: "acme/issues", repositoryId: "R_2" } };

    test("refuses to close it", () => {
      const { decide, calls } = setUp(OTHER);

      expect([
        decide("item-1", { action: "close", entry: "screen" }),
        calls,
      ]).toEqual([{ ok: false, reason: "issue_in_other_repository" }, []]);
    });

    test("keeps it", () => {
      const { decide, calls } = setUp(OTHER);

      decide("item-1", { action: "keep", entry: "screen" });

      expect(calls).toEqual([["keep", "I_1", NOW, "screen"]]);
    });
  });

  test("trusts the repository of the run over the one that is registered now", () => {
    const { decide } = setUp({
      issue: { repositoryId: "R_2" },
      registeredId: "R_2",
    });

    expect(decide("item-1", { action: "close", entry: "screen" })).toEqual({
      ok: false,
      reason: "issue_in_other_repository",
    });
  });

  describe("when the run has no ID of its repository", () => {
    const NO_ID = {
      pullRequest: {
        repository: "acme/web",
        repositoryId: null,
        number: 7,
        url: null,
      },
    };

    test.each([
      ["the same name with another registered ID", {}, "R_2", false],
      [
        "a renamed repository with the same registered ID",
        { repository: "acme/old" },
        "R_1",
        true,
      ],
      ["the same name without a registered ID", {}, null, true],
      [
        "another name without a registered ID",
        { repository: "acme/old" },
        null,
        false,
      ],
    ])(
      "shows and decides the same for %s",
      (_case, issue, registeredId, expected) => {
        const { decide, shownClosable } = setUp({
          target: NO_ID,
          issue,
          registeredId,
        });

        expect([
          shownClosable(),
          decide("item-1", { action: "close", entry: "screen" }).ok,
        ]).toEqual([expected, expected]);
      },
    );
  });

  test("does not close an Issue whose link to the item is gone", () => {
    const { decide } = setUp({ issue: null });

    expect(decide("item-1", { action: "close", entry: "screen" })).toEqual({
      ok: false,
      reason: "issue_in_other_repository",
    });
  });
});
