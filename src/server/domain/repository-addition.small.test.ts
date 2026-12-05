import { describe, expect, test } from "bun:test";

import { judgeRepositoryAddition } from "@/server/domain/repository-addition";
import type { WorkItemStatus } from "@/server/domain/work-item";

const WEB = "acme/web";

// 項目には、並びの順に `item-0`、`item-1` … の ID を振る。
function decide(
  workItems: readonly { status: WorkItemStatus; repository: string | null }[],
  productRepositories: readonly string[] = [WEB],
) {
  return judgeRepositoryAddition({
    productRepositories,
    workItems: workItems.map((item, index) => ({
      id: `item-${index}`,
      ...item,
    })),
  });
}

describe("judgeRepositoryAddition", () => {
  test.each<[string, WorkItemStatus]>([
    ["running", "running"],
    ["paused", "paused"],
    ["in review", "in_review"],
  ])(
    "pins an item that holds work on the only repository without choosing it (%s)",
    (_case, status) => {
      expect(decide([{ status, repository: null }])).toEqual({
        fullName: WEB,
        pin: ["item-0"],
      });
    },
  );

  test.each<[string, WorkItemStatus, string | null]>([
    ["todo", "todo", null],
    ["failed", "failed", null],
    ["done", "done", null],
    ["canceled", "canceled", null],
    ["already chosen", "running", WEB],
  ])("does not pin an item (%s)", (_case, status, repository) => {
    expect(decide([{ status, repository }])).toEqual({
      fullName: WEB,
      pin: [],
    });
  });

  test.each<[string, readonly string[]]>([
    ["no repository", []],
    ["two repositories", [WEB, "acme/api"]],
  ])(
    "pins nothing when the product had no single repository (%s)",
    (_case, productRepositories) => {
      expect(
        decide([{ status: "running", repository: null }], productRepositories),
      ).toBeUndefined();
    },
  );
});
