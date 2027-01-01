// 詳細の材料と一覧の材料から、次に動くのが誰かが、同じに決まることを確かめる。
// 一覧はマージの後の問題を、詳細は CI の様子を、サーバーから受け取るので、サーバーの決め方から両方を作って突き合わせる。
import { describe, expect, test } from "bun:test";

import {
  detailSectionItemOf,
  type SectionItem,
} from "@/client/features/work-items/lib/detail-section-item";
import { statusToneOf } from "@/client/features/work-items/lib/status-tone";
import {
  POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS,
  postMergeDetailStateOf,
  postMergeProblemOf,
} from "@/server/domain/post-merge";
import {
  WORK_ITEM_STATUSES,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import {
  childrenProgressOf,
  type ChildState,
} from "@/server/domain/work-item-split";
import { sectionOf } from "@/shared/work-item-sections";

const MERGED_AT = new Date("2026-12-20T00:00:00.000Z");
const SOON = new Date(MERGED_AT.getTime() + 1);
const LATE = new Date(
  MERGED_AT.getTime() + POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS,
);

type DetailItem = Parameters<typeof detailSectionItemOf>[0];

const NO_WAIT = { findingFixWait: null, factoryWait: null } as const;

// 同じマージの記録から、一覧と詳細が受け取るタスクを作る。
function mergedItem(
  status: WorkItemStatus,
  ci: Parameters<typeof postMergeProblemOf>[0]["ci"],
  now: Date,
  watched: boolean,
): { list: SectionItem; detail: DetailItem } {
  const merge = { status, ci, mergedAt: MERGED_AT };
  const common = { ...NO_WAIT, status, childrenProgress: null };
  return {
    list: { ...common, postMergeProblem: postMergeProblemOf(merge, now) },
    detail: {
      ...common,
      postMerge: postMergeDetailStateOf({ ...merge, watched }, now),
    },
  };
}

// 同じサブタスクから、一覧と詳細が受け取る親を作る。一覧は、サブタスクの完了待ちの親だけが、進み具合を持つ。
function parentItem(
  status: WorkItemStatus,
  children: readonly ChildState[],
): { list: SectionItem; detail: DetailItem } {
  const progress = childrenProgressOf(children);
  const common = { ...NO_WAIT, status };
  return {
    list: {
      ...common,
      postMergeProblem: null,
      childrenProgress: status === "awaiting_children" ? progress : null,
    },
    detail: { ...common, postMerge: null, childrenProgress: progress },
  };
}

describe("the one who moves next in the detail", () => {
  test.each([
    ["failed", SOON, true],
    ["failed", SOON, false],
    [null, LATE, true],
  ] as const)(
    "is the person, as in the list, when the CI after the merge is %p at %p (watched: %p)",
    (ci, now, watched) => {
      const { list, detail } = mergedItem("merge_checking", ci, now, watched);

      expect(statusToneOf(list, undefined)).toBe("call");
      expect(statusToneOf(detailSectionItemOf(detail), undefined)).toBe("call");
    },
  );

  test.each([
    { status: "failed", deleted: false },
    { status: "canceled", deleted: false },
    { status: "todo", deleted: true },
  ] as const)(
    "is the person, as in the list, for a parent with the child %p",
    (child) => {
      const { list, detail } = parentItem("awaiting_children", [child]);

      expect(statusToneOf(list, undefined)).toBe("call");
      expect(statusToneOf(detailSectionItemOf(detail), undefined)).toBe("call");
    },
  );

  test.each(WORK_ITEM_STATUSES)(
    "is the same as in the list for every merge and every child of a %s item",
    (status) => {
      const items = [
        ...([null, "passed", "failed", "none"] as const).flatMap((ci) =>
          [SOON, LATE].flatMap((now) =>
            [true, false].map((watched) =>
              mergedItem(status, ci, now, watched),
            ),
          ),
        ),
        ...WORK_ITEM_STATUSES.flatMap((child) =>
          [true, false].map((deleted) =>
            parentItem(status, [{ status: child, deleted }]),
          ),
        ),
      ];

      expect(
        items.map(({ detail }) => sectionOf(detailSectionItemOf(detail))),
      ).toEqual(items.map(({ list }) => sectionOf(list)));
    },
  );

  test("is the factory while the item waits for a fix or a review", () => {
    const base = { postMerge: null, childrenProgress: null, ...NO_WAIT };

    expect([
      statusToneOf(
        detailSectionItemOf({
          ...base,
          status: "reported",
          findingFixWait: "fix_running",
        }),
        undefined,
      ),
      statusToneOf(
        detailSectionItemOf({
          ...base,
          status: "in_review",
          factoryWait: { reason: "reviewing", reviewNumber: 125 },
        }),
        undefined,
      ),
    ]).toEqual(["live", "live"]);
  });
});
