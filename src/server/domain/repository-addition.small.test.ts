import { describe, expect, test } from "bun:test";

import { judgeRepositoryAddition } from "@/server/domain/repository-addition";
import type { WorkItemStatus } from "@/server/domain/work-item";

const WEB = "acme/web";

// タスクには、並びの順に `item-0`、`item-1` … の ID を振る。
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
    ["todo", "todo"],
    ["running", "running"],
    ["paused", "paused"],
    ["in review", "in_review"],
    ["failed", "failed"],
    ["done", "done"],
    ["canceled", "canceled"],
  ])(
    "pins an item that used the only repository without choosing it (%s)",
    (_case, status) => {
      expect(decide([{ status, repository: null }])).toEqual({
        fullName: WEB,
        pin: ["item-0"],
      });
    },
  );

  test("does not pin an item that already chose its repository", () => {
    expect(decide([{ status: "running", repository: WEB }])).toEqual({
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
