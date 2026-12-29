import { describe, expect, test } from "bun:test";

import {
  leftoverDecisionFailureOf,
  leftoverIssuesOf,
  leftoverNoticeOf,
} from "@/client/features/work-items/lib/issue-leftover";
import type { LeftoverIssue } from "@/shared/api-types";

function item(id: string, productId: string | null): LeftoverIssue {
  return {
    id,
    number: 1,
    title: id,
    productId,
    mergedAt: "2026-12-20T00:00:00.000Z",
    issue: {
      repository: "acme/web",
      number: 7,
      url: "https://github.com/acme/web/issues/7",
    },
    issueLeftover: {
      state: "open",
      closable: true,
      omissions: { kind: "unknown" },
      pullRequestUrl: null,
    },
  };
}

describe("leftoverIssuesOf", () => {
  const items = [item("a", "p-1"), item("b", null), item("c", "p-2")];

  test.each([
    ["all of them without a product", undefined, ["a", "b", "c"]],
    ["only those of the product", "p-2", ["c"]],
  ])("lists %s", (_case, productId, expected) => {
    expect(leftoverIssuesOf(items, productId).map(({ id }) => id)).toEqual(
      expected,
    );
  });
});

describe("leftoverNoticeOf", () => {
  test.each([
    ["open", true, [true, true]],
    ["open", false, [false, true]],
    ["unreadable", true, [true, true]],
    ["close_failed", true, [true, true]],
    ["closing", false, [false, false]],
    ["closing", true, [false, false]],
  ] as const)(
    "offers what can be chosen (%s, closable: %s)",
    (state, closable, expected) => {
      const notice = leftoverNoticeOf({ state, closable });

      expect([notice.offersClose, notice.offersKeep]).toEqual([...expected]);
    },
  );

  test("tells that the Issue is still being closed", () => {
    expect(
      leftoverNoticeOf({ state: "closing", closable: false }).detail,
    ).toContain("閉じている途中です");
  });

  test("does not tell an Issue that cannot be read as open", () => {
    const { title, detail } = leftoverNoticeOf({
      state: "unreadable",
      closable: true,
    });

    expect(`${title}${detail}`).not.toContain("開いた");
  });

  test("tells to choose again after the close failed", () => {
    expect(leftoverNoticeOf({ state: "close_failed", closable: true })).toEqual(
      {
        title: "元の Issue は閉じられませんでした",
        detail:
          "もう一度選べます。「閉じる」を選ぶとファクトリーが Issue を閉じます。「残す」を選ぶと Issue には触れず、今後は知らせません。",
        offersClose: true,
        offersKeep: true,
      },
    );
  });

  test("sends to GitHub to close an Issue of another repository", () => {
    expect(
      leftoverNoticeOf({ state: "open", closable: false }).detail,
    ).toContain("GitHub で閉じてください");
  });
});

describe("leftoverDecisionFailureOf", () => {
  test("reloads and tells why the decision was refused", () => {
    expect(
      leftoverDecisionFailureOf({
        ok: false,
        reason: "conflict",
        conflict: "issue_in_other_repository",
      }),
    ).toEqual({
      reload: true,
      retry: false,
      message:
        "元の Issue は PR と違うリポジトリにあるので、ファクトリーからは閉じられません。",
    });
  });

  test("reloads when the item is gone", () => {
    expect(
      leftoverDecisionFailureOf({ ok: false, reason: "not_found" }),
    ).toEqual({
      reload: true,
      retry: false,
      message: "このタスクの元の Issue は、今は閉じるか残すかを選べません。",
    });
  });

  test.each(["network", "server"] as const)(
    "asks to try again without reloading (%s)",
    (reason) => {
      expect(leftoverDecisionFailureOf({ ok: false, reason })).toMatchObject({
        reload: false,
        retry: true,
      });
    },
  );
});
