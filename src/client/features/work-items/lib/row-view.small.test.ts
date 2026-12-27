import { describe, expect, test } from "bun:test";

import {
  finishedRowView,
  leftoverRowView,
  openRowView,
} from "@/client/features/work-items/lib/row-view";
import type { LeftoverIssue, WorkItemSummary } from "@/shared/api-types";
import type { WorkRow, WorkSectionId } from "@/shared/work-rows";

const NOW = Date.parse("2026-12-22T00:00:00.000Z");

function summary(
  id: string,
  overrides: Partial<WorkItemSummary> = {},
): WorkItemSummary {
  return {
    id,
    number: 1,
    kind: "feature",
    title: `Title of ${id}`,
    source: "ui",
    status: "todo",
    productId: "p-1",
    createdAt: "2026-12-01T00:00:00.000Z",
    finishedAt: null,
    run: null,
    repository: null,
    startBlocker: null,
    startAfter: null,
    changeRequestQueued: false,
    pullRequestConflicting: false,
    pullRequestCiFailed: false,
    issueChanged: false,
    postMergeProblem: null,
    childrenProgress: null,
    children: null,
    splitParent: false,
    inputState: null,
    findingFixWait: null,
    continuationWait: null,
    findingFixOrigin: null,
    blockedBy: [],
    factoryWait: null,
    riskTier: null,
    turn: null,
    parent: null,
    origin: null,
    ...overrides,
  };
}

function view(
  row: Partial<WorkRow<WorkItemSummary>> & { readonly item: WorkItemSummary },
  section: WorkSectionId | "finished",
  items: readonly WorkItemSummary[] = [],
) {
  return openRowView(
    { work: row.item, parent: null, children: [], ...row },
    section,
    {
      items: new Map(items.map((item) => [item.id, item])),
      now: NOW,
      fixLimit: 2,
    },
  );
}

const PARENT = summary("parent", {
  status: "awaiting_children",
  splitParent: true,
  childrenProgress: { done: 1, total: 3, stalled: true, trashed: false },
  children: [
    { id: "first", number: 2, title: "Title of first", status: "done" },
    { id: "second", number: 3, title: "Title of second", status: "running" },
    { id: "third", number: 4, title: "Title of third", status: "canceled" },
    { id: "fourth", number: 5, title: "Title of fourth", status: "in_review" },
  ],
});

describe("openRowView", () => {
  test("shows the state, the reason and the next action of a turn", () => {
    const item = summary("work", {
      status: "failed",
      turn: "failure",
      issueChanged: true,
    });

    expect(view({ item }, "turn")).toMatchObject({
      id: "work",
      title: "Title of work",
      state: { mark: "failed", label: "失敗" },
      reason: "元の Issue が変わりました",
      action: { label: "原因を見る" },
    });
  });

  test("keeps the work in the row, and opens the review that needs the person", () => {
    const item = summary("review", {
      kind: "review",
      status: "reported",
      turn: "report",
    });
    const work = {
      id: "work",
      number: 9,
      title: "The work",
      productId: "p-1",
    };

    expect(view({ item, work }, "turn")).toMatchObject({
      id: "work",
      number: 9,
      title: "The work",
      state: { label: "レビューの結果" },
      link: { params: { id: "review" } },
      action: { label: "結果を読む" },
    });
  });

  test("opens the finished work whose audit runs", () => {
    const item = summary("audit", {
      kind: "investigation",
      source: "audit",
      status: "todo",
    });
    const work = {
      id: "work",
      number: 9,
      title: "The work",
      productId: "p-1",
    };

    expect(view({ item, work }, "finished")).toMatchObject({
      state: { mark: "waiting", label: "監査" },
      link: { to: "/items/$id/runs", params: { id: "work" } },
      action: undefined,
    });
  });

  test("names the parent of a sub-item that stands on its own", () => {
    const parent = {
      id: "parent",
      number: 1,
      title: "The parent",
      status: "awaiting_children",
    } as const;

    expect(view({ item: summary("work"), parent }, "todo").parentTitle).toBe(
      "The parent",
    );
  });

  test("shows the progress of a parent and the sub-items that move", () => {
    const running = summary("second", { status: "running" });

    const row = view(
      {
        item: PARENT,
        children: [
          { work: running, item: running, parent: null, children: [] },
        ],
      },
      "live",
      [PARENT, running],
    );

    expect(row).toMatchObject({
      progress: { done: 1, total: 3 },
      reason: undefined,
      children: [{ id: "second", state: { label: "進行中" } }],
    });
  });

  test("lists every sub-item with its state when the parent is opened", () => {
    const running = summary("second", { status: "running" });

    const asking = summary("fourth", {
      status: "in_review",
      turn: "pull_request",
    });

    const row = view({ item: PARENT }, "live", [PARENT, running, asking]);

    expect(row.allChildren.map(({ id, state }) => [id, state?.label])).toEqual([
      ["first", "完了"],
      ["second", "進行中"],
      ["third", "中止"],
      ["fourth", undefined],
    ]);
  });

  test("tells why a parent waits for the person", () => {
    expect(view({ item: PARENT }, "turn")).toMatchObject({
      reason: "失敗か中止のサブ項目があるため、自動では完了にしません",
      action: { label: "中を確かめる" },
    });
  });

  test("says that the next sub-item waits for its turn", () => {
    const next = summary("second");

    const row = view(
      {
        item: PARENT,
        children: [{ work: next, item: next, parent: null, children: [] }],
      },
      "live",
    );

    expect(row.children[0]?.state).toEqual({
      mark: "waiting",
      label: "着手待ち",
    });
  });

  test("tells when a held item may start, and asks nothing", () => {
    const item = summary("work", {
      status: "on_hold",
      startAfter: "2026-12-24T08:00:00.000Z",
    });

    expect(view({ item }, "held")).toMatchObject({
      state: { label: "保留" },
      starts: expect.stringContaining("から"),
      action: undefined,
    });
  });
});

describe("finishedRowView", () => {
  test("names only the ending that is not the usual one", () => {
    const views = (["done", "canceled"] as const).map((status) =>
      finishedRowView(summary("work", { status })),
    );

    expect(views.map(({ state }) => state?.label)).toEqual([undefined, "中止"]);
  });
});

test("asks what to do with the Issue that is left open", () => {
  const item: LeftoverIssue = {
    id: "work",
    number: 7,
    title: "Title of work",
    productId: "p-1",
    mergedAt: "2026-12-20T00:00:00.000Z",
    issue: {
      repository: "acme/store",
      number: 3,
      url: "https://github.com/acme/store/issues/3",
    },
    issueLeftover: {
      state: "open",
      closable: true,
      omissions: { kind: "listed", parts: [] },
      pullRequestUrl: "https://github.com/acme/store/pull/4",
    },
  };

  expect(leftoverRowView(item)).toMatchObject({
    id: "work",
    reason: expect.stringContaining("Issue"),
    action: { label: "残すか選ぶ" },
    link: { to: "/items/$id/runs" },
  });
});
