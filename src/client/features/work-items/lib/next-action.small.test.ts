import { describe, expect, test } from "bun:test";

import {
  type NextActionItem,
  nextActionOf,
} from "@/client/features/work-items/lib/next-action";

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
    ["a pull request", REVIEWED, "PR を確かめる"],
    [
      "a CI after the merge",
      { status: "merge_checking", turn: "post_merge" },
      "CI を確かめる",
    ],
  ] as const)("sends the person to GitHub for %s", (_, overrides, label) => {
    expect(nextActionOf(item(overrides))).toEqual({
      label,
      target: { kind: "github", url: URL },
    });
  });

  test.each([
    ["a conflict", { ...REVIEWED, pullRequestConflicting: true }, "衝突を直す"],
    [
      "a CI that failed",
      { ...REVIEWED, pullRequestCiFailed: true },
      "修正を頼む",
    ],
    [
      "a fix that failed",
      { ...REVIEWED, run: { ...RUN, result: "failed", originRunId: "run-1" } },
      "修正を頼む",
    ],
    ["a result", { status: "reported", turn: "report" }, "結果を読む"],
    ["a question", { status: "awaiting_input", turn: "question" }, "答える"],
    ["a failure", { status: "failed", turn: "failure" }, "原因を見る"],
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
      "要件を確かめる",
    ],
    [
      "the design",
      {
        status: "paused",
        turn: "approval",
        run: { ...RUN, pauseReason: "design_review" },
      },
      "設計を確かめる",
    ],
    [
      "a change of the CI",
      {
        status: "paused",
        turn: "approval",
        run: { ...RUN, pauseReason: "ci_files_changed" },
      },
      "変更を確かめる",
    ],
    [
      "a pull request without a link",
      { ...REVIEWED, run: null },
      "PR を確かめる",
    ],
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
  ] as const)("opens the item for %s", (_, overrides, label) => {
    expect(nextActionOf(item(overrides))).toEqual({
      label,
      target: { kind: "item" },
    });
  });

  test("sends the person to the settings that keep an item from starting", () => {
    expect(
      nextActionOf(item({ status: "todo", startBlocker: "missing_config" })),
    ).toEqual({
      label: "設定を直す",
      target: {
        kind: "settings",
        settings: { productId: "p-1", repository: "acme/store" },
      },
    });
  });

  test("opens a parent that waits for the person", () => {
    const parent = item({
      status: "awaiting_children",
      childrenProgress: { done: 1, total: 2, stalled: true, trashed: false },
    });

    expect(nextActionOf(parent)).toEqual({
      label: "中を確かめる",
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
