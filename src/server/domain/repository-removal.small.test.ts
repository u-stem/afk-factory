import { describe, expect, test } from "bun:test";

import { judgeRepositoryRemoval } from "@/server/domain/repository-removal";
import type { RunResult } from "@/server/domain/run";
import type { WorkItemStatus } from "@/server/domain/work-item";

const WEB = "acme/web";

// タスクには、並びの順に `item-0`、`item-1` … の ID を振る。最新の実行の結果は、書かなければ実行なしにする。
function decide(
  workItems: readonly {
    status: WorkItemStatus;
    repository: string | null;
    latestRunResult?: RunResult;
    hasOpenInputRequest?: boolean;
    canceledForClosedPullRequest?: boolean;
  }[],
  { confirmed = false, productRepositories = [WEB, "acme/api"] } = {},
) {
  return judgeRepositoryRemoval({
    fullName: WEB,
    productRepositories,
    workItems: workItems.map((item, index) => ({
      id: `item-${index}`,
      status: item.status,
      repository: item.repository,
      latestRunResult: item.latestRunResult,
      hasOpenInputRequest: item.hasOpenInputRequest ?? false,
      canceledForClosedPullRequest: item.canceledForClosedPullRequest ?? false,
    })),
    confirmed,
  });
}

describe("judgeRepositoryRemoval", () => {
  test.each<[string, WorkItemStatus]>([
    ["running", "running"],
    ["paused", "paused"],
    ["awaiting input", "awaiting_input"],
    ["in review", "in_review"],
  ])("refuses while an item holds work on it (%s)", (_case, status) => {
    expect(decide([{ status, repository: WEB }])).toEqual({ kind: "in_use" });
  });

  test("refuses while an item canceled mid run uses it", () => {
    expect(
      decide(
        [{ status: "canceled", repository: WEB, latestRunResult: "canceled" }],
        {
          confirmed: true,
        },
      ),
    ).toEqual({ kind: "in_use" });
  });

  test("refuses while an item canceled while it waited for input uses it", () => {
    expect(
      decide(
        [
          {
            status: "canceled",
            repository: WEB,
            latestRunResult: "failed",
            hasOpenInputRequest: true,
          },
        ],
        { confirmed: true },
      ),
    ).toEqual({ kind: "in_use" });
  });

  test("does not refuse for an item canceled from a failure that has no open stop", () => {
    expect(
      decide(
        [{ status: "canceled", repository: WEB, latestRunResult: "failed" }],
        { confirmed: true },
      ),
    ).toEqual({ kind: "remove", pin: [] });
  });

  test("refuses while an item canceled mid run uses it without choosing it", () => {
    expect(
      decide(
        [{ status: "canceled", repository: null, latestRunResult: "canceled" }],
        { confirmed: true, productRepositories: [WEB] },
      ),
    ).toEqual({ kind: "in_use" });
  });

  test("refuses even when confirmed", () => {
    expect(
      decide([{ status: "running", repository: WEB }], { confirmed: true }),
    ).toEqual({ kind: "in_use" });
  });

  test("asks to confirm with the number of waiting and failed items", () => {
    expect(
      decide([
        { status: "todo", repository: WEB },
        { status: "failed", repository: WEB },
        { status: "todo", repository: "acme/api" },
      ]),
    ).toEqual({ kind: "confirm", workItemCount: 2 });
  });

  test("asks to confirm for an item that waits for the CI after the merge", () => {
    expect(decide([{ status: "merge_checking", repository: WEB }])).toEqual({
      kind: "confirm",
      workItemCount: 1,
    });
  });

  test("counts an item that uses the only repository without choosing it", () => {
    expect(
      decide([{ status: "todo", repository: null }], {
        productRepositories: [WEB],
      }),
    ).toEqual({ kind: "confirm", workItemCount: 1 });
  });

  test("removes a confirmed repository without pinning chosen items", () => {
    expect(
      decide([{ status: "todo", repository: WEB }], { confirmed: true }),
    ).toEqual({ kind: "remove", pin: [] });
  });

  test("pins the waiting items that used the only repository without choosing it", () => {
    expect(
      decide(
        [
          { status: "todo", repository: null },
          { status: "failed", repository: null },
        ],
        { confirmed: true, productRepositories: [WEB] },
      ),
    ).toEqual({ kind: "remove", pin: ["item-0", "item-1"] });
  });

  test.each<[string, WorkItemStatus]>([
    ["done", "done"],
    ["canceled", "canceled"],
  ])(
    "pins a finished item that used the only repository without choosing it (%s)",
    (_case, status) => {
      expect(
        decide([{ status, repository: null }], { productRepositories: [WEB] }),
      ).toEqual({ kind: "remove", pin: ["item-0"] });
    },
  );

  test.each<[string, WorkItemStatus, string | null]>([
    ["another repository", "running", "acme/api"],
    ["not chosen among two", "todo", null],
    ["done", "done", WEB],
    ["canceled without a run to continue", "canceled", WEB],
  ])(
    "removes at once when no item uses it (%s)",
    (_case, status, repository) => {
      expect(decide([{ status, repository }])).toEqual({
        kind: "remove",
        pin: [],
      });
    },
  );
});
