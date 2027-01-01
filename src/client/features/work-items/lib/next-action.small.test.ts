import { describe, expect, test } from "bun:test";

import {
  type NextActionItem,
  nextActionOf,
} from "@/client/features/work-items/lib/next-action";
import { summary } from "@/client/features/work-items/lib/summary.test-support";
import type { StartBlocker } from "@/shared/api-types";
import { START_BLOCKER_LABELS } from "@/shared/run-labels";
import { workListOf } from "@/shared/work-rows";

const START_BLOCKERS = Object.keys(START_BLOCKER_LABELS).filter(
  (key): key is StartBlocker => key in START_BLOCKER_LABELS,
);

const URL = "https://github.com/acme/store/pull/34";

const RUN: NonNullable<NextActionItem["run"]> = {
  result: "succeeded",
  originRunId: null,
  prUrl: URL,
  pauseReason: null,
};

function item(overrides: Partial<NextActionItem>): NextActionItem {
  return {
    status: "in_review",
    turn: null,
    run: RUN,
    changeRequestQueued: false,
    pullRequestConflicting: false,
    pullRequestCiFailed: false,
    startBlocker: null,
    productId: "p-1",
    repository: "acme/store",
    ...overrides,
  };
}

const REVIEWED = { status: "in_review", turn: "pull_request" } as const;

describe("nextActionOf", () => {
  test.each([
    ["a pull request", REVIEWED, "PR を確認"],
    [
      "a CI after the merge",
      { status: "merge_checking", turn: "post_merge" },
      "CI を確認",
    ],
  ] as const)("sends the person to GitHub for %s", (_, overrides, label) => {
    expect(nextActionOf(item(overrides))).toEqual({
      label,
      target: { kind: "github", url: URL },
    });
  });

  test.each([
    ["a conflict", { ...REVIEWED, pullRequestConflicting: true }, "衝突を解消"],
    [
      "a CI that failed",
      { ...REVIEWED, pullRequestCiFailed: true },
      "修正を依頼",
    ],
    [
      "a fix that failed",
      { ...REVIEWED, run: { ...RUN, result: "failed", originRunId: "run-1" } },
      "修正を依頼",
    ],
    [
      "a request that does not start by itself",
      { ...REVIEWED, changeRequestQueued: true },
      "依頼を確認",
    ],
    ["a result", { status: "reported", turn: "report" }, "結果を確認"],
    [
      "a stop that asks something",
      { status: "awaiting_input", turn: "question", briefKind: "decide" },
      "回答する",
    ],
    [
      "a stop where the work was done already",
      { status: "awaiting_input", turn: "question", briefKind: "settled" },
      "完了を確認",
    ],
    [
      "a stop that could not finish the work",
      { status: "awaiting_input", turn: "question", briefKind: "stuck" },
      "原因を確認",
    ],
    [
      "a stop whose kind is not known",
      { status: "awaiting_input", turn: "question", briefKind: null },
      "原因を確認",
    ],
    ["a failure", { status: "failed", turn: "failure" }, "原因を確認"],
    [
      "a stop that the factory gave up on",
      { status: "paused", turn: "failure" },
      "再開する",
    ],
    [
      "the requirements",
      {
        status: "paused",
        turn: "approval",
        run: { ...RUN, pauseReason: "requirements_review" },
      },
      "要件を確認",
    ],
    [
      "the design",
      {
        status: "paused",
        turn: "approval",
        run: { ...RUN, pauseReason: "design_review" },
      },
      "設計を確認",
    ],
    [
      "a change of the CI",
      {
        status: "paused",
        turn: "approval",
        run: { ...RUN, pauseReason: "ci_files_changed" },
      },
      "変更を確認",
    ],
    ["a pull request without a link", { ...REVIEWED, run: null }, "PR を確認"],
    [
      "an item without a product",
      { status: "todo", startBlocker: "no_product", productId: null },
      "編集する",
    ],
    [
      "an item without a repository",
      { status: "todo", startBlocker: "repository_not_chosen" },
      "編集する",
    ],
    [
      "an item whose VM can not be made",
      { status: "todo", startBlocker: "docker_not_ready" },
      "原因を確認",
    ],
    [
      "an item whose VM has no login of Claude",
      { status: "todo", startBlocker: "docker_login_missing" },
      "原因を確認",
    ],
    [
      "an item whose VM could use a login of GitHub",
      { status: "todo", startBlocker: "docker_github_login" },
      "原因を確認",
    ],
  ] as const)("opens the item for %s", (_, overrides, label) => {
    expect(nextActionOf(item(overrides))).toEqual({
      label,
      target: { kind: "item" },
    });
  });

  test.each([
    ["starting", { status: "todo", startBlocker: "missing_config" }],
    [
      "going on",
      { status: "paused", turn: "failure", startBlocker: "archived" },
    ],
  ] as const)(
    "sends the person to the settings that keep an item from %s",
    (_, overrides) => {
      expect(nextActionOf(item(overrides))).toEqual({
        label: "設定を直す",
        target: {
          kind: "settings",
          settings: { productId: "p-1", repository: "acme/store" },
        },
      });
    },
  );

  // 自分の行を持たせる理由(`workListOf`)と、次にすることが、食い違わないようにする。
  test.each(START_BLOCKERS)(
    "asks for a fix exactly when the review gets its own row (%s)",
    (startBlocker) => {
      const work = summary("work", { status: "in_review" });
      const review = summary("review", {
        kind: "review",
        startBlocker,
        origin: { ...work, status: "in_review", parent: null },
      });
      const { sections } = workListOf([work, review], 0);
      const own = sections.some(({ rows }) =>
        rows.some((row) => row.work.id === "review"),
      );

      expect(nextActionOf(review) !== undefined).toBe(own);
    },
  );

  test("opens a parent that waits for the person", () => {
    const parent = item({
      status: "awaiting_children",
      childrenProgress: { done: 1, total: 2, stalled: true, trashed: false },
    });

    expect(nextActionOf(parent)).toEqual({
      label: "サブタスクを確認",
      target: { kind: "item" },
    });
  });

  test.each([
    ["an item that waits for its turn", { status: "todo" }],
    ["a running item", { status: "running" }],
    ["a pull request that the factory moves", { status: "in_review" }],
    ["a parent that waits for its sub-items", { status: "awaiting_children" }],
    ["an item on hold", { status: "on_hold" }],
    ["a finished item", { status: "done" }],
  ] as const)("asks nothing for %s", (_, overrides) => {
    expect(nextActionOf(item(overrides))).toBeUndefined();
  });
});
